// The trace slicer (BRAINSTORM §7.3): turns a recorded run (up to 10k steps) into a small, accurate prompt.
// Pure TypeScript with no Node or VS Code imports: the extension builds prompts with it, and the panel uses
// `scopeRange` to show which steps a narration covers.
//
// Step numbers are 1-based, as the panel shows them ("step 12 / 108"). Step N records the state *before* its line
// runs, so a log entry for step N shows its line and what running it changed (the diff to step N + 1).
import type { CaseResult, HeapNode, Json, LoopInfo, RunError, Scope, TraceFrame, TraceStep } from './types';

/** Steps `from..to` (0-based, inclusive) and a description. */
export interface ScopeRange {
  from: number;
  to: number;
  label: string;
}

const innermost = (s: TraceStep | undefined): TraceFrame | undefined => s?.stack.at(-1);
const inFrame = (s: TraceStep | undefined, id: number | undefined) => !!s && s.stack.some((f) => f.id === id);

/** The innermost loop around a line. */
export function loopAt(loops: LoopInfo[] | undefined, line: number): LoopInfo | undefined {
  return (loops ?? []).filter((l) => l.start <= line && line <= l.end).sort((a, b) => a.end - a.start - (b.end - b.start))[0];
}

/**
 * - step: just the focus step
 * - call: every step while the focus step's innermost call is on the stack (its own calls included)
 * - iteration: the innermost loop around the focus line, from the header hit that started this pass
 *   to the step before the next header hit (or the loop's exit), in the same call
 */
export function scopeRange(steps: TraceStep[], loops: LoopInfo[] | undefined, focus: number, scope: Scope): ScopeRange | undefined {
  const s = steps[focus];
  const frame = innermost(s);
  if (!s) return undefined;
  if (scope === 'step') return { from: focus, to: focus, label: `step ${focus + 1}` };
  if (!frame) return undefined;
  const sameCall = (i: number) => inFrame(steps[i], frame.id);
  if (scope === 'call') {
    let from = focus;
    let to = focus;
    while (from > 0 && sameCall(from - 1)) from--;
    while (to + 1 < steps.length && sameCall(to + 1)) to++;
    return { from, to, label: `the call ${frame.fn}()` };
  }
  const loop = loopAt(loops, s.line);
  if (!loop) return undefined;
  const own = (i: number) => innermost(steps[i])?.id === frame.id;
  let from = focus;
  while (!(own(from) && steps[from].line === loop.header) && from > 0 && sameCall(from - 1)) from--;
  let to = from;
  while (to + 1 < steps.length && sameCall(to + 1)) {
    const n = steps[to + 1];
    if (own(to + 1) && (n.line === loop.header || n.line < loop.start || n.line > loop.end)) break;
    to++;
  }
  return { from, to, label: `one iteration of the loop on line ${loop.header}` };
}

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

const MAX_ITEMS = 20; // per container; the rest is "…(+N more)"
type Heap = Record<string, HeapNode> | undefined;
const isObj = (v: Json | undefined): v is { [k: string]: Json } => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (xs: Json[], heap: Heap, depth: number) =>
  xs.slice(0, MAX_ITEMS).map((x) => fmt(x, heap, depth + 1)).join(', ') + (xs.length > MAX_ITEMS ? `, …(+${xs.length - MAX_ITEMS} more)` : '');

function nodeText(n: HeapNode, heap: Heap, depth: number): string {
  if (n.$struct) {
    const simple = Object.entries(n.f ?? {}).filter(([, v]) => v === null || typeof v !== 'object');
    return `${n.$struct}{${simple.map(([k, v]) => `${k}: ${fmt(v, heap, depth + 1)}`).join(', ')}}`;
  }
  return `node(${fmt(n.val ?? null, heap, depth + 1)})`;
}

