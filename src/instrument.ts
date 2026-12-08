// Rewrites pasted LeetCode C++ so it records a trace, and generates a main() for it.
// Every insertion stays on the line it belongs to, so (with #line) compiler errors and
// trace line numbers match the user's pasted code.
import * as path from 'path';
import { Language, Node, Parser } from 'web-tree-sitter';
import type { Json, VizHints } from './types';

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

  private watch(name: string, type: string) {
    return `viz::Watch viz_w${this.watchId++}(${cppString(name)}, ${cppString(type)}, ${name}); `;
  }

  /** Watches for every variable a declaration (or parameter) introduces. */
  private watchesFor(typeNode: Node | null, declarators: (Node | null)[]): string {
    const base = typeNode?.text.replace(/\s+/g, ' ') ?? 'auto';
    let out = '';
    for (const d of declarators) {
      if (d?.childForFieldName('value')?.type === 'lambda_expression') continue; // a lambda has no useful value to show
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

  /** A function or lambda: push a frame, watch its parameters, instrument its body. */
  instrumentFunction(name: string, params: Node | null, body: Node | null) {
    if (!body || body.type !== 'compound_statement') return;
    this.rw.insert(body.startIndex + 1, ` viz::Frame viz_frame(${cppString(name)}); ${this.paramWatches(params)}`);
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

      default:
        // expression_statement, return_statement, break/continue, ...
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
        this.instrumentFunction(lambdaName(c), params, c.childForFieldName('body'));
      } else if (!c.type.endsWith('_statement')) {
        this.lambdasIn(c);
      }
    }
  }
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
}

export interface MethodInfo {
  name: string;
  returnType: string;
  params: Param[];
}

