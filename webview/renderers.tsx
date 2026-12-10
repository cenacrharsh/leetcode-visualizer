// Visual renderers for traced values (SVG). Animation rules (BRAINSTORM §6.2):
// elements are keyed by a stable identity so they move instead of being redrawn; CSS transitions
// on `transform` (duration --dur) do the motion; a flash restarts by re-keying an inner element.
import { createContext, useContext, useId } from 'react';
import type { HeapNode, Json, PtrJson, TraceFrame, TraceStep, TraceVar, VizHints } from '../src/types';

export const cls = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(' ');
export const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

export const isPtr = (x: Json | undefined): x is PtrJson & { [k: string]: Json } => typeof x === 'object' && x !== null && !Array.isArray(x) && typeof x.$ptr === 'string';
export const ptrAddr = (x: Json | undefined) => (isPtr(x) && !x.bad ? x.$ptr : undefined);

/** A struct value of the pasted code: {"$struct": "Edge", "f": {"cost": 3, ...}}. */
export interface StructJson {
  $struct: string;
  f: { [field: string]: Json };
}
export const isStruct = (x: Json | undefined): x is StructJson & { [k: string]: Json } =>
  typeof x === 'object' && x !== null && !Array.isArray(x) && typeof x.$struct === 'string' && typeof x.f === 'object' && x.f !== null && !Array.isArray(x.f);

const fmt = (x: Json): string =>
  typeof x === 'string'
    ? JSON.stringify(x)
    : isPtr(x)
      ? `→@${x.$ptr.slice(-4)}`
      : isStruct(x)
        ? `(${Object.values(x.f).map(fmt).join(',')})` // a struct in a cell: its field values, in order
        : typeof x === 'object' && x !== null
          ? JSON.stringify(x)
          : String(x);
export const fmtCell = (x: Json, heap?: Record<string, HeapNode>): string => {
  if (isPtr(x) && heap?.[x.$ptr]) return `→${nodeText(heap[x.$ptr])}`; // a node pointer in a container: its value
  return typeof x === 'string' ? (x === ' ' ? '␣' : x) : fmt(x);
};

export const isStructNode = (n: HeapNode) => typeof n.$struct === 'string';
/**
 * A struct node's simple fields, short: true flags by name (`isEnd`), non-empty strings as is (a trie's `word`),
 * numbers as `name=value`. Pointers, containers, false and empty values are left out.
 */
export function structSummary(f: { [field: string]: Json }): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(f)) {
    if (v === true) parts.push(k);
    else if (typeof v === 'string' && v) parts.push(v);
    else if (typeof v === 'number') parts.push(`${k}=${v}`);
  }
  return parts.join(' ');
}
/** Short text for a heap node: its value, or for a struct node its simple fields (else its type name). */
export const nodeText = (n: HeapNode): string => (isStructNode(n) ? structSummary(n.f ?? {}) || n.$struct! : fmtCell(n.val ?? null));

/** The current step's heap, so containers of node pointers (a BFS queue) can show node values. */
export const HeapContext = createContext<Record<string, HeapNode> | undefined>(undefined);
/** Components shadow the module-level fmtCell with this one, which knows the heap. */
const useCellFormat = () => {
  const heap = useContext(HeapContext);
  return (x: Json) => fmtCell(x, heap);
};
/** Width of `s` in the editor font the SVG text uses (fonts differ per theme/user, so measure instead of guessing). */
let measureCtx: CanvasRenderingContext2D | null | undefined;
let editorFont: string | undefined;
export function measure(s: string, px: number): number {
  measureCtx ??= document.createElement('canvas').getContext('2d');
  if (!measureCtx) return s.length * px * 0.62;
  editorFont ??= getComputedStyle(document.body).getPropertyValue('--vscode-editor-font-family').trim() || 'monospace';
  measureCtx.font = `${px}px ${editorFont}`;
  return measureCtx.measureText(s).width;
}
const textWidth = (s: string) => measure(s, 13) + 16; // cell text is 13px, plus padding
export const shorten = (s: string, max = 40) => (s.length > max ? s.slice(0, max - 1) + '…' : s);

// ---------------------------------------------------------------------------
// Value dispatch
// ---------------------------------------------------------------------------

type Cell = string | number | boolean | null;
interface MapJson {
  $map: Json[];
  unordered?: boolean;
}
interface SetJson {
  $set: Json[];
  unordered?: boolean;
}

/** Equal cell values (cells can hold node pointers, which are objects: compare by value, not identity). */
const sameCell = (a: Json | undefined, b: Json | undefined) => a === b || (typeof a === 'object' && a !== null && JSON.stringify(a) === JSON.stringify(b));

const isObj = (v: Json | undefined): v is { [k: string]: Json } => typeof v === 'object' && v !== null && !Array.isArray(v);
export const isMap = (v: Json | undefined): v is MapJson & { [k: string]: Json } => isObj(v) && Array.isArray(v.$map);
export const isSet = (v: Json | undefined): v is SetJson & { [k: string]: Json } => isObj(v) && Array.isArray(v.$set);
const isSimple = (x: Json) => x === null || typeof x !== 'object' || isPtr(x);
/** A row of cells: simple values, node pointers, or small structs of simple fields (drawn as `(3,0,1)`). */
const isCells = (v: Json | undefined): v is Cell[] => Array.isArray(v) && v.every((x) => isSimple(x) || (isStruct(x) && Object.values(x.f).every(isSimple)));
const isInts = (v: Json | undefined): v is number[] => Array.isArray(v) && v.every((x) => typeof x === 'number' && Number.isInteger(x));
/** vector<string> board (N-Queens, Word Search): 2+ strings of the same length 2+, drawn as a character grid. */
const isStringGrid = (v: Json | undefined): v is string[] =>
  Array.isArray(v) && v.length >= 2 && v.every((r) => typeof r === 'string' && r.length >= 2 && r.length === (v[0] as string).length);
/** vector<vector<T>> of simple values (rows may differ in length). */
const isGrid = (v: Json | undefined): v is Cell[][] => Array.isArray(v) && v.length > 0 && v.every((row) => isCells(row) && Array.isArray(row));

type SeqKind = 'stack' | 'queue' | 'deque' | 'path';

/** Stacks, queues and deques: tagged containers, or plain vectors/strings the hints say are used as one. */
function seqOf(v: TraceVar | undefined, hints: VizHints): { kind: SeqKind; items: Json[] } | undefined {
  if (!v) return undefined;
  if (isObj(v.v)) {
    for (const [tag, kind] of [['$stack', 'stack'], ['$queue', 'queue'], ['$deque', 'deque'], ['$seq', 'deque']] as const) {
      if (Array.isArray(v.v[tag])) return { kind, items: v.v[tag] as Json[] };
    }
    return undefined;
  }
  const kind = hints.kinds[v.n];
  if (kind !== 'stack' && kind !== 'queue' && kind !== 'path') return undefined;
  if (Array.isArray(v.v)) return { kind, items: v.v };
  if (typeof v.v === 'string') return { kind, items: [...v.v] };
  return undefined;
}

/** Elements of a container as a list (for "which indexes are on the stack"). */
const elementsOf = (v: TraceVar | undefined, hints: VizHints): Json[] => seqOf(v, hints)?.items ?? (Array.isArray(v?.v) ? v!.v : []);

