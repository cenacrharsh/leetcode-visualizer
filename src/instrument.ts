// Rewrites pasted LeetCode C++ so it records a trace, and generates a main() for it.
// Every insertion stays on the line it belongs to, so (with #line) compiler errors and
// trace line numbers match the user's pasted code.
import * as path from 'path';
import { Language, Node, Parser } from 'web-tree-sitter';
import type { Json, LoopInfo, VizHints } from './types';

let parserPromise: Promise<Parser> | undefined;

export function getParser(wasmDir: string): Promise<Parser> {
  parserPromise ??= (async () => {
    await Parser.init({ locateFile: (file: string) => path.join(wasmDir, file) });
    const cpp = await Language.load(path.join(wasmDir, 'tree-sitter-cpp.wasm'));
    const parser = new Parser();
    parser.setLanguage(cpp);
    return parser;
  })();
  return parserPromise;
}

export class UserError extends Error {
  constructor(public kind: 'parse' | 'input', message: string, public line?: number) {
    super(message);
  }
}

// ---------------------------------------------------------------------------
// Text edits, applied in one pass
// ---------------------------------------------------------------------------

interface Edit {
  start: number;
  end: number;
  text: string;
  seq: number;
}

class Rewriter {
  private edits: Edit[] = [];
  insert(pos: number, text: string) {
    this.edits.push({ start: pos, end: pos, text, seq: this.edits.length });
  }
  replace(start: number, end: number, text: string) {
    this.edits.push({ start, end, text, seq: this.edits.length });
  }
  apply(src: string): string {
    const sorted = [...this.edits].sort((a, b) => a.start - b.start || a.seq - b.seq);
    let out = '';
    let cursor = 0;
    for (const e of sorted) {
      out += src.slice(cursor, e.start) + e.text;
      cursor = Math.max(cursor, e.end);
    }
    return out + src.slice(cursor);
  }
}

const cppString = (s: string) => JSON.stringify(s);

// ---------------------------------------------------------------------------
// Declarator helpers
// ---------------------------------------------------------------------------

/** Names introduced by a declarator (several for `auto [a, b]`). */
function declaredNames(d: Node | null): string[] {
  if (!d) return [];
  switch (d.type) {
    case 'identifier':
    case 'field_identifier':
      return [d.text];
    case 'structured_binding_declarator':
      return d.namedChildren.filter((c) => c?.type === 'identifier').map((c) => c!.text);
    case 'init_declarator':
      return declaredNames(d.childForFieldName('declarator'));
    case 'function_declarator':
      return []; // a function prototype, not a variable
    default: {
      const inner = d.childForFieldName('declarator') ?? d.namedChildren.find((c) => c && c.type !== 'comment') ?? null;
      return declaredNames(inner);
    }
  }
}

/**
 * C++'s "most vexing parse": inside a function, `vector<vector<int>> adj(numCourses);` parses as a function
 * declaration. When every "parameter" is just a bare name (no type keyword, no declarator), it constructs an object.
 */
function isConstruction(d: Node | null): boolean {
  if (d?.type !== 'function_declarator') return false;
  const params = d.childForFieldName('parameters')?.namedChildren.filter((c) => c && c.type !== 'comment') ?? [];
  return (
    params.length > 0 &&
    params.every((p) => p?.type === 'parameter_declaration' && !p.childForFieldName('declarator') && ['type_identifier', 'identifier'].includes(p.childForFieldName('type')?.type ?? ''))
  );
}

/** `*`, `&`, `[]` decorations a declarator adds to its base type. */
function declaratorSuffix(d: Node | null): string {
  if (!d) return '';
  const inner = d.childForFieldName('declarator') ?? d.namedChildren.find((c) => c?.type.endsWith('declarator')) ?? null;
  switch (d.type) {
    case 'pointer_declarator':
      return '*' + declaratorSuffix(inner);
    case 'reference_declarator':
      return (d.text.trimStart().startsWith('&&') ? '&&' : '&') + declaratorSuffix(inner);
    case 'array_declarator':
      return declaratorSuffix(inner) + '[]';
    case 'init_declarator':
      return declaratorSuffix(d.childForFieldName('declarator'));
    default:
      return '';
  }
}

function functionDeclarator(d: Node | null): Node | null {
  while (d && d.type !== 'function_declarator') d = d.childForFieldName('declarator');
  return d;
}

// ---------------------------------------------------------------------------
// Instrumentation
// ---------------------------------------------------------------------------

class Instrumenter {
  rw = new Rewriter();
  private watchId = 0;

  private step(line: number) {
    return `viz::step(${line}); `;
  }

  watch(name: string, type: string, expr = name) {
    return `viz::Watch viz_w${this.watchId++}(${cppString(name)}, ${cppString(type)}, ${expr}); `;
  }

  /** Watches for every variable a declaration (or parameter) introduces. */
  private watchesFor(typeNode: Node | null, declarators: (Node | null)[]): string {
    const base = typeNode?.text.replace(/\s+/g, ' ') ?? 'auto';
    let out = '';
    for (const d of declarators) {
      if (d?.childForFieldName('value')?.type === 'lambda_expression') continue; // a lambda has no useful value to show
      if (isConstruction(d)) {
        out += this.watch(d!.childForFieldName('declarator')!.text, base); // `T x(n);`
        continue;
      }
      for (const name of declaredNames(d)) out += this.watch(name, base + declaratorSuffix(d));
    }
    return out;
  }

  private paramWatches(params: Node | null): string {
    if (!params) return '';
    let out = '';
    for (const p of params.namedChildren) {
      if (!p || !p.type.includes('parameter_declaration')) continue;
      out += this.watchesFor(p.childForFieldName('type'), [p.childForFieldName('declarator')]);
    }
    return out;
  }

  /** A function or lambda: push a frame, watch its parameters (and `members`), instrument its body. */
  instrumentFunction(name: string, params: Node | null, body: Node | null, members = '') {
    if (!body || body.type !== 'compound_statement') return;
    this.rw.insert(body.startIndex + 1, ` viz::Frame viz_frame(${cppString(name)}); ${members}${this.paramWatches(params)}`);
    this.blockChildren(body);
  }

  private blockChildren(block: Node) {
    for (const c of block.namedChildren) if (c) this.statement(c);
  }

  /** A loop/if body: blocks are walked; a single statement gets braces so we can add a step before it. */
  private body(b: Node | null) {
    if (!b) return;
    if (b.type === 'compound_statement') return this.blockChildren(b);
    this.rw.insert(b.startIndex, '{ ');
    this.statement(b);
    this.rw.insert(b.endIndex, ' }');
  }