function findSolutionMethod(root: Node): MethodInfo {
  const cls = root.descendantsOfType(['class_specifier', 'struct_specifier']).find((c) => c?.childForFieldName('name')?.text === 'Solution');
  if (!cls) throw new UserError('parse', 'Could not find `class Solution` in the pasted code.');
  const body = cls.childForFieldName('body');
  let isPublic = cls.type === 'struct_specifier';
  let fallback: MethodInfo | undefined;
  for (const c of body?.namedChildren ?? []) {
    if (!c) continue;
    if (c.type === 'access_specifier') {
      isPublic = c.text.startsWith('public');
      continue;
    }
    if (c.type !== 'function_definition') continue;
    const fd = functionDeclarator(c.childForFieldName('declarator'));
    const name = fd?.childForFieldName('declarator')?.text ?? '';
    if (!name || name === 'Solution' || name.startsWith('~')) continue;
    const params: Param[] = [];
    for (const p of fd?.childForFieldName('parameters')?.namedChildren ?? []) {
      if (!p || !p.type.includes('parameter_declaration')) continue;
      const d = p.childForFieldName('declarator');
      const suffix = declaratorSuffix(d);
      params.push({
        type: normalizeType(p.childForFieldName('type')?.text ?? ''),
        pointer: suffix.includes('*'),
        name: declaredNames(d)[0] ?? `arg${params.length}`,
      });
    }
    const info: MethodInfo = {
      name,
      returnType: normalizeType(c.childForFieldName('type')?.text ?? 'void') + (declaratorSuffix(c.childForFieldName('declarator')).includes('*') ? '*' : ''),
      params,
    };
    if (isPublic) return info;
    fallback ??= info;
  }
  if (fallback) return fallback;
  throw new UserError('parse', 'Found `class Solution`, but no method to call in it.');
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
    .map((l) => l.replace(/^\s*Input:\s*/i, '').trim())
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
    if (lines.length % params.length !== 0) {
      throw new UserError('input', `Got ${lines.length} line(s), but each test case needs ${params.length} (${expected}). Use one value per line, or \`name = value, ...\`.`);
    }
    for (let i = 0; i < lines.length; i += params.length) groups.push(lines.slice(i, i + params.length));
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

/** One test case: `nums = [2,7,11,15], target = 9`, or one JSON value per line. */
export function parseInput(input: string, params: Param[]): Json[] {
  const text = input.trim();
  const starts = params.map((p) => {
    const m = new RegExp(`(^|[,\\n])\\s*${p.name}\\s*=`).exec(text);
    return m ? { name: p.name, at: m.index + m[1].length, valueAt: m.index + m[0].length } : null;
  });
  let raw: string[];
  if (params.length > 0 && starts.every((s) => s)) {
    const sorted = [...(starts as NonNullable<(typeof starts)[number]>[])].sort((a, b) => a.at - b.at);
    const byName = new Map<string, string>();
    sorted.forEach((s, i) => {
      const end = i + 1 < sorted.length ? sorted[i + 1].at : text.length;
      byName.set(s.name, text.slice(s.valueAt, end).trim().replace(/,$/, '').trim());
    });
    raw = params.map((p) => byName.get(p.name)!);
  } else {
    raw = text.split('\n').map((l) => l.trim()).filter(Boolean);
    if (raw.length !== params.length) {
      throw new UserError(
        'input',
        `Expected ${params.length} input value(s) (${params.map((p) => p.name).join(', ')}), got ${raw.length}. ` +
          'Use `name = value, ...` or one value per line.',
      );
    }
  }
  return raw.map((r, i) => {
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

/** main(): runs test case `argv[1]` (one process per case, so each gets its own trace). */
function harness(method: MethodInfo, cases: TestCase[]): string {
  const ptr = method.params.find((p) => p.pointer);
  if (ptr) throw new UserError('input', `Pointer parameters (\`${ptr.type}*\`) are not supported yet. ListNode/TreeNode inputs come in Phase 5/6.`);
  const call = `viz_sol.${method.name}(${method.params.map((_, i) => `viz_a${i}`).join(', ')})`;
  const lines = ['int main(int argc, char** argv) {', '  viz::begin();', '  switch (argc > 1 ? std::atoi(argv[1]) : 0) {'];
  cases.forEach((c, k) => {
    lines.push(`  case ${k}: {`);
    inCase(k, cases.length, () =>
      method.params.forEach((p, i) => lines.push(`    ${p.type} viz_a${i} = ${toCpp(c.args[i], p.type, p.name)};`)),
    );
    lines.push('    Solution viz_sol;');
    if (method.returnType === 'void') {
      lines.push(`    ${call};`);
      if (method.params.length) lines.push('    viz::result(viz_a0);'); // in-place problems: LeetCode checks the first argument
    } else {
      lines.push(`    auto viz_r = ${call};`, '    viz::result(viz_r);');
    }
    lines.push('    break;', '  }');
  });
  lines.push('  }', '  return 0;', '}');
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

export interface Prepared {
  source: string; // full main.cpp
  defines: string[];
  method: MethodInfo;
  cases: TestCase[];
  hints: VizHints;
}

export async function prepare(code: string, input: string, wasmDir: string): Promise<Prepared> {
  const parser = await getParser(wasmDir);
  const tree = parser.parse(code);
  if (!tree) throw new UserError('parse', 'Could not parse the code.');
  const root = tree.rootNode;

  const method = findSolutionMethod(root);
  const cases = parseCases(input, method.params);

  const ins = new Instrumenter();
  for (const fn of root.descendantsOfType('function_definition')) {
    if (!fn) continue;
    const fd = functionDeclarator(fn.childForFieldName('declarator'));
    ins.instrumentFunction(fd?.childForFieldName('declarator')?.text ?? 'fn', fd?.childForFieldName('parameters') ?? null, fn.childForFieldName('body'));
  }

  const userTypes = new Set(
    root
      .descendantsOfType(['struct_specifier', 'class_specifier'])
      .filter((s) => s?.childForFieldName('body'))
      .map((s) => s!.childForFieldName('name')?.text),
  );
  const defines = [];
  if (userTypes.has('ListNode')) defines.push('VIZ_USER_LISTNODE');
  if (userTypes.has('TreeNode')) defines.push('VIZ_USER_TREENODE');

  const source = ['#include "viz.hpp"', '#line 1 "solution.cpp"', ins.rw.apply(code), '#line 1 "harness.cpp"', harness(method, cases), ''].join('\n');
  const hints = inferHints(root, code);
  tree.delete();
  return { source, defines, method, cases, hints };
}

const COMPARISON = new Set(['<', '<=', '>', '>=', '==', '!=']);

/**
 * How to draw arrays and grids, guessed from how the code indexes them:
 * - pointers: identifiers used inside `arr[...]`, plus variables compared with or set from
 *   `arr.size()` (so `hi = nums.size() - 1` is a pointer on nums even if only `nums[mid]` is read).
 * - cursors: `(row, col)` identifier pairs used as `grid[row][col]`.
 * `// @viz pointers(arr: a, b)` and `// @viz window(arr: a, b)` override the guesses.
 */
function inferHints(root: Node, code: string): VizHints {
  const pointers: Record<string, Set<string>> = {};
  const cursors: Record<string, Map<string, [string, string]>> = {};
  const addPointer = (arr: string, id: string) => (pointers[arr] ??= new Set()).add(id);
  const identifiers = (n: Node | null) => (n?.descendantsOfType('identifier') ?? []).flatMap((x) => (x ? [x.text] : []));

  for (const sub of root.descendantsOfType('subscript_expression')) {
    if (!sub) continue;
    const arr = sub.childForFieldName('argument');
    const indices = sub.childForFieldName('indices');
    if (arr?.type === 'identifier') {
      identifiers(indices).forEach((id) => addPointer(arr.text, id));
    } else if (arr?.type === 'subscript_expression') {
      const grid = arr.childForFieldName('argument');
      const row = identifiers(arr.childForFieldName('indices'))[0];
      const col = identifiers(indices)[0];
      if (grid?.type === 'identifier' && row && col) (cursors[grid.text] ??= new Map()).set(`${row},${col}`, [row, col]);
    }
  }

  // `x = arr.size() - 1`, `int x = arr.size()`, `x < arr.size()`  →  x is a pointer on arr
  for (const call of root.descendantsOfType('call_expression')) {
    const fn = call?.childForFieldName('function');
    const obj = fn?.childForFieldName('argument');
    const field = fn?.childForFieldName('field')?.text;
    if (!call || fn?.type !== 'field_expression' || obj?.type !== 'identifier' || (field !== 'size' && field !== 'length')) continue;
    let child: Node = call;
    let p = call.parent;
    while (p && (p.type === 'parenthesized_expression' || p.type === 'cast_expression' || (p.type === 'binary_expression' && ['+', '-'].includes(p.childForFieldName('operator')?.text ?? '')))) {
      child = p;
      p = p.parent;
    }
    let id: string | undefined;
    if (p?.type === 'init_declarator') id = declaredNames(p)[0];
    else if (p?.type === 'assignment_expression') id = p.childForFieldName('left')?.type === 'identifier' ? p.childForFieldName('left')!.text : undefined;
    else if (p?.type === 'binary_expression' && COMPARISON.has(p.childForFieldName('operator')?.text ?? '')) {
      const left = p.childForFieldName('left');
      const other = left?.id === child.id ? p.childForFieldName('right') : left;
      if (other?.type === 'identifier') id = other.text;
    }
    if (id) addPointer(obj.text, id);
  }

  const hints: VizHints = {
    pointers: Object.fromEntries(Object.entries(pointers).map(([k, v]) => [k, [...v]])),
    cursors: Object.fromEntries(Object.entries(cursors).map(([k, v]) => [k, [...v.values()]])),
    windows: {},
  };
  for (const m of code.matchAll(/@viz\s+pointers\(\s*(\w+)\s*:\s*([^)]*)\)/g)) {
    hints.pointers[m[1]] = m[2].split(',').map((x) => x.trim()).filter(Boolean);
  }
  for (const m of code.matchAll(/@viz\s+window\(\s*(\w+)\s*:\s*(\w+)\s*,\s*(\w+)\s*\)/g)) {
    hints.windows[m[1]] = [m[2], m[3]];
    hints.pointers[m[1]] = [...new Set([...(hints.pointers[m[1]] ?? []), m[2], m[3]])];
  }
  return hints;
}