export function ValueView(p: {
  v: TraceVar;
  prev?: TraceVar;
  frame: TraceFrame;
  prevFrame?: TraceFrame;
  hints: VizHints;
  stepKey: number;
  crashed: boolean;
  heap?: Record<string, HeapNode>;
  reads?: Json[]; // indexes / [row, col] / keys this variable was read at since the previous step
  stack?: TraceFrame[]; // the whole call stack (a union-find's recursive `find` calls)
}) {
  const { v, prev } = p;
  const reads = p.reads ?? [];
  if (isPtr(v.v) || (v.v === null && v.t.includes('*'))) {
    // A node pointer: drawn as a label in the linked-list view; here just where it points.
    const node = ptrAddr(v.v) ? p.heap?.[ptrAddr(v.v)!] : undefined;
    const what = node && isStructNode(node) ? `${node.$struct} ${structSummary(node.f ?? {})}`.trim() : node ? `node ${nodeText(node)}` : '';
    const text = v.v === null ? 'null' : isPtr(v.v) && v.v.bad ? 'invalid pointer' : node ? `→ ${what}` : '→ ?';
    const changed = prev !== undefined && JSON.stringify(prev.v) !== JSON.stringify(v.v);
    return (
      <span key={changed ? `c${p.stepKey}` : 'same'} className={cls('scalar mono', changed && 'changed', v.v === null && 'muted')} title={isPtr(v.v) ? v.v.$ptr : undefined}>
        {text}
      </span>
    );
  }
  const seq = seqOf(v, p.hints);
  if (seq) {
    const props = { items: seq.items, prev: seqOf(prev, p.hints)?.items, sub: storedValue(v.n, p.frame, p.hints), stepKey: p.stepKey };
    return seq.kind === 'stack' ? <StackView {...props} /> : <LaneView kind={seq.kind} {...props} />;
  }
  if (isObj(v.v) && Array.isArray(v.v.$heap)) {
    const before = isObj(prev?.v) && Array.isArray(prev.v.$heap) ? (prev.v.$heap as Json[]) : undefined;
    return <HeapView items={v.v.$heap as Json[]} prev={before} stepKey={p.stepKey} />;
  }
  if (isMap(v.v)) {
    return <MapView value={v.v} prev={isMap(prev?.v) ? prev.v : undefined} reads={reads} stepKey={p.stepKey} />;
  }
  if (isSet(v.v)) {
    return <SetView value={v.v} prev={isSet(prev?.v) ? prev.v : undefined} reads={reads} stepKey={p.stepKey} />;
  }
  if (isStruct(v.v)) {
    return <StructView {...p} value={v.v} prevValue={isStruct(prev?.v) ? prev.v : undefined} />;
  }
  if (isStringGrid(v.v)) {
    const rows = v.v.map((r) => [...r]);
    const before = isStringGrid(prev?.v) ? prev.v.map((r) => [...r]) : undefined;
    return <GridView rows={rows} prev={before} cursors={cursorPositions(v.n, p.frame, p.hints)} frontier={gridFrontier(p.frame, rows.length, rows[0]?.length ?? 0)} reads={reads} stepKey={p.stepKey} crashed={p.crashed} />;
  }
  if (isGrid(v.v)) {
    return <GridView rows={v.v} prev={isGrid(prev?.v) ? prev.v : undefined} cursors={cursorPositions(v.n, p.frame, p.hints)} frontier={gridFrontier(p.frame, v.v.length, Math.max(...v.v.map((r) => r.length)))} reads={reads} stepKey={p.stepKey} crashed={p.crashed} />;
  }
  const marks = arrayMarks(v.n, p.frame, p.prevFrame, p.hints);
  const kind = p.hints.kinds[v.n];
  if (isInts(v.v) && (kind === 'forest' || kind === 'segtree' || kind === 'fenwick')) {
    const before = isInts(prev?.v) ? prev.v : undefined;
    const array = <ArrayView items={v.v} prev={before} {...marks} reads={reads} stepKey={p.stepKey} crashed={p.crashed} fenwick={kind === 'fenwick'} />;
    if (kind === 'fenwick') return array;
    if (kind === 'segtree') {
      return (
        <div className="stacked">
          <SegTreeView name={v.n} items={v.v} prev={before} reads={reads} ptrs={marks.ptrs} stepKey={p.stepKey} />
          {array}
        </div>
      );
    }
    return (
      <div className="stacked">
        {array}
        <ForestView name={v.n} parent={v.v} prev={before} ptrs={marks.ptrs} frame={p.frame} stack={p.stack} hints={p.hints} stepKey={p.stepKey} />
      </div>
    );
  }
  if (isCells(v.v)) {
    const array = <ArrayView items={v.v} prev={isCells(prev?.v) ? prev.v : undefined} {...marks} reads={reads} stepKey={p.stepKey} crashed={p.crashed} />;
    const first = (v.v as Json[]).find(isStruct);
    if (!first) return array;
    return (
      <div className="stacked">
        <div className="muted small mono">({Object.keys(first.f).join(', ')})</div>
        {array}
      </div>
    );
  }
  if (typeof v.v === 'string' && /string/.test(v.t)) {
    return <ArrayView items={[...v.v]} prev={typeof prev?.v === 'string' ? [...prev.v] : undefined} {...marks} reads={reads} stepKey={p.stepKey} crashed={p.crashed} />;
  }
  const changed = prev !== undefined && JSON.stringify(prev.v) !== JSON.stringify(v.v);
  return (
    <span key={changed ? `c${p.stepKey}` : 'same'} className={cls('scalar mono', changed && 'changed')}>
      {/\bchar\b/.test(v.t) && typeof v.v === 'string' ? `'${v.v}'` : fmt(v.v)}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Arrays and strings: cells with index pointers
// ---------------------------------------------------------------------------

interface Ptr {
  name: string;
  index: number;
}

const intVar = (frame: TraceFrame, name: string) => {
  const v = frame.vars.findLast((x) => x.n === name);
  return v && typeof v.v === 'number' && Number.isInteger(v.v) ? v.v : undefined;
};

/** Index-variable pairs that bound a window, e.g. `l..r` in a sliding window or `lo..hi` in binary search. */
const WINDOW_PAIRS: [string, string][] = [
  ['l', 'r'],
  ['left', 'right'],
  ['lo', 'hi'],
  ['low', 'high'],
  ['start', 'end'],
];

interface ArrayMarks {
  ptrs: Ptr[];
  window?: [number, number];
  members?: Set<number>; // indexes currently held by a container that stores indexes into this array
  evicted?: Set<number>; // indexes that container dropped since the previous step
}

/**
 * Pointer arrows on an array (integer variables of this frame used as its indexes, see inferHints),
 * the window between a pair of them, if any (`// @viz window(...)` first, then WINDOW_PAIRS), and
 * which of its indexes sit in a stack/queue that stores indexes into it (monotonic stacks).
 */
function arrayMarks(arr: string, frame: TraceFrame, prevFrame: TraceFrame | undefined, hints: VizHints): ArrayMarks {
  const names = new Set(hints.pointers[arr] ?? []);
  let window: [number, number] | undefined;
  for (const [a, b] of hints.windows[arr] ? [hints.windows[arr]] : WINDOW_PAIRS) {
    const from = intVar(frame, a);
    const to = intVar(frame, b);
    if (from === undefined || to === undefined || !(names.has(a) || names.has(b) || hints.windows[arr])) continue;
    names.add(a).add(b); // show both ends even if only one is used as an index
    window = [from, to];
    break;
  }
  const ptrs: Ptr[] = [];
  for (const spec of names) {
    // "j" or "j-1" / "i+1" (an index written as `name ± k`)
    const m = /^(\w+)([+-]\d+)?$/.exec(spec);
    const value = m ? intVar(frame, m[1]) : undefined;
    if (m && value !== undefined) ptrs.push({ name: spec, index: value + Number(m[2] ?? 0) });
  }
  let members: Set<number> | undefined;
  let evicted: Set<number> | undefined;
  for (const [container, arrays] of Object.entries(hints.stores)) {
    if (!arrays.includes(arr)) continue;
    const ints = (f?: TraceFrame) => elementsOf(f?.vars.findLast((x) => x.n === container), hints).filter((x): x is number => typeof x === 'number');
    members = new Set(ints(frame));
    if (prevFrame) evicted = new Set(ints(prevFrame).filter((i) => !members!.has(i)));
    break;
  }
  return { ptrs, window, members, evicted };
}

/** For a container storing indexes into an array: shows `arr[x]` under each element x. */
function storedValue(container: string, frame: TraceFrame, hints: VizHints): ((x: Json) => string | undefined) | undefined {
  for (const arrName of hints.stores[container] ?? []) {
    const arr = frame.vars.findLast((x) => x.n === arrName)?.v;
    if (!isCells(arr)) continue;
    return (x) => (typeof x === 'number' && x >= 0 && x < arr.length ? `${arrName}[${x}] = ${fmtCell(arr[x])}` : undefined);
  }
  return undefined;
}

const CW = 44; // cell width (arrays widen theirs to fit their values)
const CH = 34; // cell height
const IDX = 20; // index label row
const PTR = 26; // height of one pointer row

function ArrayView(p: { items: Cell[]; prev?: Cell[]; reads?: Json[]; stepKey: number; crashed: boolean; fenwick?: boolean } & ArrayMarks) {
  const fmtCell = useCellFormat();
  const arrowId = useId();
  const n = p.items.length;
  const CW = clamp(Math.max(0, ...p.items.map((x) => textWidth(fmtCell(x)))), 44, 140); // cell width: fits the widest value
  const changedIdx = p.items.map((x, i) => (p.prev !== undefined && (i >= p.prev.length || !sameCell(p.prev[i], x)) ? i : -1)).filter((i) => i >= 0);
  const read = new Set((p.reads ?? []).filter((r): r is number => typeof r === 'number' && r >= 0 && r < n));
  // dependency arrows: when one cell was written, arcs from the cells read to compute it
  const target = changedIdx.length === 1 ? changedIdx[0] : undefined;
  const sources = target === undefined ? [] : [...read].filter((i) => i !== target);
  const levels = new Map<number, number>();
  const placed = p.ptrs.map((ptr) => {
    const slot = clamp(ptr.index, -1, n);
    const level = levels.get(slot) ?? 0;
    levels.set(slot, level + 1);
    return { ...ptr, slot, level, oob: ptr.index < 0 || ptr.index >= n };
  });
  const leftPad = placed.some((x) => x.slot < 0) ? 1 : 0;
  const rightPad = placed.some((x) => x.slot >= n) ? 1 : 0;
  const rows = Math.max(0, ...placed.map((x) => x.level + 1));
  const width = (Math.max(n, 1) + leftPad + rightPad) * CW + 2;
  const ARC = 18; // room above the cells for dependency arcs
  // Fenwick tree: bit[i] holds the sum of the lowbit(i) positions ending at i; one bar per i, a lane per lowbit
  const LANE = 8;
  const lanes = p.fenwick && n > 1 ? Math.floor(Math.log2(n - 1)) + 1 : 0;
  const barsY = CH + IDX + rows * PTR + 6;
  const height = ARC + CH + IDX + rows * PTR + 4 + (lanes ? lanes * LANE + 6 : 0);
  // The window covers cells from..to (inclusive), clipped to the array; an empty window (from > to) is not drawn.
  const win = p.window && n > 0 ? [clamp(p.window[0], 0, n - 1), clamp(p.window[1], 0, n - 1)] : undefined;
  const showWindow = !!win && p.window![0] <= p.window![1] && p.window![1] >= 0 && p.window![0] < n;

  return (
    <svg className="viz" width={width} height={height}>
      <DepArrowDef id={arrowId} />
      <g transform={`translate(${leftPad * CW + 1}, ${ARC + 1})`}>
        {n === 0 && <text className="muted" x={CW / 2} y={CH / 2}>empty</text>}
        {p.items.map((x, i) => {
          const changed = changedIdx.includes(i);
          return (
            <g
              key={changed ? `${i}-${p.stepKey}` : `${i}`}
              className={cls('cell', changed && 'changed', read.has(i) && !changed && 'read', p.members?.has(i) && 'member', p.evicted?.has(i) && 'evicted')}
              transform={`translate(${i * CW}, 0)`}
            >
              <rect width={CW} height={CH} />
              <text x={CW / 2} y={CH / 2}>{fmtCell(x)}</text>
              <text className="idx" x={CW / 2} y={CH + 10}>{i}</text>
            </g>
          );
        })}
        {win && (
          <rect
            className={cls('window slide', !showWindow && 'hidden')}
            x={0}
            y={-1}
            height={CH + 2}
            rx={4}
            style={{ transform: `translateX(${win[0] * CW}px)`, width: `${(win[1] - win[0] + 1) * CW}px` }}
          />
        )}
        {sources.map((i) => {
          const sx = i * CW + CW / 2;
          const tx = target! * CW + CW / 2 + (i < target! ? -5 : 5);
          const lift = Math.min(16, 8 + Math.abs(target! - i) * 2);
          return <path key={`d${i}-${p.stepKey}`} className="dep" d={`M ${sx} 0 C ${sx} ${-lift} ${tx} ${-lift} ${tx} -1`} markerEnd={`url(#${CSS.escape(arrowId)})`} />;
        })}
        {lanes > 0 &&
          Array.from({ length: n - 1 }, (_, k) => k + 1).map((i) => {
            const low = i & -i;
            const hot = read.has(i) || changedIdx.includes(i) || placed.some((x) => x.index === i);
            return (
              <rect key={`f${i}`} className={cls('fenwick-bar', hot && 'hot')} x={(i - low + 1) * CW + 3} y={barsY + Math.log2(low) * LANE} width={low * CW - 6} height={LANE - 3} rx={2}>
                <title>{`[${i}] covers ${i - low + 1}..${i}`}</title>
              </rect>
            );
          })}
        {placed.map((ptr) => (
          <g key={ptr.name} className={cls('ptr slide', ptr.oob && 'oob', ptr.oob && p.crashed && 'error')} style={{ transform: `translate(${ptr.slot * CW + CW / 2}px, ${CH + IDX + ptr.level * PTR}px)` }}>
            <path d="M0,0 L-6,8 L6,8 Z" />
            <text y={19}>{ptr.oob ? `${ptr.name}=${ptr.index}` : ptr.name}</text>
          </g>
        ))}
      </g>
    </svg>
  );
}

/** Arrowhead for dependency arrows (one per SVG: ids must be unique in the page). */
function DepArrowDef({ id }: { id: string }) {
  return (
    <defs>
      <marker id={id} className="dep-head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 0 0 L 10 5 L 0 10 z" />
      </marker>
    </defs>
  );
}

// ---------------------------------------------------------------------------
// Structs of the pasted code, by value: simple ones inline, others field by field (each drawn like a variable)
// ---------------------------------------------------------------------------

function StructView(p: Parameters<typeof ValueView>[0] & { value: StructJson; prevValue?: StructJson }) {
  const fmtCell = useCellFormat();
  const fields = Object.entries(p.value.f);
  if (fields.every(([, x]) => isSimple(x))) {
    const changed = p.prev !== undefined && JSON.stringify(p.prevValue) !== JSON.stringify(p.value);
    return (
      <span key={changed ? `c${p.stepKey}` : 'same'} className={cls('scalar mono', changed && 'changed')}>
        {`{${fields.map(([k, x]) => `${k}: ${fmtCell(x)}`).join(', ')}}`}
      </span>
    );
  }
  return (
    <div className="struct">
      {fields.map(([k, x]) => (
        <div key={k} className="field">
          <span className="mono small muted">.{k}</span>
          <ValueView {...p} v={{ n: k, t: '', v: x }} prev={p.prevValue ? { n: k, t: '', v: p.prevValue.f[k] ?? null } : undefined} reads={undefined} />
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Arrays that are trees: a union-find forest (i → parent[i]) and a segment tree (node i → 2i, 2i+1)
// ---------------------------------------------------------------------------

/** Tidy layout of a tree given by a children function: leaves left to right, each parent centred over its children. */
export function tidy<K>(roots: K[], kids: (i: K) => K[]) {
  const pos = new Map<K, { x: number; depth: number }>();
  let next = 0;
  let depth = 0;
  const place = (i: K, d: number): number => {
    pos.set(i, { x: 0, depth: d }); // set first, so a cycle (a bug in the code) stops here
    depth = Math.max(depth, d);
    const xs = kids(i)
      .filter((k) => !pos.has(k))
      .map((k) => place(k, d + 1));
    const x = xs.length ? (xs[0] + xs[xs.length - 1]) / 2 : next++;
    pos.set(i, { x, depth: d });
    return x;
  };
  for (const r of roots) {
    if (pos.has(r)) continue;
    place(r, 0);
    next += 0.3; // gap between trees
  }
  return { pos, width: Math.max(next - 0.3, 1), depth };
}

const FR = 14; // forest node radius
const FDX = 38;
const FDY = 58;
const FOREST_MAX = 200;
const RANK_NAME = /^(rank|ranks|rnk|rk|size|sizes|sz|cnt|count|weight|height)$/i;

/**
 * Union-find as a forest: every index points up to parent[index]; roots (parent[i] == i) at the top.
 * Laid out per step, so `union` and path compression show as nodes sliding to their new parent.
 * The innermost call's index variables (find's `x`) mark nodes; outer calls of the same function (a recursive
 * find) mark the path being compressed. A rank/size array of the same length is shown under each node.
 */
function ForestView(p: { name: string; parent: number[]; prev?: number[]; ptrs: Ptr[]; frame: TraceFrame; stack?: TraceFrame[]; hints: VizHints; stepKey: number }) {
  const arrowId = useId();
  const n = p.parent.length;
  if (n === 0 || n > FOREST_MAX) return null;
  const isRoot = (i: number) => p.parent[i] < 0 || p.parent[i] >= n || p.parent[i] === i;
  const kids: number[][] = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++) if (!isRoot(i)) kids[p.parent[i]].push(i);
  const all = Array.from({ length: n }, (_, i) => i);
  const { pos, width, depth } = tidy([...all.filter(isRoot), ...all], (i) => kids[i]);

  const stack = p.stack ?? [p.frame];
  const inner = stack.at(-1)!;
  const plain = (p.hints.pointers[p.name] ?? []).filter((x) => /^\w+$/.test(x));
  const valuesIn = (f: TraceFrame) => plain.flatMap((name) => (intVar(f, name) !== undefined ? [{ name, index: intVar(f, name)! }] : []));
  const current = inner === p.frame ? p.ptrs : valuesIn(inner);
  const path = new Set(stack.filter((f) => f !== inner && f.fn === inner.fn).flatMap((f) => valuesIn(f).map((x) => x.index)));
  const labels = new Map<number, string[]>();
  for (const c of current) if (pos.has(c.index)) labels.set(c.index, [...(labels.get(c.index) ?? []), c.name]);
  const badge = [...stack]
    .reverse()
    .flatMap((f) => f.vars)
    .find((v) => v.n !== p.name && RANK_NAME.test(v.n) && isInts(v.v) && v.v.length === n);

  const at = (i: number) => ({ x: 16 + FR + pos.get(i)!.x * FDX, y: 8 + FR + pos.get(i)!.depth * FDY });
  const changed = (i: number) => p.prev !== undefined && p.prev[i] !== p.parent[i];
  return (
    <svg className="viz forest" width={32 + width * FDX + 40} height={16 + 2 * FR + depth * FDY + (badge ? 14 : 0)}>
      <defs>
        <marker id={arrowId} className="forest-head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" />
        </marker>
      </defs>
      {all
        .filter((i) => !isRoot(i) && pos.has(p.parent[i]))
        .map((i) => {
          const a = at(i);
          const b = at(p.parent[i]);
          const by = b.y + (badge && b.y < a.y ? 12 : 0); // arrive under the parent's badge
          const len = Math.max(1, Math.hypot(b.x - a.x, by - a.y));
          const [ux, uy] = [(b.x - a.x) / len, (by - a.y) / len];
          const d = `path("M ${a.x + ux * FR} ${a.y + uy * FR} L ${b.x - ux * (FR + 2)} ${by - uy * (FR + 2)}")`;
          return <path key={`e${i}`} className={cls('fedge', changed(i) && 'changed')} style={{ d } as React.CSSProperties} markerEnd={`url(#${CSS.escape(arrowId)})`} />;
        })}
      {all.map((i) => {
        const { x, y } = at(i);
        return (
          <g key={i} className="slide" style={{ transform: `translate(${x}px, ${y}px)` }}>
            <g key={changed(i) ? `c${p.stepKey}` : 'same'} className={cls('fnode', isRoot(i) && 'root', labels.has(i) && 'current', path.has(i) && 'on-path', changed(i) && 'changed')}>
              <title>{`${p.name}[${i}] = ${p.parent[i]}`}</title>
              <circle r={FR} />
              <text>{i}</text>
              {badge && (
                <text className="badge" y={FR + 9}>
                  {`${badge.n.slice(0, 2)}=${(badge.v as number[])[i]}`}
                </text>
              )}
              {labels.has(i) && (
                <text className="flabel" x={FR + 3} y={-FR + 3}>
                  {labels.get(i)!.join(', ')}
                </text>
              )}
            </g>
          </g>
        );
      })}
    </svg>
  );
}

/** For each segment-tree array of a case: the nodes the run ever used, and the [l, r] range seen with each node. */
export interface SegInfo {
  used: Set<number>;
  ranges: Map<number, [number, number]>;
}
export const SegInfoContext = createContext<Map<string, SegInfo>>(new Map());
const RANGE_PAIRS: [string, string][] = [
  ['l', 'r'],
  ['lo', 'hi'],
  ['start', 'end'],
  ['tl', 'tr'],
  ['s', 'e'],
  ['low', 'high'],
  ['left', 'right'],
];

/**
 * Used nodes: read (`acc`) or changed at some step. A 4n-sized tree has many slots no node maps to; only used ones are drawn.
 * Ranges: whenever a frame holds a node index (an index variable of the array) next to an `l, r`-like pair.
 */
export function segTreeInfo(steps: TraceStep[], hints: VizHints): Map<string, SegInfo> {
  const out = new Map<string, SegInfo>();
  const names = Object.entries(hints.kinds).flatMap(([n, k]) => (k === 'segtree' ? [n] : []));
  const baseline = new Map<string, Json[]>();
  for (const name of names) out.set(name, { used: new Set(), ranges: new Map() });
  if (names.length === 0) return out;
  for (const step of steps) {
    for (const [name, key] of step.acc ?? []) if (typeof key === 'number') out.get(name)?.used.add(key);
    for (const f of step.stack) {
      for (const name of names) {
        const v = f.vars.findLast((x) => x.n === name)?.v;
        if (!Array.isArray(v)) continue;
        const info = out.get(name)!;
        const base = baseline.get(name);
        if (!base || base.length !== v.length) baseline.set(name, v); // created or resized: a new baseline
        else v.forEach((x, i) => x !== base[i] && info.used.add(i));
        for (const ptr of hints.pointers[name] ?? []) {
          const node = intVar(f, ptr);
          if (node === undefined || info.ranges.has(node)) continue;
          for (const [a, b] of RANGE_PAIRS) {
            const l = intVar(f, a);
            const r = intVar(f, b);
            if (l !== undefined && r !== undefined && l <= r) {
              info.ranges.set(node, [l, r]);
              break;
            }
          }
        }
      }
    }
  }
  return out;
}

/** A segment tree array drawn as its tree: root 1 (children 2i, 2i+1) or root 0 (2i+1, 2i+2), whichever the run used. */
function SegTreeView(p: { name: string; items: number[]; prev?: number[]; reads: Json[]; ptrs: Ptr[]; stepKey: number }) {
  const info = useContext(SegInfoContext).get(p.name);
  const n = p.items.length;
  const used = info?.used.size ? info.used : new Set(p.items.flatMap((x, i) => (x !== 0 ? [i] : [])));
  if (used.size === 0) return null;
  const root = used.has(0) ? 0 : 1;
  const children = (i: number) => (root === 0 ? [2 * i + 1, 2 * i + 2] : [2 * i, 2 * i + 1]);
  const memo = new Map<number, boolean>();
  const shown = (i: number): boolean => {
    if (i >= n) return false;
    if (!memo.has(i)) memo.set(i, used.has(i) || children(i).some(shown));
    return memo.get(i)!;
  };
  if (!shown(root)) return null;
  const { pos, width, depth } = tidy([root], (i) => children(i).filter(shown));
  const w = Math.max(34, ...[...pos.keys()].map((i) => textWidth(String(p.items[i])) - 4));
  const DX = w + 10;
  const DY = 62; // node, its range label, then the edges
  const at = (i: number) => ({ x: 4 + pos.get(i)!.x * DX, y: 4 + pos.get(i)!.depth * DY });
  const read = new Set(p.reads.filter((r): r is number => typeof r === 'number'));
  const labels = new Map<number, string[]>();
  for (const ptr of p.ptrs) if (pos.has(ptr.index)) labels.set(ptr.index, [...(labels.get(ptr.index) ?? []), ptr.name]);
  return (
    <svg className="viz segtree" width={8 + width * DX + 40} height={8 + depth * DY + 40}>
      {[...pos.keys()].flatMap((i) =>
        children(i)
          .filter((k) => pos.has(k))
          .map((k) => <line key={`e${k}`} className="sedge" x1={at(i).x + w / 2} y1={at(i).y + 40} x2={at(k).x + w / 2} y2={at(k).y} />),
      )}
      {[...pos.keys()].map((i) => {
        const changed = p.prev !== undefined && p.prev[i] !== p.items[i];
        const range = info?.ranges.get(i);
        const { x, y } = at(i);
        return (
          <g key={changed ? `${i}-${p.stepKey}` : `${i}`} className={cls('cell snode', changed && 'changed', read.has(i) && !changed && 'read', labels.has(i) && 'current')} transform={`translate(${x}, ${y})`}>
            <title>{`${p.name}[${i}]${range ? ` covers ${range[0]}..${range[1]}` : ''}`}</title>
            <rect width={w} height={24} rx={5} />
            <text x={w / 2} y={12}>{p.items[i]}</text>
            <text className="idx" x={w / 2} y={33}>{range ? (range[0] === range[1] ? `[${range[0]}]` : `[${range[0]}..${range[1]}]`) : `#${i}`}</text>
            {labels.has(i) && (
              <text className="slabel" x={w + 3} y={4}>
                {labels.get(i)!.join(', ')}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Maps and sets: entries keyed by their key, diffed against the previous step
// ---------------------------------------------------------------------------

type Status = 'same' | 'added' | 'updated' | 'removed' | 'missing';
interface Entry {
  id: string;
  key: Json;
  value?: Json;
  status: Status;
}

function compareKeys(a: Json, b: Json): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : a > b ? 1 : 0;
  return JSON.stringify(a) < JSON.stringify(b) ? -1 : 1;
}

/** Stable ids (key, plus an occurrence number for multimap/multiset duplicates). */
function withIds(list: { key: Json; value?: Json }[]) {
  const seen = new Map<string, number>();
  return list.map((e) => {
    const base = JSON.stringify(e.key);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return { ...e, id: n ? `${base}#${n}` : base };
  });
}

/**
 * Current entries marked added/updated/same, plus entries erased since the previous step
 * (shown once, crossed out). Unordered containers are sorted by key so rows don't jump
 * around when the hash table rehashes.
 */
function diffEntries(cur: { key: Json; value?: Json }[], prev: { key: Json; value?: Json }[] | undefined, sortByKey: boolean): Entry[] {
  const now = withIds(cur);
  const before = prev ? withIds(prev) : [];
  const beforeById = new Map(before.map((e) => [e.id, e]));
  const out: Entry[] = now.map((e) => {
    const old = beforeById.get(e.id);
    const status: Status = !prev ? 'same' : !old ? 'added' : JSON.stringify(old.value) !== JSON.stringify(e.value) ? 'updated' : 'same';
    return { ...e, status };
  });
  if (sortByKey) out.sort((a, b) => compareKeys(a.key, b.key));
  const nowIds = new Set(now.map((e) => e.id));
  before.forEach((e, i) => {
    if (nowIds.has(e.id)) return;
    const removed: Entry = { ...e, status: 'removed' };
    if (sortByKey) out.push(removed);
    else out.splice(Math.min(i, out.length), 0, removed);
  });
  if (sortByKey) out.sort((a, b) => compareKeys(a.key, b.key));
  return out;
}

/** Keys looked up since the previous step: present ones are marked read, absent ones become "not found" rows. */
function withLookups(entries: Entry[], reads: Json[], ordered: boolean): { entries: Entry[]; read: Set<string> } {
  const read = new Set(reads.map((r) => JSON.stringify(r)));
  const present = new Set(entries.filter((e) => e.status !== 'removed').map((e) => JSON.stringify(e.key)));
  const out = [...entries];
  for (const key of new Set(reads.map((r) => JSON.stringify(r)))) {
    if (present.has(key)) continue;
    const k = JSON.parse(key) as Json;
    const missing: Entry = { id: `missing:${key}`, key: k, status: 'missing' };
    const at = out.findIndex((e) => compareKeys(e.key, k) > 0);
    if (ordered || at >= 0) out.splice(at < 0 ? out.length : at, 0, missing);
    else out.push(missing);
  }
  return { entries: out, read };
}

const mapEntries = (m: MapJson) => m.$map.filter((e): e is [Json, Json] => Array.isArray(e) && e.length === 2).map(([key, value]) => ({ key, value }));
const setEntries = (s: SetJson) => s.$set.filter((x) => x !== '…').map((key) => ({ key }));

const RH = 30; // row height

function MapView(p: { value: MapJson; prev?: MapJson; reads: Json[]; stepKey: number }) {
  const fmtCell = useCellFormat();
  const { entries, read } = withLookups(diffEntries(mapEntries(p.value), p.prev && mapEntries(p.prev), !!p.value.unordered), p.reads, true);
  if (entries.length === 0) return <span className="scalar mono muted">{'{ }'} empty</span>;
  const keyW = Math.max(44, ...entries.map((e) => textWidth(shorten(fmtCell(e.key), 24))));
  const valW = Math.max(44, ...entries.map((e) => textWidth(e.status === 'missing' ? 'not found' : shorten(fmtCell(e.value ?? null)))));
  return (
    <svg className="viz map" width={keyW + valW + 2} height={entries.length * RH + 2}>
      {entries.map((e, i) => (
        <g key={e.id} className="slide" style={{ transform: `translate(1px, ${i * RH + 1}px)` }}>
          <g key={e.status === 'same' ? 'same' : `${e.status}-${p.stepKey}`} className={cls('row', e.status, read.has(JSON.stringify(e.key)) && 'read')}>
            <title>{e.status === 'missing' ? `${fmt(e.key)}: looked up, not found` : `${fmt(e.key)} → ${fmt(e.value ?? null)}`}</title>
            <g className="key">
              <rect width={keyW} height={RH} />
              <text x={keyW / 2} y={RH / 2}>{shorten(fmtCell(e.key), 24)}</text>
            </g>
            <g className="val" transform={`translate(${keyW}, 0)`}>
              <rect width={valW} height={RH} />
              <text x={valW / 2} y={RH / 2}>{e.status === 'missing' ? 'not found' : shorten(fmtCell(e.value ?? null))}</text>
            </g>
          </g>
        </g>
      ))}
    </svg>
  );
}

function SetView(p: { value: SetJson; prev?: SetJson; reads: Json[]; stepKey: number }) {
  const fmtCell = useCellFormat();
  const { entries, read } = withLookups(diffEntries(setEntries(p.value), p.prev && setEntries(p.prev), !!p.value.unordered), p.reads, true);
  if (entries.length === 0) return <span className="scalar mono muted">{'{ }'} empty</span>;
  let x = 1;
  const placed = entries.map((e) => {
    const w = Math.max(CW, textWidth(shorten(fmtCell(e.key), 24)));
    const at = x;
    x += w;
    return { ...e, x: at, w };
  });
  return (
    <svg className="viz set" width={x + 1} height={CH + 2}>
      {placed.map((e) => (
        <g key={e.id} className="slide" style={{ transform: `translate(${e.x}px, 1px)` }}>
          <g key={e.status === 'same' ? 'same' : `${e.status}-${p.stepKey}`} className={cls('row', e.status, read.has(JSON.stringify(e.key)) && 'read')}>
            <title>{e.status === 'missing' ? `${fmt(e.key)}: looked up, not found` : fmt(e.key)}</title>
            <rect width={e.w} height={CH} />
            <text x={e.w / 2} y={CH / 2}>{shorten(fmtCell(e.key), 24)}</text>
          </g>
        </g>
      ))}
    </svg>
  );
}

// ---------------------------------------------------------------------------
// 2D grids: a matrix with (row, col) cursors
// ---------------------------------------------------------------------------

interface GridCursor {
  name: string; // "r,c"
  row: number;
  col: number;
}

/** Grid BFS (Rotting Oranges, islands): cells currently in a queue / stack of (row, col) pairs in this frame. */
function gridFrontier(frame: TraceFrame, rows: number, cols: number): Set<string> {
  const out = new Set<string>();
  for (const v of frame.vars) {
    const x = v.v;
    if (typeof x !== 'object' || x === null || Array.isArray(x)) continue;
    const items = (['$queue', '$stack', '$deque'] as const).map((t) => x[t]).find(Array.isArray) as Json[] | undefined;
    for (const item of items ?? []) {
      if (Array.isArray(item) && item.length === 2 && typeof item[0] === 'number' && typeof item[1] === 'number' && item[0] >= 0 && item[0] < rows && item[1] >= 0 && item[1] < cols) {
        out.add(`${item[0]},${item[1]}`);
      }
    }
  }
  return out;
}

/** `grid[r][c]` index pairs (see inferHints) whose variables are integers in this frame. */
function cursorPositions(grid: string, frame: TraceFrame, hints: VizHints): GridCursor[] {
  const out: GridCursor[] = [];
  for (const [r, c] of hints.cursors[grid] ?? []) {
    const row = intVar(frame, r);
    const col = intVar(frame, c);
    if (row !== undefined && col !== undefined) out.push({ name: `${r},${c}`, row, col });
  }
  return out;
}

const GH = 28; // grid row height
const GLEFT = 24; // row-index labels
const GTOP = 16; // column-index labels

function GridView(p: { rows: Cell[][]; prev?: Cell[][]; cursors: GridCursor[]; frontier?: Set<string>; reads?: Json[]; stepKey: number; crashed: boolean }) {
  const fmtCell = useCellFormat();
  const arrowId = useId();
  const changed: [number, number][] = [];
  p.rows.forEach((row, r) => row.forEach((x, c) => p.prev !== undefined && !sameCell(p.prev[r]?.[c], x) && changed.push([r, c])));
  const readCells = (p.reads ?? []).filter((x): x is [number, number] => Array.isArray(x) && x.length === 2 && typeof x[0] === 'number' && typeof x[1] === 'number');
  const read = new Set(readCells.map(([r, c]) => `${r},${c}`));
  // dependency arrows: when one cell was written, arrows from the cells read to compute it (DP tables)
  const target = changed.length === 1 ? changed[0] : undefined;
  const sources = target ? [...read].map((k) => k.split(',').map(Number)).filter(([r, c]) => r >= 0 && c >= 0 && (r !== target[0] || c !== target[1])) : [];
  const nRows = p.rows.length;
  const nCols = Math.max(1, ...p.rows.map((r) => r.length));
  const cw = clamp(Math.max(...p.rows.flat().map((x) => textWidth(fmtCell(x)))), 30, 64);
  const placed = p.cursors.map((c, k) => ({
    ...c,
    k,
    r: clamp(c.row, -1, nRows),
    c: clamp(c.col, -1, nCols),
    oob: c.row < 0 || c.row >= nRows || c.col < 0 || c.col >= (p.rows[c.row]?.length ?? 0),
  }));
  const padTop = placed.some((c) => c.r < 0) ? 1 : 0;
  const padLeft = placed.some((c) => c.c < 0) ? 1 : 0;
  const padBottom = placed.some((c) => c.r >= nRows) ? 1 : 0;
  const padRight = placed.some((c) => c.c >= nCols) ? 1 : 0;
  const width = GLEFT + (nCols + padLeft + padRight) * cw + 2;
  const height = GTOP + (nRows + padTop + padBottom) * GH + 2;

  return (
    <svg className="viz grid" width={width} height={height}>
      <DepArrowDef id={arrowId} />
      <g transform={`translate(${GLEFT + padLeft * cw + 1}, ${GTOP + padTop * GH + 1})`}>
        {Array.from({ length: nCols }, (_, c) => (
          <text key={`h${c}`} className="idx" x={c * cw + cw / 2} y={-8 - padTop * GH}>{c}</text>
        ))}
        {p.rows.map((row, r) => (
          <g key={`r${r}`}>
            <text className="idx" x={-12 - padLeft * cw} y={r * GH + GH / 2}>{r}</text>
            {row.map((x, c) => {
              const isChanged = p.prev !== undefined && !sameCell(p.prev[r]?.[c], x);
              return (
                <g
                  key={isChanged ? `${c}-${p.stepKey}` : `${c}`}
                  className={cls('cell', isChanged && 'changed', !isChanged && read.has(`${r},${c}`) && 'read', p.frontier?.has(`${r},${c}`) && 'frontier', x === true && 'truthy')}
                  transform={`translate(${c * cw}, ${r * GH})`}
                >
                  <rect width={cw} height={GH} />
                  <text x={cw / 2} y={GH / 2}>{fmtCell(x)}</text>
                </g>
              );
            })}
          </g>
        ))}
        {target &&
          sources.map(([r, c]) => {
            const [tr, tc] = target;
            const sx = c * cw + cw / 2;
            const sy = r * GH + GH / 2;
            const ex = tc * cw + cw / 2;
            const ey = tr * GH + GH / 2;
            const len = Math.hypot(ex - sx, ey - sy) || 1;
            const stop = Math.min(cw, GH) / 2 - 2; // end at the target cell's edge
            return (
              <line
                key={`d${r},${c}-${p.stepKey}`}
                className="dep"
                x1={sx}
                y1={sy}
                x2={ex - ((ex - sx) / len) * stop}
                y2={ey - ((ey - sy) / len) * stop}
                markerEnd={`url(#${CSS.escape(arrowId)})`}
              />
            );
          })}
        {placed.map((cur) => (
          <g key={cur.name} className={cls('cursor slide', cur.oob && 'oob', cur.oob && p.crashed && 'error')} style={{ transform: `translate(${cur.c * cw}px, ${cur.r * GH}px)` }}>
            <rect width={cw} height={GH} rx={3} />
            <text className="cursor-label" x={3} y={7 + cur.k * 9}>{cur.oob ? `${cur.name}=${cur.row},${cur.col}` : cur.name}</text>
          </g>
        ))}
      </g>
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Stacks (vertical, top at the top) and queues/deques (horizontal, front at the left)
// ---------------------------------------------------------------------------

/**
 * How the previous contents map onto the current ones: prev[a .. a+L) == cur[f .. f+L).
 * Everything else in prev was removed and everything else in cur was added.
 * A stack only changes at the top; a queue adds at the back and removes at the front.
 */
function align(kind: SeqKind, prev: Json[] | undefined, cur: Json[]): { a: number; f: number; L: number } {
  if (!prev) return { a: 0, f: 0, L: cur.length };
  const P = prev.map((x) => JSON.stringify(x));
  const C = cur.map((x) => JSON.stringify(x));
  const run = (a: number, f: number) => {
    let L = 0;
    while (a + L < P.length && f + L < C.length && P[a + L] === C[f + L]) L++;
    return L;
  };
  let best = { a: 0, f: 0, L: run(0, 0) };
  if (kind === 'stack' || kind === 'path' || P.length * C.length > 4000) return best;
  for (let a = 0; a <= P.length; a++) {
    for (let f = 0; f <= (kind === 'queue' ? 0 : C.length); f++) {
      const L = run(a, f);
      const better = L > best.L || (L === best.L && (kind === 'queue' ? a > best.a : a + f < best.a + best.f));
      if (better) best = { a, f, L };
    }
  }
  return best;
}

const SH = 36; // stack/lane cell height (room for a sub-label)

function SeqCell(p: { x: Json; w: number; sub?: string }) {
  const fmtCell = useCellFormat();
  return (
    <>
      <title>{p.sub ?? fmt(p.x)}</title>
      <rect width={p.w} height={SH} />
      <text x={p.w / 2} y={p.sub ? SH / 2 - 6 : SH / 2}>{shorten(fmtCell(p.x), 24)}</text>
      {p.sub && (
        <text className="sub" x={p.w / 2} y={SH / 2 + 9}>
          {shorten(p.sub.split(' = ')[1] ?? p.sub, 12)}
        </text>
      )}
    </>
  );
}

interface SeqProps {
  items: Json[];
  prev?: Json[];
  sub?: (x: Json) => string | undefined;
  stepKey: number;
}

const seqWidth = (xs: Json[], sub: ((x: Json) => string | undefined) | undefined, fmtCell: (x: Json) => string) =>
  Math.max(CW, ...xs.map((x) => textWidth(shorten(fmtCell(x), 24))), ...xs.map((x) => textWidth(shorten(sub?.(x)?.split(' = ')[1] ?? '', 12)) - 6));

function StackView(p: SeqProps) {
  const fmtCell = useCellFormat();
  const { L } = align('stack', p.prev, p.items);
  const popped = p.prev ? p.prev.slice(L) : [];
  if (p.items.length === 0 && popped.length === 0) return <span className="scalar mono muted">empty stack</span>;
  const total = p.items.length + popped.length;
  const y = (pos: number) => (total - 1 - pos) * SH;
  const w = seqWidth([...p.items, ...popped], p.sub, fmtCell);
  const GUTTER = 34; // "top →"
  return (
    <svg className="viz stack" width={GUTTER + w + 2} height={total * SH + 2}>
      <g transform={`translate(${GUTTER}, 1)`}>
        {popped.map((x, k) => (
          <g key={`g${L + k}-${p.stepKey}`} style={{ transform: `translate(0px, ${y(p.items.length + k)}px)` }}>
            <g className="row removed popped">
              <SeqCell x={x} w={w} sub={p.sub?.(x)} />
            </g>
          </g>
        ))}
        {p.items.map((x, j) => {
          const added = !!p.prev && j >= L;
          return (
            <g key={`e${j}`} className="slide" style={{ transform: `translate(0px, ${y(j)}px)` }}>
              <g key={added ? `a${p.stepKey}` : 'same'} className={cls('row', added && 'added pushed')}>
                <SeqCell x={x} w={w} sub={p.sub?.(x)} />
              </g>
            </g>
          );
        })}
        {p.items.length > 0 && (
          <text key="top" className="slide end-label" style={{ transform: `translate(-6px, ${y(p.items.length - 1) + SH / 2}px)` }}>
            top
          </text>
        )}
      </g>
    </svg>
  );
}

function LaneView(p: SeqProps & { kind: SeqKind }) {
  const fmtCell = useCellFormat();
  const { a, f, L } = align(p.kind, p.prev, p.items);
  const removed = (p.prev ?? []).map((x, i) => ({ x, i })).filter(({ i }) => i < a || i >= a + L);
  if (p.items.length === 0 && removed.length === 0) return <span className="scalar mono muted">{p.kind === 'path' ? '[ ] empty path' : `empty ${p.kind}`}</span>;
  const pos = (prevIndex: number) => prevIndex - a + f; // where a removed element was, in current positions
  const minPos = Math.min(0, ...removed.map((r) => pos(r.i)));
  const maxPos = Math.max(p.items.length - 1, ...removed.map((r) => pos(r.i)));
  const w = seqWidth([...p.items, ...removed.map((r) => r.x)], p.sub, fmtCell);
  const shift = (a - f) * w; // kept elements slide this far left (dequeue) or right (push_front)
  return (
    <svg className="viz lane" width={(maxPos - minPos + 1) * w + 2} height={SH + 18}>
      <g transform={`translate(${-minPos * w + 1}, 1)`}>
        <g key={shift ? `s${p.stepKey}` : 'still'} className={shift ? 'shifting' : undefined} style={{ ['--shift' as string]: `${shift}px` }}>
          {removed.map((r) => (
            <g key={`g${r.i}-${p.stepKey}`} transform={`translate(${pos(r.i) * w}, 0)`}>
              <g className="row removed">
                <SeqCell x={r.x} w={w} sub={p.sub?.(r.x)} />
              </g>
            </g>
          ))}
          {p.items.map((x, j) => {
            const added = !!p.prev && (j < f || j >= f + L);
            return (
              <g key={added ? `${j}-${p.stepKey}` : `${j}`} transform={`translate(${j * w}, 0)`}>
                <g className={cls('row', added && 'added')}>
                  <SeqCell x={x} w={w} sub={p.sub?.(x)} />
                </g>
              </g>
            );
          })}
        </g>
        {p.items.length > 0 && p.kind !== 'path' && (
          <>
            <text className="idx" x={w / 2} y={SH + 10}>front</text>
            {p.items.length > 1 && <text className="idx" x={(p.items.length - 1) * w + w / 2} y={SH + 10}>back</text>}
          </>
        )}
      </g>
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Linked lists: nodes keep one position for the whole run, so relinking shows as arrows moving
// ---------------------------------------------------------------------------

interface Slot {
  row: number;
  col: number;
}

export interface ListLayout {
  slots: Map<string, Slot>; // node address → position
  rows: number;
  labelRows: number[]; // per row: how many pointer labels can stack above one node
}

export const isTreeNode = (n: HeapNode) => 'left' in n || 'right' in n;
export const isListNode = (n: HeapNode) => 'next' in n && !isStructNode(n);
export const isGraphNode = (n: HeapNode) => 'neighbors' in n;

/** Which view a pointer variable belongs to: list, tree, graph, or struct nodes (null pointers: by their type). */
type PtrKind = 'list' | 'tree' | 'graph' | 'struct';

function ptrKind(v: TraceVar, heap: Record<string, HeapNode> | undefined): PtrKind {
  const node = heap?.[ptrAddr(v.v) ?? ''];
  if (node) return isStructNode(node) ? 'struct' : isGraphNode(node) ? 'graph' : isTreeNode(node) ? 'tree' : 'list';
  if (/tree/i.test(v.t)) return 'tree';
  if (/list/i.test(v.t)) return 'list';
  const nodes = Object.values(heap ?? {});
  const base = v.t.replace(/·.*$/, '').replace(/\bconst\b|[*&\s]/g, '');
  if (nodes.some((n) => n.$struct === base)) return 'struct';
  if (base === 'Node') return nodes.some(isListNode) && !nodes.some(isGraphNode) ? 'list' : 'graph'; // Clone Graph's Node, or a Random-Pointer / Multilevel list's
  if (nodes.some(isTreeNode) && !nodes.some(isListNode)) return 'tree';
  return nodes.some(isListNode) ? 'list' : 'struct';
}

/** Node pointers of a frame (variables holding a node pointer, or null if declared as a pointer), optionally of one kind. */
export const pointerVars = (frame: TraceFrame | undefined, kind?: PtrKind, heap?: Record<string, HeapNode>) =>
  (frame?.vars ?? []).filter(
    (v, i, all) =>
      (isPtr(v.v) || (v.v === null && v.t.includes('*'))) && all.findLastIndex((x) => x.n === v.n) === i && (!kind || ptrKind(v, heap) === kind),
  );

/**
 * Places every node that appears anywhere in a test case: following `next` from each variable (in order),
 * a node goes right after its predecessor when that spot is free, otherwise it starts a new row.
 * Done once per case, so nodes don't move while the arrows between them change.
 */
const listNodes = (heap?: Record<string, HeapNode>) => {
  const out = Object.fromEntries(Object.entries(heap ?? {}).filter(([, n]) => isListNode(n)));
  return Object.keys(out).length ? out : undefined;
};

export function layoutLists(steps: TraceStep[]): ListLayout {
  const slots = new Map<string, Slot>();
  const used = new Set<string>();
  const labelRows: number[] = [1];
  let rows = 0;
  // The first step, then the last (nodes created during the run, like copies, get placed as the finished lists), then the rest.
  const order = steps.length > 1 ? [steps[0], steps[steps.length - 1], ...steps.slice(1, -1)] : steps;
  for (const step of order) {
    const heap = listNodes(step.heap);
    if (!heap) continue;
    const fromVars = step.stack.flatMap((f) => f.vars.map((v) => ptrAddr(v.v)).filter((a): a is string => !!a && !!heap[a]));
    const targets = new Set(Object.values(heap).map((n) => ptrAddr(n.next)));
    const childOf = new Map(Object.entries(heap).flatMap(([a, n]) => (ptrAddr(n.child) ? [[ptrAddr(n.child)!, a] as const] : []))); // multilevel lists
    const roots = [...fromVars, ...Object.keys(heap).filter((a) => !targets.has(a)), ...Object.keys(heap)];
    for (const root of roots) {
      let prev: Slot | undefined;
      const seen = new Set<string>();
      for (let a: string | undefined = root; a && heap[a] && !seen.has(a); a = ptrAddr(heap[a].next)) {
        seen.add(a);
        let slot = slots.get(a);
        if (!slot) {
          const above = prev ? undefined : slots.get(childOf.get(a) ?? ''); // a child list starts under its parent node
          slot = prev && !used.has(`${prev.row},${prev.col + 1}`) ? { row: prev.row, col: prev.col + 1 } : { row: rows, col: prev ? prev.col + 1 : (above?.col ?? 0) };
          if (slot.row === rows) rows++;
          slots.set(a, slot);
          used.add(`${slot.row},${slot.col}`);
        }
        prev = slot;
      }
    }
    // Room for the labels of the innermost frame's pointers (null ones sit in row 0's ∅ slot).
    const count = new Map<string, number>();
    for (const v of pointerVars(step.stack.at(-1), 'list', step.heap)) {
      const slot = slots.get(ptrAddr(v.v) ?? '');
      const key = slot ? `${slot.row},${slot.col}` : 'null';
      count.set(key, (count.get(key) ?? 0) + 1);
      const row = slot?.row ?? 0;
      labelRows[row] = Math.max(labelRows[row] ?? 1, count.get(key)!);
    }
  }
  for (let r = 0; r < rows; r++) labelRows[r] ??= 1;
  return { slots, rows: Math.max(rows, 1), labelRows };
}

const NW = 44; // node box
const NH = 34;
const COL = NW + 38; // node + arrow space
const LBL = 16; // one pointer label
const BELOW = 30; // room for arrows that curve under a row

export function ListView(p: { layout: ListLayout; step: TraceStep; prev?: TraceStep; frame?: TraceFrame; hidden: string[]; stepKey: number }) {
  const heap = listNodes(p.step.heap) ?? {};
  const { slots, rows, labelRows } = p.layout;
  const nodes = Object.values(heap);
  const ARCS = nodes.some((n) => 'random' in n) ? 34 : 0; // room above each row for `random` arcs
  // y of each row's node boxes
  const rowY: number[] = [];
  let y = 0;
  for (let r = 0; r < rows; r++) {
    rowY[r] = y + labelRows[r] * LBL + 6 + ARCS;
    y = rowY[r] + NH + BELOW;
  }
  const maxCol = Math.max(0, ...[...slots.values()].map((s) => s.col));
  const x0 = COL; // column -1 is the ∅ (nullptr) slot
  const at = (s: Slot) => ({ x: x0 + s.col * COL, y: rowY[s.row] });
  const width = x0 + (maxCol + 1) * COL + 4;
  const height = y - BELOW + 34;

  const arrow = (from: Slot, to: Slot | undefined, dy = 0) => {
    const a = at(from);
    const sx = a.x + NW;
    const sy = a.y + NH / 2 + dy;
    if (!to) return `path("M ${sx} ${sy} C ${sx + 6} ${sy} ${sx + 10} ${sy} ${sx + 16} ${sy}")`; // stub to ∅
    const b = at(to);
    if (to.row === from.row && to.col === from.col + 1) {
      return `path("M ${sx} ${sy} C ${sx + 10} ${sy} ${b.x - 10} ${sy} ${b.x - 2} ${sy}")`;
    }
    if (to.row === from.row) {
      // backwards (or skipping ahead): curve under the row, bottom to bottom
      const fx = a.x + NW / 2;
      const tx = b.x + NW / 2 + (to.col < from.col ? 6 : -6);
      const by = a.y + NH;
      const dip = by + 14 + Math.min(Math.abs(to.col - from.col), 4) * 3;
      return `path("M ${fx} ${by} C ${fx} ${dip} ${tx} ${dip} ${tx} ${by + 2}")`;
    }
    const ty = b.y + NH / 2 + dy;
    return `path("M ${sx} ${sy} C ${sx + 40} ${sy} ${b.x - 40} ${ty} ${b.x - 2} ${ty}")`;
  };
  // doubly linked: `prev` runs right to left, below `next`
  const back = (from: Slot, to: Slot) => {
    const a = at(from);
    const b = at(to);
    const sy = a.y + NH / 2 + 7;
    const ty = b.y + NH / 2 + 7;
    if (to.row === from.row && to.col === from.col - 1) return `path("M ${a.x} ${sy} C ${a.x - 10} ${sy} ${b.x + NW + 10} ${ty} ${b.x + NW + 2} ${ty}")`;
    return `path("M ${a.x} ${sy} C ${a.x - 40} ${sy} ${b.x + NW + 40} ${ty} ${b.x + NW + 2} ${ty}")`;
  };
  // `random`: a dashed arc over the row, top to top
  const arc = (from: Slot, to: Slot) => {
    const a = at(from);
    const b = at(to);
    const ax = a.x + NW / 2 - 6;
    if (from.row === to.row && from.col === to.col) return `path("M ${ax} ${a.y} C ${ax - 14} ${a.y - 22} ${ax + 26} ${a.y - 22} ${ax + 12} ${a.y - 2}")`;
    const bx = b.x + NW / 2 + 6;
    const h = 8 + Math.min(Math.abs(to.col - from.col), 4) * 6;
    return `path("M ${ax} ${a.y} C ${ax} ${Math.min(a.y, b.y) - h} ${bx} ${Math.min(a.y, b.y) - h} ${bx} ${b.y - 2}")`;
  };
  // `child`: down to the head of the child list
  const down = (from: Slot, to: Slot) => {
    const a = at(from);
    const b = at(to);
    const ax = a.x + NW / 2;
    const bx = b.x + NW / 2;
    const mid = (a.y + NH + b.y) / 2;
    return `path("M ${ax} ${a.y + NH} C ${ax} ${mid} ${bx} ${mid} ${bx} ${b.y - 2}")`;
  };

  // pointer labels: innermost frame's node pointers, stacked above their node (or the ∅ slot)
  const labels = new Map<string, { name: string; level: number }[]>();
  for (const v of pointerVars(p.frame, 'list', p.step.heap)) {
    if (p.hidden.includes(v.n)) continue;
    const addr = ptrAddr(v.v);
    const key = addr && slots.has(addr) && heap[addr] ? addr : 'null';
    const list = labels.get(key) ?? [];
    list.push({ name: v.n, level: list.length });
    labels.set(key, list);
  }

  return (
    <svg className="viz list" width={width} height={height}>
      <defs>
        <marker id="arrowhead" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" />
        </marker>
        <marker id="arrowhead-extra" className="extra-head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" />
        </marker>
      </defs>
      <g className="null-slot" transform={`translate(4, ${rowY[0]})`}>
        <rect width={NW - 8} height={NH} rx={4} />
        <text x={(NW - 8) / 2} y={NH / 2}>∅</text>
      </g>
      {Object.entries(heap).map(([addr, node]) => {
        const from = slots.get(addr);
        if (!from) return null;
        const to = slots.get(ptrAddr(node.next) ?? '');
        const isNull = node.next === null || node.next === undefined;
        const dy = 'prev' in node ? -7 : 0;
        const prevTo = slots.get(ptrAddr(node.prev) ?? '');
        const randomTo = slots.get(ptrAddr(node.random) ?? '');
        const childTo = slots.get(ptrAddr(node.child) ?? '');
        return (
          <g key={`e${addr}`}>
            <path className="link" style={{ d: arrow(from, isNull ? undefined : to, dy) } as React.CSSProperties} markerEnd={isNull ? undefined : 'url(#arrowhead)'} />
            {isNull && (
              <text className="null-end" x={at(from).x + NW + 24} y={at(from).y + NH / 2 + dy}>
                ∅
              </text>
            )}
            {prevTo && <path className="link prev-link" style={{ d: back(from, prevTo) } as React.CSSProperties} markerEnd="url(#arrowhead)" />}
            {randomTo && <path className="link random-link" style={{ d: arc(from, randomTo) } as React.CSSProperties} markerEnd="url(#arrowhead-extra)" />}
            {childTo && <path className="link child-link" style={{ d: down(from, childTo) } as React.CSSProperties} markerEnd="url(#arrowhead-extra)" />}
          </g>
        );
      })}
      {Object.entries(heap).map(([addr, node]) => {
        const slot = slots.get(addr);
        if (!slot) return null;
        const before = p.prev?.heap?.[addr];
        const status = p.prev === undefined ? 'same' : !before ? 'added' : JSON.stringify(before.val) !== JSON.stringify(node.val) ? 'updated' : 'same';
        const { x, y: ny } = at(slot);
        return (
          <g key={addr} className="slide" style={{ transform: `translate(${x}px, ${ny}px)` }}>
            <g key={status === 'same' ? 'same' : `${status}-${p.stepKey}`} className={cls('row node', status)}>
              <title>{addr}</title>
              <rect width={NW} height={NH} rx={6} />
              <text x={NW / 2} y={NH / 2}>{shorten(nodeText(node), 5)}</text>
            </g>
          </g>
        );
      })}
      {[...labels.entries()].flatMap(([key, list]) =>
        list.map(({ name, level }) => {
          const slot = key === 'null' ? undefined : slots.get(key);
          const cx = slot ? at(slot).x + NW / 2 : 4 + (NW - 8) / 2;
          const top = slot ? at(slot).y : rowY[0];
          return (
            <g key={`p-${name}`} className={cls('slide ptr-label', key === 'null' && 'is-null')} style={{ transform: `translate(${cx}px, ${top - 4 - level * LBL}px)` }}>
              <text y={-4}>{name} ▾</text>
            </g>
          );
        }),
      )}
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Binary trees: a tidy layout per step (in-order x, depth y), so swapped subtrees slide to their new side
// ---------------------------------------------------------------------------

/** For each tree node, the first step at which the innermost frame pointed at it ("visited"). */
export function firstVisits(steps: TraceStep[]): Map<string, number> {
  const seen = new Map<string, number>();
  steps.forEach((step, i) => {
    for (const v of pointerVars(step.stack.at(-1), 'tree', step.heap)) {
      const a = ptrAddr(v.v);
      if (a && !seen.has(a)) seen.set(a, i);
    }
  });
  return seen;
}

export const hasTreeNodes = (heap?: Record<string, HeapNode>) => Object.values(heap ?? {}).some(isTreeNode);
export const hasListNodes = (heap?: Record<string, HeapNode>) => Object.values(heap ?? {}).some(isListNode);

const TR = 16; // node radius
const TDX = 42; // horizontal spacing (one in-order position)
const TDY = 62; // vertical spacing (one level)

function layoutTree(heap: Record<string, HeapNode>, rootHints: string[]) {
  const tree = new Map(Object.entries(heap).filter(([, n]) => isTreeNode(n)));
  const children = new Set<string>();
  for (const n of tree.values()) [ptrAddr(n.left), ptrAddr(n.right)].forEach((c) => c && children.add(c));
  const roots = [...new Set([...rootHints, ...tree.keys()])].filter((a) => tree.has(a) && !children.has(a));
  const pos = new Map<string, { x: number; depth: number }>();
  let x = 0;
  let depth = 0;
  const visit = (a: string | undefined, d: number) => {
    if (!a || !tree.has(a) || pos.has(a)) return;
    pos.set(a, { x: -1, depth: d }); // mark first (guards against cycles)
    visit(ptrAddr(tree.get(a)!.left), d + 1);
    pos.set(a, { x: x++, depth: d });
    depth = Math.max(depth, d);
    visit(ptrAddr(tree.get(a)!.right), d + 1);
  };
  for (const r of roots) {
    visit(r, 0);
    x += 0.5; // gap between separate trees
  }
  return { pos, width: x, depth };
}

export function TreeView(p: {
  step: TraceStep;
  prev?: TraceStep;
  hidden: string[];
  stepKey: number;
  visits: Map<string, number>;
}) {
  const heap = p.step.heap ?? {};
  const frames = p.step.stack;
  const active = frames.at(-1);
  const hints = frames.flatMap((f) => f.vars.map((v) => ptrAddr(v.v)).filter((a): a is string => !!a));
  const { pos, width, depth } = layoutTree(heap, hints);
  const NULLW = 46; // ∅ slot on the left
  const at = (a: string) => ({ x: NULLW + 22 + pos.get(a)!.x * TDX, y: 30 + pos.get(a)!.depth * TDY });

  const current = new Set(pointerVars(active, 'tree', heap).map((v) => ptrAddr(v.v)).filter(Boolean));
  const onPath = new Set(frames.slice(0, -1).flatMap((f) => pointerVars(f, 'tree', heap).map((v) => ptrAddr(v.v)).filter(Boolean)));

  const labels = new Map<string, string[]>();
  for (const v of pointerVars(active, 'tree', heap)) {
    if (p.hidden.includes(v.n)) continue;
    const a = ptrAddr(v.v);
    const key = a && pos.has(a) ? a : 'null';
    labels.set(key, [...(labels.get(key) ?? []), v.n]);
  }

  const edge = (from: string, to: string) => {
    const a = at(from);
    const b = at(to);
    const sy = a.y + TR;
    const ty = b.y - TR;
    return `path("M ${a.x} ${sy} C ${a.x} ${sy + (ty - sy) / 3} ${b.x} ${ty - (ty - sy) / 3} ${b.x} ${ty}")`;
  };

  return (
    <svg className="viz tree" width={NULLW + 44 + Math.max(width, 1) * TDX} height={30 + depth * TDY + TR + 24}>
      <g className="null-slot" transform="translate(4, 14)">
        <rect width={NULLW - 10} height={32} rx={4} />
        <text x={(NULLW - 10) / 2} y={16}>∅</text>
      </g>
      {[...pos.keys()].flatMap((a) =>
        (['left', 'right'] as const).map((side) => {
          const c = ptrAddr(heap[a][side]);
          return c && pos.has(c) ? <path key={`${a}-${side}`} className="edge" style={{ d: edge(a, c) } as React.CSSProperties} /> : null;
        }),
      )}
      {[...pos.keys()].map((a) => {
        const node = heap[a];
        const before = p.prev?.heap?.[a];
        const status = p.prev === undefined ? 'same' : !before ? 'added' : JSON.stringify(before.val) !== JSON.stringify(node.val) ? 'updated' : 'same';
        const visited = (p.visits.get(a) ?? Infinity) <= p.stepKey;
        const { x, y } = at(a);
        return (
          <g key={a} className="slide" style={{ transform: `translate(${x}px, ${y}px)` }}>
            <g key={status === 'same' ? 'same' : `${status}-${p.stepKey}`} className={cls('row tnode', status, visited && 'visited', onPath.has(a) && 'on-path', current.has(a) && 'current')}>
              <title>{a}</title>
              <circle r={TR} />
              <text>{shorten(nodeText(node), 4)}</text>
            </g>
          </g>
        );
      })}
      {[...labels.entries()].map(([key, names]) => {
        const { x, y } = key === 'null' ? { x: 4 + (NULLW - 10) / 2 - TR - 4, y: 14 + 16 } : at(key);
        return (
          <g key={`l-${names.join(',')}`} className={cls('slide tree-label', key === 'null' && 'is-null')} style={{ transform: `translate(${x + TR + 4}px, ${y - TR}px)` }}>
            <text>{names.join(', ')}</text>
          </g>
        );
      })}
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Recursion tree: every call of the run, built from call ids; positions fixed for the whole case
// ---------------------------------------------------------------------------

/** Short text for a variable's value in call summaries: `→3` for a node, `[1,2]` for a short array, `[12]` (length) for a long one. */
function argText(x: Json, heap: TraceStep['heap']): string {
  const node = isPtr(x) ? heap?.[x.$ptr] : undefined;
  if (node) return `→${nodeText(node)}`;
  if (Array.isArray(x)) {
    const full = JSON.stringify(x);
    return x.length <= 6 && full.length <= 24 && x.every((e) => e === null || typeof e !== 'object') ? full : `[${x.length}]`;
  }
  if (typeof x === 'object' && x !== null) return Array.isArray(x.$stack ?? x.$queue) ? JSON.stringify(x.$stack ?? x.$queue) : '{…}';
  if (typeof x === 'string') return JSON.stringify(x.length > 8 ? x.slice(0, 7) + '…' : x);
  return String(x);
}

const isSelfOrMember = (v: TraceVar) => v.t.endsWith('· member') || /function<|auto&&/.test(v.t);

/** `root→3, lo=-inf` style summary of a call's first few variables (usually its parameters). */
export function frameSummary(f: TraceFrame, heap: TraceStep['heap']): string {
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const v of f.vars) {
    if (seen.has(v.n) || isSelfOrMember(v)) continue;
    seen.add(v.n);
    const text = argText(v.v, heap);
    parts.push(text.startsWith('→') ? `${v.n}${text}` : `${v.n}=${text}`);
    if (parts.length === 3) break;
  }
  return parts.join(', ');
}

/**
 * A call's arguments for the recursion tree: its variables at entry, minus shared state passed by reference
 * (`vector<int>& nums`, `result`), except backtracking paths, which are the interesting part.
 */
function callArgs(f: TraceFrame, heap: TraceStep['heap'], hints: VizHints): { name: string; text: string }[] {
  const out: { name: string; text: string }[] = [];
  for (const v of f.vars) {
    if (out.some((a) => a.name === v.n) || isSelfOrMember(v)) continue;
    const shared = v.t.includes('&') && typeof v.v === 'object' && v.v !== null && !isPtr(v.v) && hints.kinds[v.n] !== 'path';
    if (!shared) out.push({ name: v.n, text: argText(v.v, heap) });
  }
  return out;
}

interface CallNode {
  id: number;
  fn: string;
  parent?: number;
  children: number[];
  first: number; // first step the call is on the stack
  last: number; // last step it is on the stack
  args: { name: string; text: string }[];
  ret?: Json;
  retText?: string; // the return value as shown (a node pointer as its value)
  returned: boolean; // recorded a return value
  accessed: Set<string>; // variables it read while it was the innermost call
  memoHit?: boolean; // returned right away after reading a memo / dp / cache table
}

export interface CallTree {
  nodes: Map<number, CallNode>;
  roots: number[];
  recursive: boolean; // some function appears inside itself on the stack
  label: Map<number, string>;
  width: Map<number, number>; // box width, fits the whole label
  center: Map<number, number>; // layout: x of each box's centre (subtrees never overlap)
  depth: Map<number, number>;
  totalWidth: number;
}

const RT_FONT = 12; // recursion tree text size
const RT_GAP = 14; // horizontal gap between sibling subtrees
const RT_MAXLABEL = 48; // characters; longer labels are shortened (full text in the tooltip)

export function buildCallTree(steps: TraceStep[], hints: VizHints): CallTree {
  const nodes = new Map<number, CallNode>();
  const roots: number[] = [];
  let recursive = false;
  steps.forEach((step, i) => {
    step.stack.forEach((f, j) => {
      if (f.id === undefined) return;
      let n = nodes.get(f.id);
      if (!n) {
        const parent = step.stack[j - 1]?.id;
        let args = callArgs(f, step.heap, hints);
        if (args.length === 0) {
          // e.g. a lambda recursing through captured state: show the backtracking path(s) instead
          args = step.stack.flatMap((g) => g.vars.filter((v) => hints.kinds[v.n] === 'path')).map((v) => ({ name: v.n, text: argText(v.v, step.heap) }));
        }
        n = { id: f.id, fn: f.fn, parent, children: [], first: i, last: i, args, returned: false, accessed: new Set() };
        nodes.set(f.id, n);
        if (parent !== undefined && nodes.has(parent)) nodes.get(parent)!.children.push(f.id);
        else roots.push(f.id);
        if (step.stack.slice(0, j).some((g) => g.fn === f.fn)) recursive = true;
      }
      n.last = i;
    });
    const inner = step.stack.at(-1)?.id;
    if (inner !== undefined) for (const [name] of step.acc ?? []) nodes.get(inner)?.accessed.add(name);
    if ('ret' in step && inner !== undefined && nodes.has(inner)) {
      nodes.get(inner)!.ret = step.ret;
      nodes.get(inner)!.retText = fmtCell(step.ret ?? null, step.heap);
      nodes.get(inner)!.returned = true;
    }
  });
  // Keep the recursive functions and the calls above them; drop helper calls (N-Queens' `safe(...)`),
  // which would make the tree wide without showing anything about the recursion.
  const recursiveFns = new Set<string>();
  for (const step of steps) step.stack.forEach((f, j) => step.stack.slice(0, j).some((g) => g.fn === f.fn) && recursiveFns.add(f.fn));
  const keep = new Map<number, boolean>();
  const kept = (id: number): boolean => {
    if (!keep.has(id)) {
      const n = nodes.get(id)!;
      keep.set(id, recursiveFns.has(n.fn) || n.children.map(kept).some(Boolean));
    }
    return keep.get(id)!;
  };
  for (const id of [...nodes.keys()]) if (!kept(id)) nodes.delete(id);
  for (const n of nodes.values()) {
    n.memoHit = n.returned && n.children.length === 0 && n.last - n.first <= 3 && [...n.accessed].some((a) => /memo|dp|cache/i.test(a));
  }
  for (const n of nodes.values()) n.children = n.children.filter((c) => nodes.has(c));
  roots.splice(0, roots.length, ...roots.filter((r) => nodes.has(r)));

  // Labels: recursive calls show only the arguments that differ from their parent call's (`start=2`, `path=[1,2]`).
  const label = new Map<number, string>();
  const width = new Map<number, number>();
  for (const n of nodes.values()) {
    const parent = n.parent !== undefined ? nodes.get(n.parent) : undefined;
    const all = n.args.map((a) => `${a.name}=${a.text}`);
    let text: string;
    if (!parent || parent.fn !== n.fn) text = `${n.fn}(${all.join(', ')})`;
    else {
      const changed = n.args.filter((a) => !parent.args.some((b) => b.name === a.name && b.text === a.text)).map((a) => `${a.name}=${a.text}`);
      text = `(${(changed.length ? changed : all).join(', ')})`;
    }
    text = shorten(text, RT_MAXLABEL);
    label.set(n.id, text);
    width.set(n.id, Math.max(48, measure(text, RT_FONT) + 20));
  }

  // Layout: each subtree is as wide as max(its box, its children side by side); children are centred under it.
  const span = new Map<number, number>();
  const measureSpan = (id: number): number => {
    const n = nodes.get(id)!;
    const kids = n.children.reduce((sum, c) => sum + measureSpan(c), 0) + RT_GAP * Math.max(0, n.children.length - 1);
    span.set(id, Math.max(width.get(id)!, kids));
    return span.get(id)!;
  };
  const center = new Map<number, number>();
  const depth = new Map<number, number>();
  const place = (id: number, left: number, d: number) => {
    const n = nodes.get(id)!;
    const total = span.get(id)!;
    center.set(id, left + total / 2);
    depth.set(id, d);
    const kids = n.children.reduce((sum, c) => sum + span.get(c)!, 0) + RT_GAP * Math.max(0, n.children.length - 1);
    let x = left + (total - kids) / 2;
    for (const c of n.children) {
      place(c, x, d + 1);
      x += span.get(c)! + RT_GAP;
    }
  };
  let left = 0;
  for (const r of roots) {
    measureSpan(r);
    place(r, left, 0);
    left += span.get(r)! + RT_GAP;
  }
  return { nodes, roots, recursive, label, width, center, depth, totalWidth: Math.max(0, left - RT_GAP) };
}

const RT_H = 26; // node box height
const RT_DY = 58; // vertical spacing (room for the return value under a box)
const RT_MAX = 400; // above this many calls, show only the current path and its children

export function RecursionTreeView(p: { tree: CallTree; step: TraceStep; stepKey: number }) {
  const { nodes, label, width, center, depth } = p.tree;
  const path = new Set(p.step.stack.map((f) => f.id).filter((id): id is number => id !== undefined && nodes.has(id)));
  const current = [...p.step.stack].reverse().find((f) => f.id !== undefined && nodes.has(f.id))?.id; // innermost call in the tree
  const big = nodes.size > RT_MAX;
  const visible = [...nodes.values()].filter(
    (n) => n.first <= p.stepKey && (!big || path.has(n.id) || (n.parent !== undefined && path.has(n.parent))),
  );
  const PAD = 8;
  const cx = (n: CallNode) => PAD + center.get(n.id)!;
  const py = (n: CallNode) => PAD + depth.get(n.id)! * RT_DY;
  const maxRight = Math.max(0, ...visible.map((n) => center.get(n.id)! + width.get(n.id)! / 2));
  const maxD = Math.max(0, ...visible.map((n) => depth.get(n.id)!));

  const ref = (el: SVGGElement | null) => {
    if (el) el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); // (returns a Promise in new Chromium: don't return it)
  };

  return (
    <div className="rtree-scroll">
      {big && <div className="muted small">{nodes.size} calls: showing the current path and its direct calls</div>}
      <svg className="viz rtree" width={2 * PAD + maxRight} height={2 * PAD + maxD * RT_DY + RT_H + 16}>
        {visible.map((n) => {
          const parent = n.parent !== undefined ? nodes.get(n.parent) : undefined;
          if (!parent || !visible.includes(parent)) return null;
          return <line key={`e${n.id}`} className={cls('redge', path.has(n.id) && 'on-path')} x1={cx(parent)} y1={py(parent) + RT_H} x2={cx(n)} y2={py(n)} />;
        })}
        {visible.map((n) => {
          const done = n.last < p.stepKey;
          const pruned = done && n.children.length === 0 && n.last - n.first <= 1;
          const showRet = n.returned && n.last <= p.stepKey && (done || n.id === current);
          const w = width.get(n.id)!;
          return (
            <g
              key={n.id}
              ref={n.id === current ? ref : undefined}
              className={cls('rnode', path.has(n.id) && 'on-path', n.id === current && 'current', done && 'done', pruned && 'pruned', n.memoHit && 'memo', n.first === p.stepKey && 'added')}
              transform={`translate(${cx(n) - w / 2}, ${py(n)})`}
            >
              <title>{`${n.fn}(${n.args.map((a) => `${a.name}=${a.text}`).join(', ')})${n.returned ? ` → ${fmt(n.ret ?? null)}` : ''}`}</title>
              <rect width={w} height={RT_H} rx={5} />
              <text x={w / 2} y={RT_H / 2}>{label.get(n.id)}</text>
              {showRet && (
                <text className="ret" x={w / 2} y={RT_H + 12}>
                  ↩ {shorten(n.retText ?? fmtCell(n.ret ?? null), 18)}
                  {n.memoHit ? ' · memo hit' : ''}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Heaps (priority_queue): the complete binary tree plus its array. Elements are matched with the
// previous step by value, so after a push / pop each one slides from its old slot (sift up / down).
// ---------------------------------------------------------------------------

/** For each current index: the previous index of the same element (or, for a pushed one, the slot it was pushed into). */
function matchHeap(prev: Json[] | undefined, cur: Json[]): { from: (number | undefined)[]; removed: number[] } {
  if (!prev) return { from: cur.map(() => undefined), removed: [] };
  const free = new Map<string, number[]>();
  prev.forEach((x, i) => {
    const k = JSON.stringify(x);
    free.set(k, [...(free.get(k) ?? []), i]);
  });
  const from = cur.map((x, i) => {
    const list = free.get(JSON.stringify(x));
    if (!list?.length) return undefined;
    // the same value nearest to this slot
    let best = 0;
    list.forEach((j, n) => Math.abs(j - i) < Math.abs(list[best] - i) && (best = n));
    return list.splice(best, 1)[0];
  });
  const pushedSlot = prev.length; // push_back puts a new element at the end before it sifts up
  const removed = [...free.values()].flat().sort((a, b) => a - b);
  return { from: from.map((f) => (f === undefined && cur.length > prev.length - removed.length ? pushedSlot : f)), removed };
}

const HEAP_TREE_MAX = 63; // up to 6 levels drawn as a tree; bigger heaps show the array only

function HeapView(p: { items: Json[]; prev?: Json[]; stepKey: number }) {
  const fmtCell = useCellFormat();
  const n = p.items.length;
  const { from, removed } = matchHeap(p.prev, p.items);
  if (n === 0 && removed.length === 0) return <span className="scalar mono muted">empty heap</span>;
  const all = [...p.items, ...removed.map((i) => p.prev![i])];
  const w = Math.max(36, ...all.map((x) => textWidth(shorten(fmtCell(x), 14)) - 4)); // node width
  const slots = Math.max(n, ...removed.map((i) => i + 1), ...from.map((f) => (f ?? 0) + 1));
  const levels = Math.max(1, Math.floor(Math.log2(slots)) + 1);
  const showTree = slots <= HEAP_TREE_MAX;
  const width = Math.max(1, 2 ** (levels - 1)) * (w + 8);
  const LEVEL = 52;
  const TOP = 18; // room for the "top" label
  const treeH = showTree ? TOP + levels * LEVEL : 0;
  const pos = (i: number) => {
    const d = Math.floor(Math.log2(i + 1));
    const k = i - (2 ** d - 1);
    return { x: ((k + 0.5) * width) / 2 ** d, y: TOP + d * LEVEL + 16 };
  };
  const cellX = (i: number) => i * w;
  const moved = (i: number) => from[i] !== undefined && from[i] !== i;
  const style = (dx: number, dy: number) => ({ ['--dx' as string]: `${dx}px`, ['--dy' as string]: `${dy}px` });

  return (
    <svg className="viz heap" width={Math.max(width, slots * w) + 4} height={treeH + 30 + 18}>
      {showTree && (
        <g transform="translate(2, 0)">
          {Array.from({ length: slots }, (_, i) => i)
            .filter((i) => i > 0)
            .map((i) => {
              const a = pos(Math.floor((i - 1) / 2));
              const b = pos(i);
              return <line key={`e${i}`} className={cls('hedge', i >= n && 'gone')} x1={a.x} y1={a.y + 13} x2={b.x} y2={b.y - 13} />;
            })}
          {n > 0 && (
            <text className="end-label" x={pos(0).x - w / 2 - 6} y={pos(0).y}>
              top
            </text>
          )}
          {removed.map((i) => (
            <g key={`gone${i}-${p.stepKey}`} transform={`translate(${pos(i).x - w / 2}, ${pos(i).y - 13})`}>
              <g className="row removed popped">
                <rect width={w} height={26} rx={13} />
                <text x={w / 2} y={13}>{shorten(fmtCell(p.prev![i]), 14)}</text>
              </g>
            </g>
          ))}
          {p.items.map((x, i) => {
            const f = from[i];
            const added = p.prev !== undefined && f === undefined;
            const a = f !== undefined ? pos(f) : pos(i);
            const b = pos(i);
            return (
              <g key={`n${i}`} transform={`translate(${b.x - w / 2}, ${b.y - 13})`}>
                <g key={moved(i) || added ? `m${p.stepKey}` : 'still'} className={cls('hnode', moved(i) && 'moving', added && 'added', i === 0 && 'root')} style={style(a.x - b.x, a.y - b.y)}>
                  <title>{`[${i}] ${fmt(x)}`}</title>
                  <rect width={w} height={26} rx={13} />
                  <text x={w / 2} y={13}>{shorten(fmtCell(x), 14)}</text>
                </g>
              </g>
            );
          })}
        </g>
      )}
      <g transform={`translate(2, ${treeH + 2})`}>
        {p.items.map((x, i) => {
          const f = from[i];
          return (
            <g key={`c${i}`} transform={`translate(${cellX(i)}, 0)`}>
              <g key={moved(i) ? `m${p.stepKey}` : 'still'} className={cls('cell', moved(i) && 'moving')} style={style(f !== undefined ? cellX(f) - cellX(i) : 0, 0)}>
                <rect width={w} height={28} />
                <text x={w / 2} y={14}>{shorten(fmtCell(x), 14)}</text>
              </g>
              <text className="idx" x={w / 2} y={38}>{i}</text>
            </g>
          );
        })}
      </g>
      {!showTree && <text className="muted" x={4} y={treeH + 46}>{n} elements: tree view up to {HEAP_TREE_MAX}</text>}
    </svg>
  );
}