  private statement(s: Node) {
    const line = s.startPosition.row + 1;
    switch (s.type) {
      case 'comment':
        return;

      case 'compound_statement':
        return this.blockChildren(s);

      case 'for_statement': {
        // for (init; cond; upd) body  →  { init; watches  for (; viz::step(L), cond; upd) body }
        const init = s.childForFieldName('initializer');
        const cond = s.childForFieldName('condition');
        if (init) {
          const initText = init.text.trim().endsWith(';') ? init.text : init.text + ';';
          const watches = init.type === 'declaration' ? this.watchesFor(init.childForFieldName('type'), init.childrenForFieldName('declarator')) : '';
          this.rw.insert(s.startIndex, `{ ${initText} ${watches}`);
          this.rw.replace(init.startIndex, init.endIndex, init.text.trim().endsWith(';') ? ';' : '');
        }
        if (cond) this.rw.insert(cond.startIndex, `viz::step(${line}), `);
        else this.rw.insert(s.startIndex, this.step(line));
        this.body(s.childForFieldName('body'));
        if (init) this.rw.insert(s.endIndex, ' }');
        return;
      }

      case 'for_range_loop': {
        // Each iteration: watch the loop variable(s), then step on the loop header line.
        this.rw.insert(s.startIndex, this.step(line));
        const b = s.childForFieldName('body');
        if (!b) return;
        const head = this.watchesFor(s.childForFieldName('type'), [s.childForFieldName('declarator')]) + this.step(line);
        if (b.type === 'compound_statement') {
          this.rw.insert(b.startIndex + 1, ' ' + head);
          this.blockChildren(b);
        } else {
          this.rw.insert(b.startIndex, '{ ' + head);
          this.statement(b);
          this.rw.insert(b.endIndex, ' }');
        }
        return;
      }

      case 'while_statement': {
        const value = s.childForFieldName('condition')?.childForFieldName('value');
        if (value) this.rw.insert(value.startIndex, `viz::step(${line}), `);
        else this.rw.insert(s.startIndex, this.step(line));
        this.body(s.childForFieldName('body'));
        return;
      }

      case 'do_statement': {
        this.body(s.childForFieldName('body'));
        const cond = s.childForFieldName('condition');
        const inner = cond?.namedChildren[0];
        if (cond && inner) this.rw.insert(inner.startIndex, `viz::step(${cond.startPosition.row + 1}), `);
        return;
      }

      case 'if_statement': {
        this.rw.insert(s.startIndex, this.step(line));
        this.lambdasIn(s.childForFieldName('condition'));
        this.body(s.childForFieldName('consequence'));
        const alt = s.childForFieldName('alternative');
        if (alt) this.body(alt.namedChildren.find((c) => c && c.type !== 'comment') ?? null);
        return;
      }

      case 'switch_statement': {
        this.rw.insert(s.startIndex, this.step(line));
        const block = s.childForFieldName('body');
        for (const c of block?.namedChildren ?? []) {
          if (c?.type !== 'case_statement') continue;
          for (let i = 0; i < c.childCount; i++) {
            const child = c.child(i);
            if (child?.isNamed && c.fieldNameForChild(i) !== 'value') this.statement(child);
          }
        }
        return;
      }

      case 'declaration': {
        this.rw.insert(s.startIndex, this.step(line));
        this.lambdasIn(s);
        this.rw.insert(s.endIndex, ' ' + this.watchesFor(s.childForFieldName('type'), s.childrenForFieldName('declarator')));
        return;
      }

      case 'return_statement': {
        this.rw.insert(s.startIndex, this.step(line));
        this.lambdasIn(s);
        // `return expr;` → `return viz::ret(L, (expr));` records the returned value (not `return {a, b};`)
        const value = s.namedChildren.find((c) => c && c.type !== 'comment');
        if (value && value.type !== 'initializer_list') {
          this.rw.insert(value.startIndex, `viz::ret(${line}, (`);
          this.rw.insert(value.endIndex, '))');
        }
        return;
      }

      default:
        // expression_statement, break/continue, ...
        this.rw.insert(s.startIndex, this.step(line));
        this.lambdasIn(s);
    }
  }

  /** Lambdas (e.g. `auto dfs = [&](int i) {...}`) get their own frame. */
  private lambdasIn(n: Node | null) {
    if (!n) return;
    for (const c of n.namedChildren) {
      if (!c) continue;
      if (c.type === 'lambda_expression') {
        const params = c.childForFieldName('declarator')?.childForFieldName('parameters') ?? null;
        if (isComparator(params, c.childForFieldName('body'))) continue;
        this.instrumentFunction(lambdaName(c), params, c.childForFieldName('body'));
      } else if (!c.type.endsWith('_statement')) {
        this.lambdasIn(c);
      }
    }
  }
}

/**
 * A comparator (`[](auto& a, auto& b) { return a.second > b.second; }`): two parameters, a single `return`.
 * Not traced: sort / priority_queue call it many times per operation, which would bury the real steps.
 */
function isComparator(params: Node | null, body: Node | null): boolean {
  const ps = params?.namedChildren.filter((p) => p?.type.includes('parameter_declaration')) ?? [];
  const stmts = body?.namedChildren.filter((c) => c && c.type !== 'comment') ?? [];
  return ps.length === 2 && stmts.length === 1 && stmts[0]!.type === 'return_statement';
}

function lambdaName(lambda: Node): string {
  for (let p = lambda.parent; p; p = p.parent) {
    if (p.type === 'init_declarator') return declaredNames(p)[0] ?? 'lambda';
    if (p.type === 'assignment_expression') return p.childForFieldName('left')?.text ?? 'lambda';
    if (p.type.endsWith('_statement') || p.type === 'declaration') break;
  }
  return 'lambda';
}

// ---------------------------------------------------------------------------
// Solution method + harness
// ---------------------------------------------------------------------------

export interface Param {
  type: string; // base type without const / &, e.g. "vector<int>"
  pointer: boolean;
  name: string;
  optional?: boolean; // e.g. LeetCode's `pos` for linked-list cycle problems (not a real parameter)
}

const isListParam = (p: Param) => p.pointer && p.type === 'ListNode';
const isTreeParam = (p: Param) => p.pointer && p.type === 'TreeNode';
const isNodeParam = (p: Param) => p.pointer && p.type === 'Node';

/** Which LeetCode `Node` the code means, from the links it uses: Clone Graph's, Copy List with Random Pointer's, or Flatten a Multilevel List's. */
type NodeKind = 'graph' | 'random' | 'multilevel';
const nodeKindOf = (code: string): NodeKind => (/(->|\.)\s*random\b/.test(code) ? 'random' : /(->|\.)\s*child\b/.test(code) ? 'multilevel' : 'graph');

/** LeetCode's cycle problems give `pos = k` (the node the tail links back to) next to the list. */
const withPos = (params: Param[]): Param[] =>
  params.some(isListParam) ? [...params, { name: 'pos', type: 'int', pointer: false, optional: true }] : params;

export interface MethodInfo {
  name: string;
  returnType: string;
  params: Param[];
}