/** A value as short readable text: `[1, 2, …(+98 more)]`, `{a: 1}`, `stack[1, 2] (top 2)`, `node(5)` for a pointer. */
export function fmt(v: Json, heap?: Heap, depth = 0): string {
  if (v === null) return 'null';
  if (typeof v === 'string') return JSON.stringify(v);
  if (v === 2147483647) return 'INT_MAX';
  if (v === -2147483648) return 'INT_MIN';
  if (typeof v !== 'object') return String(v);
  if (Array.isArray(v)) return depth > 3 ? `[${v.length} items]` : `[${list(v, heap, depth)}]`;
  if (typeof v.$ptr === 'string') {
    if (v.bad) return 'invalid pointer';
    const node = heap?.[v.$ptr];
    return node && depth < 3 ? nodeText(node, heap, depth) : 'pointer';
  }
  const tagged = (tag: string) => (Array.isArray(v[tag]) ? (v[tag] as Json[]) : undefined);
  const map = tagged('$map');
  if (map) {
    const pairs = map.filter((e): e is [Json, Json] => Array.isArray(e) && e.length === 2);
    return `{${pairs.slice(0, MAX_ITEMS).map(([k, x]) => `${fmt(k, heap, depth + 1)}: ${fmt(x, heap, depth + 1)}`).join(', ')}${pairs.length > MAX_ITEMS ? `, …(+${pairs.length - MAX_ITEMS} more)` : ''}}`;
  }
  const set = tagged('$set');
  if (set) return `{${list(set, heap, depth)}}`;
  const stack = tagged('$stack');
  if (stack) return `stack[${list(stack, heap, depth)}]${stack.length ? ` (top ${fmt(stack[stack.length - 1], heap, depth + 1)})` : ''}`;
  const queue = tagged('$queue');
  if (queue) return `queue[${list(queue, heap, depth)}]${queue.length ? ` (front ${fmt(queue[0], heap, depth + 1)})` : ''}`;
  const pq = tagged('$heap');
  if (pq) return `priority_queue[${list(pq, heap, depth)}]${pq.length ? ` (top ${fmt(pq[0], heap, depth + 1)})` : ''}`;
  const seq = tagged('$deque') ?? tagged('$seq');
  if (seq) return `deque[${list(seq, heap, depth)}]`;
  if (typeof v.$struct === 'string' && isObj(v.f)) return `${v.$struct}{${Object.entries(v.f).map(([k, x]) => `${k}: ${fmt(x, heap, depth + 1)}`).join(', ')}}`;
  const json = JSON.stringify(v);
  return json.length > 80 ? json.slice(0, 79) + '…' : json;
}

// ---------------------------------------------------------------------------
// Diffs between two steps
// ---------------------------------------------------------------------------

const MAX_CHANGES = 6;
const same = (a: Json | undefined, b: Json | undefined) => JSON.stringify(a) === JSON.stringify(b);

/** What changed in one variable: `i: 1 → 2`, `dp[3]: 0 → 5`, `seen[11] = 2 (added)`, `st = stack[1, 5] (top 5)`. */
function diffVar(name: string, a: Json | undefined, b: Json, ha: Heap, hb: Heap): string[] {
  if (a === undefined) return [`${name} = ${fmt(b, hb)} (declared)`];
  if (same(a, b)) return [];
  const capped = (changes: string[], what: string) =>
    changes.length > MAX_CHANGES ? [...changes.slice(0, MAX_CHANGES - 1), `${name}: ${changes.length} ${what} changed in all`] : changes;
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
    const cells: string[] = [];
    b.forEach((x, i) => {
      const y = a[i];
      if (Array.isArray(x) && Array.isArray(y) && x.length === y.length) {
        x.forEach((c, j) => !same(y[j], c) && cells.push(`${name}[${i}][${j}]: ${fmt(y[j], ha)} → ${fmt(c, hb)}`));
      } else if (!same(y, x)) cells.push(`${name}[${i}]: ${fmt(y, ha)} → ${fmt(x, hb)}`);
    });
    return capped(cells, 'cells');
  }
  const ma = isObj(a) && Array.isArray(a.$map) ? (a.$map as Json[]) : undefined;
  const mb = isObj(b) && Array.isArray(b.$map) ? (b.$map as Json[]) : undefined;
  if (ma && mb) {
    const entries = (m: Json[]) => new Map(m.filter((e): e is [Json, Json] => Array.isArray(e) && e.length === 2).map(([k, x]) => [JSON.stringify(k), { k, x }]));
    const ea = entries(ma);
    const eb = entries(mb);
    const changes: string[] = [];
    for (const [key, { k, x }] of eb) {
      const before = ea.get(key);
      if (!before) changes.push(`${name}[${fmt(k, hb)}] = ${fmt(x, hb)} (added)`);
      else if (!same(before.x, x)) changes.push(`${name}[${fmt(k, hb)}]: ${fmt(before.x, ha)} → ${fmt(x, hb)}`);
    }
    for (const [key, { k }] of ea) if (!eb.has(key)) changes.push(`${name}: erased key ${fmt(k, ha)}`);
    return capped(changes, 'entries');
  }
  const sa = isObj(a) && Array.isArray(a.$set) ? (a.$set as Json[]) : undefined;
  const sb = isObj(b) && Array.isArray(b.$set) ? (b.$set as Json[]) : undefined;
  if (sa && sb) {
    const ka = new Set(sa.map((x) => JSON.stringify(x)));
    const kb = new Set(sb.map((x) => JSON.stringify(x)));
    const changes = [
      ...sb.filter((x) => !ka.has(JSON.stringify(x))).map((x) => `${name}: inserted ${fmt(x, hb)}`),
      ...sa.filter((x) => !kb.has(JSON.stringify(x))).map((x) => `${name}: erased ${fmt(x, ha)}`),
    ];
    return capped(changes, 'elements');
  }
  const before = fmt(a, ha);
  const after = fmt(b, hb);
  return [before.length + after.length < 60 ? `${name}: ${before} → ${after}` : `${name} = ${after}`];
}