/** Name, parameters and return type of a method defined inside a class body. */
function methodInfo(fn: Node): MethodInfo | undefined {
  const fd = functionDeclarator(fn.childForFieldName('declarator'));
  const name = fd?.childForFieldName('declarator')?.text ?? '';
  if (!name) return undefined;
  const params: Param[] = [];
  for (const p of fd?.childForFieldName('parameters')?.namedChildren ?? []) {
    if (!p || !p.type.includes('parameter_declaration')) continue;
    const d = p.childForFieldName('declarator');
    params.push({
      type: normalizeType(p.childForFieldName('type')?.text ?? ''),
      pointer: declaratorSuffix(d).includes('*'),
      name: declaredNames(d)[0] ?? `arg${params.length}`,
    });
  }
  const returnType = fn.childForFieldName('type')
    ? normalizeType(fn.childForFieldName('type')!.text) + (declaratorSuffix(fn.childForFieldName('declarator')).includes('*') ? '*' : '')
    : ''; // constructors have no return type
  return { name, returnType, params };
}

/** Methods of a class body, with whether each one is public. */
function classMethods(cls: Node): { info: MethodInfo; isPublic: boolean }[] {
  let isPublic = cls.type === 'struct_specifier';
  const out: { info: MethodInfo; isPublic: boolean }[] = [];
  for (const c of cls.childForFieldName('body')?.namedChildren ?? []) {
    if (c?.type === 'access_specifier') isPublic = c.text.startsWith('public');
    else if (c?.type === 'function_definition') {
      const info = methodInfo(c);
      if (info) out.push({ info, isPublic });
    }
  }
  return out;
}

const classesIn = (root: Node) =>
  new Map(
    root
      .descendantsOfType(['class_specifier', 'struct_specifier'])
      .filter((c) => c?.childForFieldName('body') && c.childForFieldName('name'))
      .map((c) => [c!.childForFieldName('name')!.text, c!] as const),
  );

/** The method LeetCode calls: a public one that no other method calls (helpers like `find` may also be public and come first). */
function findSolutionMethod(cls: Node): MethodInfo {
  const methods = classMethods(cls).filter((m) => m.info.name !== 'Solution' && !m.info.name.startsWith('~'));
  const calledByOthers = new Set<string>();
  for (const fn of cls.childForFieldName('body')?.namedChildren ?? []) {
    if (fn?.type !== 'function_definition') continue;
    const own = functionDeclarator(fn.childForFieldName('declarator'))?.childForFieldName('declarator')?.text;
    for (const call of fn.descendantsOfType('call_expression')) {
      const callee = call?.childForFieldName('function')?.text.replace(/^this->/, '');
      if (callee && callee !== own) calledByOthers.add(callee);
    }
  }
  const pick = methods.find((m) => m.isPublic && !calledByOthers.has(m.info.name)) ?? methods.find((m) => m.isPublic) ?? methods[0];
  if (!pick) throw new UserError('parse', 'Found `class Solution`, but no method to call in it.');
  return pick.info;
}

function normalizeType(t: string): string {
  return t.replace(/\bstd::/g, '').replace(/\bconst\b/g, '').replace(/\s+/g, '').trim();
}

export interface TestCase {
  text: string; // as typed, for display
  args: Json[];
}

/**
 * Several test cases, LeetCode style. A leading "Input:" (copied from a problem's examples) is ignored.
 * - `name = value, ...`: a new case starts whenever a parameter is assigned again, so it works both
 *   with one case per line and with one parameter per line.
 * - one value per line (LeetCode's testcase box): every `params.length` lines form a case.
 */
export function parseCases(input: string, params: Param[]): TestCase[] {
  if (params.length === 0) return [{ text: '', args: [] }];
  const lines = input
    .split('\n')
    .map((l) => l.replace(/^\s*Input:?\s*/i, '').trim())
    .filter(Boolean);
  const expected = params.map((p) => p.name).join(', ');
  if (lines.length === 0) throw new UserError('input', `No input given. Expected values for: ${expected}.`);

  const groups: string[][] = [];
  if (lines.some((l) => assignedNames(l, params).length > 0)) {
    let assigned = new Set<string>();
    for (const line of lines) {
      const names = assignedNames(line, params);
      if (groups.length === 0 || names.some((n) => assigned.has(n))) {
        groups.push([]);
        assigned = new Set();
      }
      names.forEach((n) => assigned.add(n));
      groups[groups.length - 1].push(line);
    }
  } else {
    const per = params.filter((p) => !p.optional).length;
    if (lines.length % per !== 0) {
      throw new UserError('input', `Got ${lines.length} line(s), but each test case needs ${per} (${expected}). Use one value per line, or \`name = value, ...\`.`);
    }
    for (let i = 0; i < lines.length; i += per) groups.push(lines.slice(i, i + per));
  }

  return groups.map((g, k) => {
    const text = g.join('\n');
    return { text, args: inCase(k, groups.length, () => parseInput(text, params)) };
  });
}

function assignedNames(line: string, params: Param[]): string[] {
  const names = new Set(params.map((p) => p.name));
  return [...line.matchAll(/(?:^|,)\s*([A-Za-z_]\w*)\s*=/g)].map((m) => m[1]).filter((n) => names.has(n));
}

/** Prefixes input errors with "Test case k:" when there is more than one case. */
function inCase<T>(k: number, total: number, fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof UserError && total > 1) e.message = `Test case ${k + 1}: ${e.message}`;
    throw e;
  }
}

/** One test case: `nums = [2,7,11,15], target = 9`, or one JSON value per line. Missing optional values are null. */
export function parseInput(input: string, params: Param[]): Json[] {
  const text = input.trim();
  const required = params.filter((p) => !p.optional);
  const starts = params.map((p) => {
    const m = new RegExp(`(^|[,\\n])\\s*${p.name}\\s*=`).exec(text);
    return m ? { name: p.name, at: m.index + m[1].length, valueAt: m.index + m[0].length } : null;
  });
  let raw: (string | undefined)[];
  if (required.length > 0 && required.every((p) => starts[params.indexOf(p)])) {
    const sorted = starts.filter((x): x is NonNullable<typeof x> => !!x).sort((a, b) => a.at - b.at);
    const byName = new Map<string, string>();
    sorted.forEach((x, i) => {
      const end = i + 1 < sorted.length ? sorted[i + 1].at : text.length;
      byName.set(x.name, text.slice(x.valueAt, end).trim().replace(/,$/, '').trim());
    });
    raw = params.map((p) => byName.get(p.name));
  } else {
    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length !== required.length) {
      throw new UserError(
        'input',
        `Expected ${required.length} input value(s) (${required.map((p) => p.name).join(', ')}), got ${lines.length}. ` +
          'Use `name = value, ...` or one value per line.',
      );
    }
    raw = params.map((p) => (p.optional ? undefined : lines.shift()));
  }
  return raw.map((r, i) => {
    if (r === undefined) return null;
    try {
      return JSON.parse(r) as Json;
    } catch {
      throw new UserError('input', `Could not parse the value of \`${params[i].name}\`: ${r}`);
    }
  });
}

const INT_TYPES = /^(unsigned)?(int|long|longlong|short|size_t|int64_t|int32_t|uint64_t|uint32_t|unsignedint|unsignedlong|unsignedlonglong)$/;