/** Links between nodes that changed (relinking a list / tree), and nodes created. */
function diffHeap(ha: Heap, hb: Heap): string[] {
  if (!hb) return [];
  const out: string[] = [];
  for (const [addr, n] of Object.entries(hb)) {
    const before = ha?.[addr];
    if (!before) {
      if (ha) out.push(`new ${nodeText(n, hb, 0)}`);
      continue;
    }
    for (const key of ['val', 'next', 'left', 'right', 'prev', 'random', 'child'] as const) {
      if (key in n && !same(before[key], n[key])) out.push(`${nodeText(before, ha, 0)}.${key}: ${fmt(before[key] ?? null, ha)} → ${fmt(n[key] ?? null, hb)}`);
    }
  }
  return out.length > 4 ? [...out.slice(0, 3), `${out.length} node changes in all`] : out;
}

/** Variables of a frame, the latest declaration of each name (inner scopes can shadow). */
const varsOf = (f: TraceFrame | undefined) => new Map((f?.vars ?? []).map((v) => [v.n, v]));

/** The value of `name[key]` in a frame: a cell, a map value, or set membership; undefined if not found. */
function lookup(f: TraceFrame | undefined, name: string, key: Json): { found: boolean; value?: Json; set?: boolean } {
  const v = varsOf(f).get(name)?.v;
  const at = (xs: Json | undefined, i: Json) => (Array.isArray(xs) && typeof i === 'number' ? xs[i] : undefined);
  if (Array.isArray(key) && key.length === 2) {
    const cell = at(at(v, key[0]), key[1]);
    return { found: cell !== undefined, value: cell };
  }
  if (isObj(v) && Array.isArray(v.$map)) {
    const hit = (v.$map as Json[]).find((e) => Array.isArray(e) && same(e[0], key));
    return { found: Array.isArray(hit), value: Array.isArray(hit) ? hit[1] : undefined };
  }
  if (isObj(v) && Array.isArray(v.$set)) return { found: (v.$set as Json[]).some((x) => same(x, key)), set: true };
  const cell = at(v, key);
  return { found: cell !== undefined, value: cell };
}

/**
 * Cells / keys a step's line read, with the value it read (from the state before the line ran):
 * `nums[2] = 3`, `grid[1][0] = "1"`, `seen[7] (missing)`. A cell the line wrote is logged as an access too;
 * it's left out here, since the change shows it.
 */
function readsText(acc: TraceStep['acc'], before: TraceStep, after: TraceStep): string[] {
  const out: string[] = [];
  const done = new Set<string>();
  for (const [name, key] of acc ?? []) {
    const id = name + JSON.stringify(key);
    if (done.has(id)) continue;
    done.add(id);
    const a = lookup(innermost(before), name, key);
    const b = lookup(innermost(after), name, key);
    if (a.found !== b.found || !same(a.value, b.value)) continue; // written by this line
    const where = Array.isArray(key) && key.length === 2 ? `${name}[${fmt(key[0])}][${fmt(key[1])}]` : `${name}[${fmt(key, before.heap)}]`;
    out.push(a.set ? `${name} contains ${fmt(key, before.heap)}: ${a.found ? 'yes' : 'no'}` : a.found ? `${where} = ${fmt(a.value ?? null, before.heap)}` : `${where} (missing)`);
  }
  return out;
}