/** Converts a JSON input value into a C++ initializer for `type`. */
function toCpp(v: Json, type: string, what: string): string {
  if (type.startsWith('vector<') && type.endsWith('>')) {
    if (!Array.isArray(v)) throw new UserError('input', `\`${what}\` should be an array for type ${type}.`);
    const inner = type.slice('vector<'.length, -1);
    return `{${v.map((x, i) => toCpp(x, inner, `${what}[${i}]`)).join(',')}}`;
  }
  if (type === 'ListNode*') return `viz_list(${toCpp(v, 'vector<int>', what)})`; // e.g. vector<ListNode*> lists
  if (type === 'TreeNode*') return `viz_tree(${treeInit(v, what)})`;
  if (type === 'string') {
    if (typeof v !== 'string') throw new UserError('input', `\`${what}\` should be a string.`);
    return JSON.stringify(v);
  }
  if (type === 'char') {
    if (typeof v !== 'string' || v.length !== 1) throw new UserError('input', `\`${what}\` should be a one-character string.`);
    return `'${JSON.stringify(v).slice(1, -1).replace(/'/g, "\\'")}'`;
  }
  if (type === 'bool') {
    if (typeof v !== 'boolean' && v !== 0 && v !== 1) throw new UserError('input', `\`${what}\` should be true/false.`);
    return v ? 'true' : 'false';
  }
  if (INT_TYPES.test(type)) {
    if (typeof v !== 'number' || !Number.isInteger(v)) throw new UserError('input', `\`${what}\` should be an integer.`);
    return Math.abs(v) > 2147483647 ? `${v}LL` : `${v}`;
  }
  if (type === 'double' || type === 'float') {
    if (typeof v !== 'number') throw new UserError('input', `\`${what}\` should be a number.`);
    return String(v);
  }
  throw new UserError('input', `Input type \`${type}\` is not supported yet (parameter \`${what}\`).`);
}

/** A tree in LeetCode's level order ([3,9,20,null,null,15,7]) as a C++ initializer; null → LLONG_MIN. */
function treeInit(v: Json, what: string): string {
  if (!Array.isArray(v) || !v.every((x) => x === null || (typeof x === 'number' && Number.isInteger(x)))) {
    throw new UserError('input', `\`${what}\` should be a tree in level order, like [3,9,20,null,null,15,7].`);
  }
  return `{${v.map((x) => (x === null ? 'LLONG_MIN' : String(x))).join(',')}}`;
}

/** Copy List with Random Pointer's input `[[7,null],[13,0],...]`: [val, index of random or null] per node. */
function randomListInit(v: Json, what: string): string {
  const ok = Array.isArray(v) && v.every((x) => Array.isArray(x) && x.length === 2 && typeof x[0] === 'number' && (x[1] === null || typeof x[1] === 'number'));
  if (!ok) throw new UserError('input', `\`${what}\` should be a list of [val, random_index] pairs, like [[7,null],[13,0]].`);
  return `{${(v as Json[][]).map(([val, r]) => `{${val},${r === null ? 'LLONG_MIN' : r}}`).join(',')}}`;
}

/** main(): runs test case `argv[1]` (one process per case, so each gets its own trace). */
function harness(method: MethodInfo, cases: TestCase[], nodeKind: NodeKind): string {
  const ptr = method.params.find((p) => p.pointer && !isListParam(p) && !isTreeParam(p) && !isNodeParam(p));
  if (ptr) throw new UserError('input', `Pointer parameters (\`${ptr.type}*\`) are not supported yet.`);
  const call = `viz_sol.${method.name}(${method.params.map((_, i) => `viz_a${i}`).join(', ')})`;
  const lines: string[] = [];
  if (method.params.some((p) => isListParam(p) || p.type.includes('ListNode'))) {
    // [1,2,3] → a real ListNode chain; pos >= 0 links the tail back to node `pos` (LeetCode's cycle input)
    lines.push(
      'static ListNode* viz_list(const std::vector<int>& vals, int pos = -1) {',
      '  ListNode* head = nullptr; ListNode** tail = &head; std::vector<ListNode*> nodes;',
      '  for (int v : vals) { *tail = new ListNode(v); nodes.push_back(*tail); tail = &(*tail)->next; }',
      '  if (pos >= 0 && pos < (int)nodes.size()) nodes.back()->next = nodes[pos];',
      '  return head;',
      '}',
    );
  }
  if (method.params.some((p) => isTreeParam(p) || p.type.includes('TreeNode'))) {
    // level order with nulls → a real TreeNode tree; viz_find: LeetCode's `p = 5` means "the node with value 5"
    lines.push(
      'static TreeNode* viz_tree(const std::vector<long long>& v) {',
      '  if (v.empty() || v[0] == LLONG_MIN) return nullptr;',
      '  TreeNode* root = new TreeNode((int)v[0]); std::queue<TreeNode*> q; q.push(root); size_t i = 1;',
      '  while (!q.empty() && i < v.size()) {',
      '    TreeNode* n = q.front(); q.pop();',
      '    if (i < v.size() && v[i] != LLONG_MIN) { n->left = new TreeNode((int)v[i]); q.push(n->left); } i++;',
      '    if (i < v.size() && v[i] != LLONG_MIN) { n->right = new TreeNode((int)v[i]); q.push(n->right); } i++;',
      '  }',
      '  return root;',
      '}',
      'static TreeNode* viz_find(TreeNode* n, int val) {',
      '  if (!n || n->val == val) return n;',
      '  TreeNode* l = viz_find(n->left, val);',
      '  return l ? l : viz_find(n->right, val);',
      '}',
    );
  }
  if (method.params.some(isNodeParam) && nodeKind === 'random') {
    lines.push(
      'static Node* viz_random_list(const std::vector<std::vector<long long>>& v) {',
      '  std::vector<Node*> nodes;',
      '  for (auto& x : v) nodes.push_back(new Node((int)x[0]));',
      '  for (size_t i = 0; i < nodes.size(); i++) {',
      '    if (i + 1 < nodes.size()) nodes[i]->next = nodes[i + 1];',
      '    if (v[i][1] != LLONG_MIN && v[i][1] >= 0 && v[i][1] < (long long)nodes.size()) nodes[i]->random = nodes[v[i][1]];',
      '  }',
      '  return nodes.empty() ? nullptr : nodes[0];',
      '}',
    );
  }
  if (method.params.some(isNodeParam) && nodeKind === 'multilevel') {
    // LeetCode's multilevel serialization: levels end with null; k leading nulls on a level attach it to node k of the level above
    lines.push(
      'static Node* viz_multilevel(const std::vector<long long>& v) {',
      '  Node* head = nullptr; std::vector<Node*> above; size_t i = 0;',
      '  while (i < v.size()) {',
      '    size_t skip = 0;',
      '    if (head) while (i < v.size() && v[i] == LLONG_MIN) { skip++; i++; }',
      '    std::vector<Node*> level;',
      '    for (; i < v.size() && v[i] != LLONG_MIN; i++) {',
      '      Node* n = new Node(); n->val = (int)v[i]; n->prev = n->next = n->child = nullptr;',
      '      if (!level.empty()) { level.back()->next = n; n->prev = level.back(); }',
      '      level.push_back(n);',
      '    }',
      '    i++; // the null that ends the level',
      '    if (level.empty()) continue;',
      '    if (!head) head = level[0];',
      '    else if (skip < above.size()) above[skip]->child = level[0];',
      '    above = level;',
      '  }',
      '  return head;',
      '}',
    );
  }
  if (method.params.some(isNodeParam) && nodeKind === 'graph') {
    // Clone Graph's adjList [[2,4],[1,3],...]: node i+1's neighbors (1-indexed values); returns node 1
    lines.push(
      'static Node* viz_graph(const std::vector<std::vector<int>>& adj) {',
      '  if (adj.empty()) return nullptr;',
      '  std::vector<Node*> nodes;',
      '  for (size_t i = 0; i < adj.size(); i++) nodes.push_back(new Node((int)i + 1));',
      '  for (size_t i = 0; i < adj.size(); i++) for (int v : adj[i]) if (v >= 1 && v <= (int)adj.size()) nodes[i]->neighbors.push_back(nodes[v - 1]);',
      '  return nodes[0];',
      '}',
    );
  }
  lines.push('int main(int argc, char** argv) {', '  viz::begin();', '  switch (argc > 1 ? std::atoi(argv[1]) : 0) {');
  cases.forEach((c, k) => {
    lines.push(`  case ${k}: {`);
    const pos = typeof c.args[method.params.length] === 'number' ? c.args[method.params.length] : -1; // `pos = k`, if given
    let cyclePlaced = false;
    let firstTree = -1; // the parameter that holds the tree; numbers for later TreeNode* params are nodes in it
    let nodeRefs = false;
    inCase(k, cases.length, () =>
      method.params.forEach((p, i) => {
        if (isListParam(p)) {
          lines.push(`    ListNode* viz_a${i} = viz_list(${toCpp(c.args[i], 'vector<int>', p.name)}, ${cyclePlaced ? -1 : pos});`);
          cyclePlaced = true;
        } else if (isTreeParam(p) && typeof c.args[i] === 'number' && firstTree >= 0) {
          lines.push(`    TreeNode* viz_a${i} = viz_find(viz_a${firstTree}, ${c.args[i]});`);
          nodeRefs = true;
        } else if (isNodeParam(p) && nodeKind === 'random') {
          lines.push(`    Node* viz_a${i} = viz_random_list(${randomListInit(c.args[i], p.name)});`);
        } else if (isNodeParam(p) && nodeKind === 'multilevel') {
          lines.push(`    Node* viz_a${i} = viz_multilevel(${treeInit(c.args[i], p.name)});`);
        } else if (isNodeParam(p)) {
          lines.push(`    Node* viz_a${i} = viz_graph(${toCpp(c.args[i], 'vector<vector<int>>', p.name)});`);
        } else if (isTreeParam(p)) {
          lines.push(`    TreeNode* viz_a${i} = viz_tree(${treeInit(c.args[i], p.name)});`);
          if (firstTree < 0) firstTree = i;
        } else {
          lines.push(`    ${p.type} viz_a${i} = ${toCpp(c.args[i], p.type, p.name)};`);
        }
      }),
    );
    lines.push('    Solution viz_sol;');
    if (method.returnType === 'void') {
      lines.push(`    ${call};`);
      if (method.params.length) lines.push('    viz::result(viz_a0);'); // in-place problems: LeetCode checks the first argument
    } else if (nodeRefs && method.returnType === 'TreeNode*') {
      // e.g. Lowest Common Ancestor: LeetCode prints the returned node's value
      lines.push(`    auto viz_r = ${call};`, '    if (viz_r) viz::result(viz_r->val); else viz::result(nullptr);');
    } else {
      lines.push(`    auto viz_r = ${call};`, '    viz::result(viz_r);');
    }
    lines.push('    break;', '  }');
  });
  lines.push('  }', '  return 0;', '}');
  return lines.join('\n');
}

/** Arguments of one call, declared as locals (so non-const reference parameters work). */
function argDecls(m: MethodInfo, args: Json[], prefix: string): string {
  const ptr = m.params.find((p) => p.pointer);
  if (ptr) throw new UserError('input', `Pointer parameters (\`${ptr.type}*\`) are not supported yet. ListNode/TreeNode inputs come in Phase 5/6.`);
  if (args.length !== m.params.length) {
    throw new UserError('input', `\`${m.name}\` takes ${m.params.length} argument(s) (${m.params.map((p) => p.name).join(', ')}), got ${args.length}.`);
  }
  return m.params.map((p, i) => `${p.type} ${prefix}${i} = ${toCpp(args[i], p.type, `${m.name}: ${p.name}`)}; `).join('');
}

/**
 * Design problems (MinStack, LRUCache, ...). Each test case is LeetCode's two lines:
 * the operations (`["MinStack","push",...]`, the first one is the class) and their arguments (`[[],[-2],...]`).
 * Every operation writes one output, so the result is LeetCode's `[null,null,-3,...]`.
 */
function designHarness(classes: Map<string, Node>, cases: TestCase[]): string {
  const lines = ['int main(int argc, char** argv) {', '  viz::begin();', '  switch (argc > 1 ? std::atoi(argv[1]) : 0) {'];
  cases.forEach((c, k) =>
    inCase(k, cases.length, () => {
      const [ops, args] = c.args;
      if (!Array.isArray(ops) || !ops.every((o) => typeof o === 'string') || !Array.isArray(args) || !args.every(Array.isArray)) {
        throw new UserError('input', 'Design problems take two lines: the operations (["MinStack","push",...]) and their arguments ([[],[-2],...]).');
      }
      if (ops.length !== args.length) throw new UserError('input', `${ops.length} operations but ${args.length} argument lists.`);
      const clsName = ops[0] as string;
      const cls = classes.get(clsName);
      if (!cls) throw new UserError('input', `The first operation should be the class to create; there is no class \`${clsName}\` in the code.`);
      // public methods last, so an operation calls the public overload (`update(i, val)`, not a private `update(node, l, r, ...)`)
      const methods = new Map(classMethods(cls).sort((a, b) => Number(a.isPublic) - Number(b.isPublic)).map((m) => [m.info.name, m.info]));
      const ctor = methods.get(clsName) ?? { name: clsName, returnType: '', params: [] };

      lines.push(`  case ${k}: {`);
      lines.push(`    ${argDecls(ctor, args[0] as Json[], 'viz_c')}${clsName} viz_obj${ctor.params.length ? `(${ctor.params.map((_, i) => `viz_c${i}`).join(', ')})` : ''};`);
      lines.push('    viz::outVoid();');
      for (let i = 1; i < ops.length; i++) {
        const m = methods.get(ops[i] as string);
        if (!m) throw new UserError('input', `\`${clsName}\` has no method \`${ops[i]}\` (operation ${i + 1}).`);
        const call = `viz_obj.${m.name}(${m.params.map((_, j) => `viz_a${j}`).join(', ')})`;
        lines.push(`    { ${argDecls(m, args[i] as Json[], 'viz_a')}${m.returnType === 'void' ? `${call}; viz::outVoid();` : `viz::out(${call});`} }`);
      }
      lines.push('    viz::outDone();', '    break;', '  }');
    }),
  );
  lines.push('  }', '  return 0;', '}');
  return lines.join('\n');
}