/** One log line: `[step 12] line 5 · i: 1 → 2 · reads nums[2]` (what running step 12's line did). */
export function stepEntry(steps: TraceStep[], i: number): string {
  const s = steps[i];
  const n = steps[i + 1];
  const f = innermost(s);
  const parts: string[] = [];
  if ('ret' in s) parts.push(`returns ${fmt(s.ret ?? null, s.heap)}`);
  if (n) {
    const nf = innermost(n);
    if (nf && f && nf.id !== f.id && n.stack.length > s.stack.length) {
      parts.push(`calls ${nf.fn}(${nf.vars.map((v) => `${v.n}=${fmt(v.v, n.heap, 2)}`).join(', ')})`);
    } else if (nf && f && nf.id !== f.id) {
      parts.push(`back in ${nf.fn}()`);
    } else if (nf && f) {
      const before = varsOf(f);
      for (const v of varsOf(nf).values()) parts.push(...diffVar(v.n, before.get(v.n)?.v, v.v, s.heap, n.heap));
    }
    const reads = nf?.id === f?.id ? readsText(n.acc, s, n) : [];
    if (reads.length) parts.push(`reads ${reads.slice(0, 8).join(', ')}${reads.length > 8 ? ', …' : ''}`);
    parts.push(...diffHeap(s.heap, n.heap));
  } else {
    parts.push('(last recorded step)');
  }
  return `[step ${i + 1}] line ${s.line}${parts.length ? ' · ' + parts.join(' · ') : ''}`;
}

/** The call stack and the innermost call's variables at a step. */
export function stateAt(steps: TraceStep[], i: number): string {
  const s = steps[i];
  if (!s) return '';
  const chain = s.stack.map((f) => f.fn + '()').join(' > ');
  const vars = [...varsOf(innermost(s)).values()].map((v) => `  ${v.n} (${v.t}) = ${fmt(v.v, s.heap)}`);
  return [`Call stack: ${chain || '(none)'}`, `Variables of ${innermost(s)?.fn ?? '?'}():`, ...(vars.length ? vars : ['  (none yet)'])].join('\n');
}

/** Distinct consecutive values of each simple variable over a range, for long scopes: `i: 0 → 1 → … → 9`. */
function timelines(steps: TraceStep[], from: number, to: number, frameId: number | undefined): string[] {
  const seen = new Map<string, string[]>();
  for (let i = from; i <= to; i++) {
    const f = innermost(steps[i]);
    if (f?.id !== frameId) continue;
    for (const v of varsOf(f).values()) {
      if (v.v !== null && typeof v.v === 'object') continue;
      const vals = seen.get(v.n) ?? [];
      const text = fmt(v.v);
      if (vals.at(-1) !== text) vals.push(text);
      seen.set(v.n, vals);
    }
  }
  return [...seen].map(([n, vals]) => `  ${n}: ${vals.length > 12 ? [...vals.slice(0, 6), '…', ...vals.slice(-4)].join(' → ') : vals.join(' → ')}`);
}

const MAX_ENTRIES = 80; // longer scopes keep their start and end (45 + 30 of 80), plus value timelines

/** The step log of a range, shortened in the middle when it's longer than `max` entries. */
export function stepLog(steps: TraceStep[], from: number, to: number, max = MAX_ENTRIES): string {
  const count = to - from + 1;
  const idx = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, k) => a + k);
  if (count <= max) return idx(from, to).map((i) => stepEntry(steps, i)).join('\n');
  const headN = Math.round(max * 0.56);
  const tailN = max - headN - 5;
  return [
    ...idx(from, from + headN - 1).map((i) => stepEntry(steps, i)),
    `… steps ${from + headN + 1}–${to - tailN + 1} omitted (${count - headN - tailN} steps). Values of the simple variables over the whole range:`,
    ...timelines(steps, from, to, innermost(steps[from])?.id),
    ...idx(to - tailN + 1, to).map((i) => stepEntry(steps, i)),
  ].join('\n');
}

/**
 * A long run at a glance (for bisecting): evenly spaced steps, each with its line, the call chain and the
 * innermost call's variables, plus each simple variable's values over the whole run.
 */