/** Whether `n` is inside a function body, and not inside a `for (init; …)` initializer (that text is moved). */
function trackable(n: Node): boolean {
  let inBody = false;
  for (let child: Node = n, p = n.parent; p; child = p, p = p.parent) {
    if (p.type === 'for_statement' && p.childForFieldName('initializer')?.id === child.id) return false;
    if (p.type === 'compound_statement') inBody = true;
  }
  return inBody;
}

const LOOKUPS = new Set(['count', 'find', 'at']);

/**
 * Read tracking: `arr[i]` → `arr[viz::ix("arr", i)]`, `grid[i][j]` → `grid[viz::ixr(i)][viz::jx("grid", j)]`,
 * `m.count(k)` / `find` / `at` → `m.count(viz::ix("m", k))`. Indexes and keys are returned unchanged.
 */
function instrumentAccesses(rw: Rewriter, root: Node) {
  const wrapInside = (brackets: Node, open: string) => {
    rw.insert(brackets.startIndex + 1, open);
    rw.insert(brackets.endIndex - 1, ')');
  };
  for (const sub of root.descendantsOfType('subscript_expression')) {
    if (!sub || !trackable(sub)) continue;
    const arr = sub.childForFieldName('argument');
    const idx = sub.childForFieldName('indices');
    const inner = idx?.namedChildren.filter((c) => c && c.type !== 'comment') ?? [];
    if (!arr || !idx || !idx.text.startsWith('[') || inner.length !== 1 || inner[0]!.type === 'initializer_list') continue;
    if (arr.type === 'identifier') {
      const isRow = sub.parent?.type === 'subscript_expression' && sub.parent.childForFieldName('argument')?.id === sub.id;
      wrapInside(idx, isRow ? 'viz::ixr(' : `viz::ix(${cppString(arr.text)}, `);
    } else if (arr.type === 'subscript_expression' && arr.childForFieldName('argument')?.type === 'identifier') {
      wrapInside(idx, `viz::jx(${cppString(arr.childForFieldName('argument')!.text)}, `);
    }
  }
  for (const call of root.descendantsOfType('call_expression')) {
    const mc = memberCall(call);
    if (!call || !mc || !LOOKUPS.has(mc[1]) || !trackable(call)) continue;
    const args = call.childForFieldName('arguments')?.namedChildren.filter((c) => c && c.type !== 'comment') ?? [];
    if (args.length !== 1 || args[0]!.type === 'initializer_list') continue;
    rw.insert(args[0]!.startIndex, `viz::ix(${cppString(mc[0])}, `);
    rw.insert(args[0]!.endIndex, ')');
  }
}

/**
 * C++17 has no reflection, so each struct/class in the pasted code (except Solution) gets a generated
 * `viz_fields` method listing its data members; viz.hpp uses it to print the struct and to follow pointers to it.
 * Inserted just before the closing brace, on the same line.
 */
function addFieldPrinters(rw: Rewriter, root: Node) {
  for (const cls of root.descendantsOfType(['class_specifier', 'struct_specifier'])) {
    const name = cls?.childForFieldName('name');
    const body = cls?.childForFieldName('body');
    if (!cls || !name || !body || name.text === 'Solution' || name.type !== 'type_identifier') continue;
    const fields: string[] = [];
    for (const f of body.namedChildren) {
      if (f?.type !== 'field_declaration') continue;
      if (f.namedChildren.some((c) => (c?.type === 'storage_class_specifier' && c.text === 'static') || c?.type === 'bitfield_clause')) continue;
      for (const d of f.childrenForFieldName('declarator')) {
        if (!d || functionDeclarator(d)) continue;
        fields.push(...declaredNames(d));
      }
    }
    if (fields.length === 0) continue; // e.g. a comparator struct
    const calls = fields.map((n) => `viz_s(${cppString(n)}, ${n}); `).join('');
    rw.insert(body.endIndex - 1, ` public: void viz_fields(viz::Fields& viz_s) const { viz_s.type(${cppString(name.text)}); ${calls}} `);
  }
}