export function checkpoints(steps: TraceStep[], count = 40): string {
  const n = steps.length;
  const picks = [...new Set(Array.from({ length: Math.min(count, n) }, (_, k) => Math.round((k * (n - 1)) / Math.max(1, Math.min(count, n) - 1))))];
  const entry = (i: number) => {
    const s = steps[i];
    const vars = [...varsOf(innermost(s)).values()].slice(0, 10).map((v) => {
      const text = fmt(v.v, s.heap);
      return `${v.n}=${text.length > 40 ? text.slice(0, 39) + '…' : text}`;
    });
    return `[step ${i + 1}] line ${s.line} · in ${s.stack.map((f) => f.fn).join(' > ')} · ${vars.join(', ') || '(no variables yet)'}`;
  };
  return [...picks.map(entry), 'Values of the simple variables of the first call over the whole run:', ...timelines(steps, 0, n - 1, innermost(steps[0])?.id)].join('\n');
}

// ---------------------------------------------------------------------------
// Prompts
// ---------------------------------------------------------------------------

export function numbered(code: string): string {
  return code
    .split('\n')
    .map((l, i) => `${String(i + 1).padStart(3)}| ${l}`)
    .join('\n');
}

/** Code, input, expected vs actual, and the run's size: the part every prompt starts with. */
export function runHeader(code: string, c: CaseResult | undefined, expected: string | undefined, error?: RunError): string {
  const actual = c?.error ? `${c.error.kind} error: ${c.error.message}` : c?.hasResult ? JSON.stringify(c.result) : error ? `${error.kind} error` : '(none)';
  return [
    'Code (line numbers added):',
    `<code>\n${numbered(code)}\n</code>`,
    c ? `Test input: ${c.input}` : '',
    expected ? `Expected output: ${expected}` : '',
    c ? `Actual output: ${actual}${c.truncated ? ' (the run hit the step cap and was cut off)' : ''}` : '',
    c ? `Recorded steps: ${c.steps.length}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export const LOG_FORMAT =
  'Each log entry is one step: the line that runs at that step, then what running it changed (variables, cells, keys, links between nodes), what it read, a call it makes or a value it returns. A step shows the state *before* its line runs, which is what the student sees on that step in the panel.';

/** The prompt body for narrating a scope. */
export function narrationContext(code: string, c: CaseResult, expected: string | undefined, range: ScopeRange): string {
  const s = c.steps[range.from];
  return [
    runHeader(code, c, expected),
    '',
    `Scope to narrate: ${range.label}, steps ${range.from + 1}–${range.to + 1}${range.from === range.to ? '' : ` (${range.to - range.from + 1} steps)`}.`,
    `State at step ${range.from + 1}, before line ${s?.line} runs:`,
    stateAt(c.steps, range.from),
    '',
    LOG_FORMAT,
    stepLog(c.steps, range.from, range.to),
  ].join('\n');
}

/** The prompt body for explaining a compile error, a crash or a timeout. */
export function errorContext(code: string, c: CaseResult | undefined, expected: string | undefined, error: RunError): string {
  if (error.kind === 'compile') {
    const message = error.message.length > 6000 ? error.message.slice(0, 6000) + '\n…(cut)' : error.message;
    return [
      runHeader(code, undefined, undefined),
      '',
      'Compiler output (clang, C++17). `solution.cpp` is the student\'s code with the line numbers above. `viz::` calls in the quoted source lines and anything in `harness.cpp` were added by the visualizer to record the run (the harness builds the inputs and calls the solution): mention them only if the error is really about them, e.g. an input type the visualizer doesn\'t support.',
      `<compiler>\n${message}\n</compiler>`,
    ].join('\n');
  }
  const steps = c?.steps ?? [];
  const last = steps.length - 1;
  return [
    runHeader(code, c, expected, error),
    '',
    `What happened: ${error.kind === 'timeout' ? 'the run was stopped for taking too long' : 'the program crashed'}. ${error.message}${error.line ? ` (last line reached: ${error.line})` : ''}`,
    last >= 0 ? `State at the last recorded step (step ${last + 1}):\n${stateAt(steps, last)}` : '',
    last >= 0 ? `\n${LOG_FORMAT}\nThe last steps:\n${stepLog(steps, Math.max(0, last - 14), last)}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** For a free question while stepping: the state at the current step and the few steps that led to it. */
export function stepContext(c: CaseResult, focus: number): string {
  return [
    `The student is on step ${focus + 1} of ${c.steps.length} (line ${c.steps[focus]?.line} is about to run).`,
    stateAt(c.steps, focus),
    '',
    LOG_FORMAT,
    'The steps that led here:',
    stepLog(c.steps, Math.max(0, focus - 5), focus),
  ].join('\n');
}