/** Watches for a class's data members, added to each of its methods' frames. */
function memberWatches(ins: Instrumenter, cls: Node, inStaticMethod: boolean): string {
  let out = '';
  for (const f of cls.childForFieldName('body')?.namedChildren ?? []) {
    if (f?.type !== 'field_declaration') continue;
    const isStatic = f.namedChildren.some((c) => c?.type === 'storage_class_specifier' && c.text === 'static');
    if (inStaticMethod && !isStatic) continue;
    const type = f.childForFieldName('type')?.text.replace(/\s+/g, ' ') ?? 'auto';
    for (const d of f.childrenForFieldName('declarator')) {
      if (!d || functionDeclarator(d)) continue; // a method prototype
      for (const name of declaredNames(d)) out += ins.watch(name, `${type}${declaratorSuffix(d)} · member`, isStatic ? name : `this->${name}`);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

export interface Prepared {
  source: string; // full main.cpp
  defines: string[];
  cases: TestCase[];
  hints: VizHints;
  loops: LoopInfo[];
}

export async function prepare(code: string, input: string, wasmDir: string): Promise<Prepared> {
  const parser = await getParser(wasmDir);
  const tree = parser.parse(code);
  if (!tree) throw new UserError('parse', 'Could not parse the code.');
  const root = tree.rootNode;

  // `class Solution` → call its method; otherwise it's a design problem (MinStack, LRUCache, ...).
  const classes = classesIn(root);
  const solution = classes.get('Solution');
  const nodeKind = nodeKindOf(code);
  let main: string;
  let cases: TestCase[];
  if (solution) {
    const method = findSolutionMethod(solution);
    const graphParam = nodeKind === 'graph' ? method.params.find(isNodeParam) : undefined;
    // LeetCode labels Clone Graph's input `adjList = …`, but the parameter is usually `node`
    const text = graphParam ? input.replace(/(^|[\n,])\s*adjList\s*=/g, `$1${graphParam.name} =`) : input;
    cases = parseCases(text, withPos(method.params));
    main = harness(method, cases, nodeKind);
  } else {
    if (classes.size === 0) throw new UserError('parse', 'Could not find `class Solution` (or a design-problem class) in the pasted code.');
    const designParams: Param[] = ['operations', 'arguments'].map((name) => ({ name, type: '', pointer: false }));
    cases = parseCases(input, designParams);
    main = designHarness(classes, cases);
  }

  const ins = new Instrumenter();
  for (const fn of root.descendantsOfType('function_definition')) {
    if (!fn) continue;
    const fd = functionDeclarator(fn.childForFieldName('declarator'));
    const cls = fn.parent?.type === 'field_declaration_list' ? fn.parent.parent : null;
    const isStatic = fn.namedChildren.some((c) => c?.type === 'storage_class_specifier' && c.text === 'static');
    const members = cls ? memberWatches(ins, cls, isStatic) : '';
    if (fd?.childForFieldName('declarator')?.text.replace(/\s+/g, '') === 'operator()') continue; // comparator structs: see isComparator
    ins.instrumentFunction(fd?.childForFieldName('declarator')?.text ?? 'fn', fd?.childForFieldName('parameters') ?? null, fn.childForFieldName('body'), members);
  }

  instrumentAccesses(ins.rw, root);
  addFieldPrinters(ins.rw, root);

  const defines = [];
  const usesNode = root.descendantsOfType('type_identifier').some((t) => t?.text === 'Node');
  if (usesNode && !classes.has('Node')) defines.push({ graph: 'VIZ_DEFINE_GRAPH_NODE', random: 'VIZ_DEFINE_RANDOM_NODE', multilevel: 'VIZ_DEFINE_MULTILEVEL_NODE' }[nodeKind]);
  if (classes.has('ListNode')) defines.push('VIZ_USER_LISTNODE');
  if (classes.has('TreeNode')) defines.push('VIZ_USER_TREENODE');

  const source = ['#include "viz.hpp"', '#line 1 "solution.cpp"', ins.rw.apply(code), '#line 1 "harness.cpp"', main, ''].join('\n');
  const hints = inferHints(root, code);
  const loops = root.descendantsOfType(['for_statement', 'for_range_loop', 'while_statement', 'do_statement']).flatMap((l): LoopInfo[] => {
    if (!l) return [];
    // steps are recorded on the loop's first line, except do-while: on its condition (see Instrumenter.statement)
    const cond = l.type === 'do_statement' ? l.childForFieldName('condition') : null;
    return [{ header: (cond ?? l).startPosition.row + 1, start: l.startPosition.row + 1, end: l.endPosition.row + 1 }];
  });
  tree.delete();
  return { source, defines, cases, hints, loops };
}

const COMPARISON = new Set(['<', '<=', '>', '>=', '==', '!=']);
const ELEMENT_ACCESS = new Set(['top', 'back', 'front']);

/** Bodies of functions and named lambdas that call themselves (directly). */
function recursiveBodies(root: Node): Node[] {
  const out: Node[] = [];
  const callsItself = (body: Node | null, name: string) =>
    !!body &&
    body.descendantsOfType('call_expression').some((c) => {
      const fn = c?.childForFieldName('function');
      return fn?.text === name || fn?.text === `this->${name}`;
    });
  for (const fn of root.descendantsOfType('function_definition')) {
    const name = functionDeclarator(fn?.childForFieldName('declarator') ?? null)?.childForFieldName('declarator')?.text;
    const body = fn?.childForFieldName('body') ?? null;
    if (name && callsItself(body, name)) out.push(body!);
  }
  for (const lambda of root.descendantsOfType('lambda_expression')) {
    if (!lambda) continue;
    const name = lambdaName(lambda);
    const body = lambda.childForFieldName('body');
    // `auto dfs = [&](auto&& self, ...) { ... self(self, ...); }` recurses through its first parameter
    const params = lambda.childForFieldName('declarator')?.childForFieldName('parameters')?.namedChildren ?? [];
    const self = params[0] ? declaredNames(params[0].childForFieldName('declarator'))[0] : undefined;
    if ((name !== 'lambda' && callsItself(body, name)) || (self && callsItself(body, self))) out.push(body!);
  }
  return out;
}

const FIND_NAME = /find|root|leader|anc|get|par/i;
const PARENT_NAME = /^(parent|parents|par|p|fa|root|roots|uf|dsu|boss|leader|link|up)$/i;

/**
 * Arrays used as trees:
 * - forest (union-find): `parent[x] == x` / `x != parent[x]` inside a find-like function, or on a parent-like name
 * - segtree: subscripted both as `t[2 * i]` (or `i << 1`) and `t[2 * i + 1]` / `t[2 * i + 2]` (or `i << 1 | 1`)
 * - fenwick: subscripted by a variable that moves by its lowest bit (`i += i & -i`)
 */
function treeArrays(root: Node): Record<string, 'forest' | 'segtree' | 'fenwick'> {
  const out: Record<string, 'forest' | 'segtree' | 'fenwick'> = {};
  const fns: { name: string; body: Node }[] = [];
  for (const fn of root.descendantsOfType('function_definition')) {
    const name = functionDeclarator(fn?.childForFieldName('declarator') ?? null)?.childForFieldName('declarator')?.text ?? '';
    const body = fn?.childForFieldName('body');
    if (body) fns.push({ name, body });
  }
  for (const lambda of root.descendantsOfType('lambda_expression')) {
    const body = lambda?.childForFieldName('body');
    if (lambda && body) fns.push({ name: lambdaName(lambda), body });
  }
  for (const { name, body } of fns) {
    const text = body.text;
    for (const m of text.matchAll(/\b(\w+)\s*\[\s*(\w+)\s*\]\s*[!=]=\s*(\w+)\b(?=\s*[)&|;?:,])|\b(\w+)\s*[!=]=\s*(\w+)\s*\[\s*(\w+)\s*\](?=\s*[)&|;?:,])/g)) {
      const [arr, idx, other] = m[1] ? [m[1], m[2], m[3]] : [m[5], m[6], m[4]];
      if (idx === other && (FIND_NAME.test(name) || PARENT_NAME.test(arr))) out[arr] = 'forest';
    }
    for (const m of text.matchAll(/\b(\w+)\s*([+-]=|=\s*\1\s*[+-])\s*\(?\s*\1\s*&\s*\(?\s*-\s*\1\b/g)) {
      for (const sub of body.descendantsOfType('subscript_expression')) {
        const arr = sub?.childForFieldName('argument');
        const idx = sub?.childForFieldName('indices')?.namedChildren[0];
        if (arr?.type === 'identifier' && idx?.type === 'identifier' && idx.text === m[1]) out[arr.text] = 'fenwick';
      }
    }
  }
  const left = new Map<string, boolean>();
  const right = new Map<string, boolean>();
  for (const sub of root.descendantsOfType('subscript_expression')) {
    const arr = sub?.childForFieldName('argument');
    const idx = sub?.childForFieldName('indices')?.namedChildren[0]?.text.replace(/\s+/g, '');
    if (arr?.type !== 'identifier' || !idx) continue;
    if (/^(2\*\w+|\w+\*2|\(?\w+<<1\)?)$/.test(idx)) left.set(arr.text, true);
    if (/^(2\*\w+\+[12]|\w+\*2\+[12]|\(?\w+<<1\)?[|+]1)$/.test(idx)) right.set(arr.text, true);
  }
  for (const arr of left.keys()) if (right.has(arr) && !out[arr]) out[arr] = 'segtree';
  return out;
}

/** `X.method(...)` → [X, method], when X is a plain identifier. */
function memberCall(call: Node | null): [string, string] | undefined {
  const fn = call?.childForFieldName('function');
  const obj = fn?.childForFieldName('argument');
  const field = fn?.childForFieldName('field');
  if (fn?.type !== 'field_expression' || obj?.type !== 'identifier' || !field) return undefined;
  return [obj.text, field.text];
}

/**
 * How to draw arrays, grids and containers, guessed from how the code uses them:
 * - pointers: identifiers used inside `arr[...]`, plus variables compared with or set from
 *   `arr.size()` (so `hi = nums.size() - 1` is a pointer on nums even if only `nums[mid]` is read).
 * - cursors: `(row, col)` identifier pairs used as `grid[row][col]`.
 * - kinds: a vector/string used with push_back + pop_back and never indexed is a stack.
 * - stores: containers whose elements are indexes into an array: `temps[st.top()]`, or
 *   `int j = st.top(); ... temps[j]`.
 * `// @viz pointers(arr: a, b)`, `// @viz window(arr: a, b)` and `// @viz stack(x)` / `queue(x)` / `array(x)`
 * override the guesses.
 */
function inferHints(root: Node, code: string): VizHints {
  const pointers: Record<string, Set<string>> = {};
  const cursors: Record<string, Map<string, [string, string]>> = {};
  const stores: Record<string, Set<string>> = {};
  const methodsOn: Record<string, Set<string>> = {};
  const aliases = new Map<string, string>(); // `int j = st.top();`  →  j → st
  const subscripted = new Set<string>();
  const addPointer = (arr: string, id: string) => (pointers[arr] ??= new Set()).add(id);
  const identifiers = (n: Node | null) => (n?.descendantsOfType('identifier') ?? []).flatMap((x) => (x ? [x.text] : []));

  for (const call of root.descendantsOfType('call_expression')) {
    const mc = memberCall(call);
    if (!call || !mc) continue;
    const [obj, method] = mc;
    (methodsOn[obj] ??= new Set()).add(method);
    if (ELEMENT_ACCESS.has(method) && call.parent?.type === 'init_declarator') {
      const alias = declaredNames(call.parent)[0];
      if (alias) aliases.set(alias, obj);
    }
    if (method !== 'size' && method !== 'length') continue;

    // `x = arr.size() - 1`, `x < arr.size()`  →  x is a pointer on arr.
    // (`int n = arr.size()` is a length, not an index: assignments only count with a `- …`.)
    let child: Node = call;
    let p = call.parent;
    let minus = false;
    while (p && (p.type === 'parenthesized_expression' || p.type === 'cast_expression' || (p.type === 'binary_expression' && ['+', '-'].includes(p.childForFieldName('operator')?.text ?? '')))) {
      if (p.type === 'binary_expression' && p.childForFieldName('operator')?.text === '-') minus = true;
      child = p;
      p = p.parent;
    }
    let id: string | undefined;
    if (p?.type === 'init_declarator' && minus) id = declaredNames(p)[0];
    else if (p?.type === 'assignment_expression' && minus) id = p.childForFieldName('left')?.type === 'identifier' ? p.childForFieldName('left')!.text : undefined;
    else if (p?.type === 'binary_expression' && COMPARISON.has(p.childForFieldName('operator')?.text ?? '')) {
      const left = p.childForFieldName('left');
      const other = left?.id === child.id ? p.childForFieldName('right') : left;
      if (other?.type === 'identifier') id = other.text;
    }
    if (id) addPointer(obj, id);
  }

  for (const sub of root.descendantsOfType('subscript_expression')) {
    if (!sub) continue;
    const arr = sub.childForFieldName('argument');
    const indices = sub.childForFieldName('indices');
    if (arr?.type === 'identifier') {
      subscripted.add(arr.text);
      // `text2[j - 1]` → a pointer "j-1" (drawn at j - 1); other index expressions → each identifier in them
      const single = indices?.namedChildren.length === 1 ? indices.namedChildren[0] : null;
      const offset = single?.type === 'binary_expression' ? /^([A-Za-z_]\w*)\s*([+-])\s*(\d+)$/.exec(single.text) : null;
      if (offset) addPointer(arr.text, `${offset[1]}${offset[2]}${offset[3]}`);
      else identifiers(indices).forEach((id) => addPointer(arr.text, id));
      // temps[st.top()] / nums[dq.front()]  or  temps[j] with j = st.top()
      for (const call of indices?.descendantsOfType('call_expression') ?? []) {
        const mc = memberCall(call);
        if (mc && ELEMENT_ACCESS.has(mc[1])) (stores[mc[0]] ??= new Set()).add(arr.text);
      }
      const only = indices?.namedChildren.length === 1 ? indices.namedChildren[0] : null;
      if (only?.type === 'identifier' && aliases.has(only.text)) (stores[aliases.get(only.text)!] ??= new Set()).add(arr.text);
    } else if (arr?.type === 'subscript_expression') {
      const grid = arr.childForFieldName('argument');
      const row = identifiers(arr.childForFieldName('indices'))[0];
      const col = identifiers(indices)[0];
      if (grid?.type === 'identifier' && row && col) (cursors[grid.text] ??= new Map()).set(`${row},${col}`, [row, col]);
    }
  }

  // A vector/string pushed and popped inside a recursive function is a backtracking path (drawn horizontally).
  const recursive = recursiveBodies(root);
  const inRecursion = new Set<string>();
  for (const call of root.descendantsOfType('call_expression')) {
    const mc = memberCall(call);
    if (call && mc?.[1] === 'pop_back' && recursive.some((b) => call.startIndex >= b.startIndex && call.endIndex <= b.endIndex)) inRecursion.add(mc[0]);
  }
  const kinds: VizHints['kinds'] = {};
  for (const [name, methods] of Object.entries(methodsOn)) {
    if (methods.has('pop_back') && !subscripted.has(name)) kinds[name] = inRecursion.has(name) ? 'path' : 'stack';
  }
  for (const [name, kind] of Object.entries(treeArrays(root))) kinds[name] = kind;

  const hints: VizHints = {
    pointers: Object.fromEntries(Object.entries(pointers).map(([k, v]) => [k, [...v]])),
    cursors: Object.fromEntries(Object.entries(cursors).map(([k, v]) => [k, [...v.values()]])),
    windows: {},
    kinds,
    stores: Object.fromEntries(Object.entries(stores).map(([k, v]) => [k, [...v]])),
  };
  for (const m of code.matchAll(/@viz\s+pointers\(\s*(\w+)\s*:\s*([^)]*)\)/g)) {
    hints.pointers[m[1]] = m[2].split(',').map((x) => x.trim()).filter(Boolean);
  }
  for (const m of code.matchAll(/@viz\s+window\(\s*(\w+)\s*:\s*(\w+)\s*,\s*(\w+)\s*\)/g)) {
    hints.windows[m[1]] = [m[2], m[3]];
    hints.pointers[m[1]] = [...new Set([...(hints.pointers[m[1]] ?? []), m[2], m[3]])];
  }
  for (const m of code.matchAll(/@viz\s+(stack|queue|path|array|forest|segtree|fenwick)\(\s*(\w+)\s*\)/g)) {
    hints.kinds[m[2]] = m[1] as VizHints['kinds'][string];
  }
  return hints;
}
