// Graphs: found in the traced variables (adjacency list / matrix / edge list, or Node* objects with `neighbors`),
// laid out once per test case (force-directed, so nodes don't move while you step), and coloured per step
// from the variables a BFS / DFS / Dijkstra keeps: visited / state arrays, the queue / stack / heap (frontier),
// the current node, and arrays like dist / indegree shown as badges.
import { useId } from 'react';
import type { HeapNode, Json, TraceStep, TraceVar, VizHints } from '../src/types';
import { clamp, cls, fmtCell, isGraphNode, isMap, isSet, nodeText, pointerVars, ptrAddr } from './renderers';

interface Edge {
  u: string;
  v: string;
  w?: Json;
}

export interface GraphModel {
  kind: 'index' | 'heap'; // node ids are indexes 0..n-1, or Node* addresses
  source?: string; // the variable the graph was read from (index graphs)
  nodes: string[];
  label: Map<string, string>;
  edges: Edge[];
  directed: boolean;
  pos: Map<string, { x: number; y: number }>;
  width: number;
  height: number;
}

const ADJ_NAME = /^(adj|graph|g|gr|neighbors|nbrs|children|out)$|adj|graph/i;
const EDGE_NAME = /edges|prerequisites|times|connections|flights|roads|links/i;
const MATRIX_NAME = /connected|adj|graph|matrix/i;
const isIdx = (x: Json, n: number): x is number => typeof x === 'number' && Number.isInteger(x) && x >= 0 && x < n;

/** A graph read from one variable's value, with how sure we are (adjacency list > matrix > edge list). */
function graphFromVar(v: TraceVar): { n: number; edges: Edge[]; priority: number } | undefined {
  const x = v.v;
  if (Array.isArray(x) && x.length > 0 && x.every(Array.isArray)) {
    const rows = x as Json[][];
    const n = rows.length;
    if (MATRIX_NAME.test(v.n) && rows.every((r) => r.length === n && r.every((c) => c === 0 || c === 1 || c === true || c === false))) {
      const edges: Edge[] = [];
      rows.forEach((r, i) => r.forEach((c, j) => c && i !== j && edges.push({ u: String(i), v: String(j) })));
      return { n, edges, priority: 2 };
    }
    if (ADJ_NAME.test(v.n)) {
      const edges: Edge[] = [];
      let ok = true;
      rows.forEach((r, i) =>
        r.forEach((e) => {
          if (isIdx(e, n)) edges.push({ u: String(i), v: String(e) });
          else if (Array.isArray(e) && e.length >= 2 && isIdx(e[0], n)) edges.push({ u: String(i), v: String(e[0]), w: e[1] }); // (neighbor, weight)
          else ok = false;
        }),
      );
      if (ok) return { n, edges, priority: 3 };
    }
    if (EDGE_NAME.test(v.n) && rows.every((r) => (r.length === 2 || r.length === 3) && r.every((c) => typeof c === 'number' && Number.isInteger(c) && c >= 0))) {
      const n2 = Math.max(...rows.flatMap((r) => [r[0] as number, r[1] as number])) + 1;
      return { n: n2, edges: rows.map((r) => ({ u: String(r[0]), v: String(r[1]), w: r[2] })), priority: 1 };
    }
  }
  if (isMap(x) && ADJ_NAME.test(v.n)) {
    // unordered_map<int, vector<int>>
    const entries = x.$map.filter((e): e is [Json, Json] => Array.isArray(e) && e.length === 2);
    if (entries.every(([k, list]) => Number.isInteger(k) && Array.isArray(list) && list.every((y) => Number.isInteger(y)))) {
      const edges = entries.flatMap(([k, list]) => (list as number[]).map((y) => ({ u: String(k), v: String(y) })));
      const n = Math.max(0, ...entries.map(([k]) => k as number), ...edges.map((e) => Number(e.v))) + 1;
      return { n, edges, priority: 3 };
    }
  }
  return undefined;
}

/** Deterministic force-directed layout (Fruchterman–Reingold), started from a circle. */
export function forceLayout(ids: string[], edges: Edge[]) {
  const N = ids.length;
  const width = clamp(180 + N * 34, 240, 680);
  const height = clamp(150 + N * 22, 190, 440);
  const pos = new Map(ids.map((id, i) => [id, { x: width / 2 + (Math.min(width, height) / 2.6) * Math.cos((2 * Math.PI * i) / N - Math.PI / 2), y: height / 2 + (Math.min(width, height) / 2.6) * Math.sin((2 * Math.PI * i) / N - Math.PI / 2) }]));
  if (N <= 2) return { pos, width, height };
  const k = Math.sqrt((width * height) / N) * 0.7;
  let temp = width / 8;
  for (let iter = 0; iter < 300; iter++) {
    const disp = new Map(ids.map((id) => [id, { x: 0, y: 0 }]));
    for (let i = 0; i < N; i++) {
      for (let j = i + 1; j < N; j++) {
        const a = pos.get(ids[i])!;
        const b = pos.get(ids[j])!;
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const d = Math.max(0.01, Math.hypot(dx, dy));
        const f = (k * k) / d;
        disp.get(ids[i])!.x += (dx / d) * f;
        disp.get(ids[i])!.y += (dy / d) * f;
        disp.get(ids[j])!.x -= (dx / d) * f;
        disp.get(ids[j])!.y -= (dy / d) * f;
      }
    }
    for (const e of edges) {
      const a = pos.get(e.u);
      const b = pos.get(e.v);
      if (!a || !b || e.u === e.v) continue;
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const d = Math.max(0.01, Math.hypot(dx, dy));
      const f = (d * d) / k;
      disp.get(e.u)!.x -= (dx / d) * f;
      disp.get(e.u)!.y -= (dy / d) * f;
      disp.get(e.v)!.x += (dx / d) * f;
      disp.get(e.v)!.y += (dy / d) * f;
    }
    for (const id of ids) {
      const p = pos.get(id)!;
      const d = disp.get(id)!;
      const len = Math.max(0.01, Math.hypot(d.x, d.y));
      p.x = clamp(p.x + (d.x / len) * Math.min(len, temp), 28, width - 28);
      p.y = clamp(p.y + (d.y / len) * Math.min(len, temp), 30, height - 34);
    }
    temp *= 0.97;
  }
  return { pos, width, height };
}

/**
 * The graph of a test case, or undefined. Node* graphs come from the heap (every node seen in any step);
 * index graphs from the best variable (adjacency list > matrix > edge list), at the step it had the most edges.
 */
export function buildGraph(steps: TraceStep[]): GraphModel | undefined {
  // Node* graphs (Clone Graph)
  const heapNodes = new Map<string, HeapNode>();
  for (const step of steps) for (const [a, n] of Object.entries(step.heap ?? {})) if (isGraphNode(n)) heapNodes.set(a, n);
  if (heapNodes.size > 0) {
    const ids = [...heapNodes.keys()];
    const edges: Edge[] = [];
    const seen = new Set<string>();
    for (const step of steps) {
      for (const [a, n] of Object.entries(step.heap ?? {})) {
        if (!isGraphNode(n) || !Array.isArray(n.neighbors)) continue;
        for (const nb of n.neighbors) {
          const b = ptrAddr(nb);
          if (b && heapNodes.has(b) && !seen.has(`${a}>${b}`)) {
            seen.add(`${a}>${b}`);
            edges.push({ u: a, v: b });
          }
        }
      }
    }
    const directed = !edges.every((e) => seen.has(`${e.v}>${e.u}`));
    const shown = directed ? edges : edges.filter((e) => e.u < e.v);
    return { kind: 'heap', nodes: ids, label: new Map(ids.map((a) => [a, nodeText(heapNodes.get(a)!)])), edges: shown, directed, ...forceLayout(ids, shown) };
  }

  // index graphs: pick the most graph-like variable name, then its fullest version
  let best: { name: string; priority: number } | undefined;
  for (const step of steps) for (const f of step.stack) for (const v of f.vars) {
    const g = graphFromVar(v);
    if (g && (!best || g.priority > best.priority)) best = { name: v.n, priority: g.priority };
  }
  if (!best) return undefined;
  let fullest: ReturnType<typeof graphFromVar>;
  for (const step of steps) for (const f of step.stack) for (const v of f.vars) {
    if (v.n !== best.name) continue;
    const g = graphFromVar(v);
    if (g && (!fullest || g.edges.length >= fullest.edges.length)) fullest = g;
  }
  if (!fullest) return undefined;
  const edgeKeys = new Set(fullest.edges.map((e) => `${e.u}>${e.v}`));
  const directed = !fullest.edges.every((e) => edgeKeys.has(`${e.v}>${e.u}`));
  const edges = directed ? fullest.edges : fullest.edges.filter((e) => Number(e.u) < Number(e.v));
  let ids = Array.from({ length: fullest.n }, (_, i) => String(i));
  // 1-indexed graphs (adj sized n + 1): drop an unused node 0
  if (fullest.n > 1 && !fullest.edges.some((e) => e.u === '0' || e.v === '0')) ids = ids.slice(1);
  return { kind: 'index', source: best.name, nodes: ids, label: new Map(ids.map((id) => [id, id])), edges, directed, ...forceLayout(ids, edges) };
}

// ---------------------------------------------------------------------------
// Per-step state from the algorithm's variables
// ---------------------------------------------------------------------------

const VISITED = /vis|visited|seen|used|color|colour|state|status|marked|done/i;
const BADGE = /dist|distance|indeg|degree|parent|depth|level|time|cost|order|rank|low|disc/i;
const CURRENT = /^(node|u|cur|curr|course|src|city|vertex|at|from|top|current)$/;
const NEIGHBOR = /^(v|nei|next|neighbor|nb|child|to|other|adj|neighbour)$/;
const INF = 2147483647;

interface GraphState {
  state: Map<string, 'visited' | 'active' | 'done'>;
  frontier: Set<string>;
  current?: string;
  neighbor?: string;
  badges: Map<string, string[]>;
  labels: Map<string, string[]>; // pointer variables (Node* graphs)
  legend: string[];
}

const seqItems = (x: Json): { items: Json[]; heap: boolean } | undefined => {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return undefined;
  for (const tag of ['$queue', '$stack', '$deque', '$heap', '$seq']) if (Array.isArray(x[tag])) return { items: x[tag] as Json[], heap: tag === '$heap' };
  return undefined;
};

function graphState(g: GraphModel, step: TraceStep, hints: VizHints): GraphState {
  const st: GraphState = { state: new Map(), frontier: new Set(), badges: new Map(), labels: new Map(), legend: [] };
  // variables by name, innermost frame wins
  const vars = new Map<string, TraceVar>();
  for (const f of step.stack) for (const v of f.vars) vars.set(v.n, v);
  const ids = new Set(g.nodes);
  const nodeOf = (x: Json): string | undefined => {
    if (g.kind === 'heap') return ptrAddr(x);
    return typeof x === 'number' && ids.has(String(x)) ? String(x) : undefined;
  };

  for (const v of vars.values()) {
    if (v.n === g.source) continue;
    const x = v.v;
    // visited / state: an array indexed by node, or a set / map of nodes
    if (VISITED.test(v.n)) {
      if (Array.isArray(x)) {
        const states = /color|colour|state|status/i.test(v.n);
        x.forEach((val, i) => {
          if (!ids.has(String(i)) || !val) return;
          st.state.set(String(i), states ? (val === 1 ? 'active' : 'done') : 'visited');
        });
        st.legend.push(`${v.n}: ${states ? 'state' : 'visited'}`);
        continue;
      }
      if (isSet(x)) {
        x.$set.forEach((k) => nodeOf(k) && st.state.set(nodeOf(k)!, 'visited'));
        st.legend.push(`${v.n}: visited`);
        continue;
      }
    }
    if (isMap(x) && g.kind === 'heap') {
      // e.g. Clone Graph's `copies`: its keys are the nodes handled so far
      const keys = x.$map.map((e) => (Array.isArray(e) ? nodeOf(e[0]) : undefined)).filter((k): k is string => !!k);
      if (keys.length) {
        keys.forEach((k) => st.state.set(k, 'visited'));
        st.legend.push(`${v.n}: visited`);
      }
      continue;
    }
    // frontier: the queue / stack / heap the traversal pulls from
    const seq = seqItems(x) ?? (hints.kinds[v.n] === 'stack' || hints.kinds[v.n] === 'queue' ? { items: Array.isArray(x) ? x : [], heap: false } : undefined);
    if (seq) {
      let any = false;
      for (const item of seq.items) {
        const id = nodeOf(Array.isArray(item) ? item[seq.heap ? 1 : 0] : item); // Dijkstra's heap holds (dist, node)
        if (id) {
          st.frontier.add(id);
          any = true;
        }
      }
      if (any || seq.items.length === 0) st.legend.push(`${v.n}: frontier`);
      continue;
    }
    // badges: dist / indegree / parent ... arrays indexed by node
    if (BADGE.test(v.n) && Array.isArray(x) && x.length >= g.nodes.length && x.every((y) => typeof y === 'number')) {
      if ([...st.badges.values()].some((b) => b.length >= 2)) continue;
      x.forEach((val, i) => ids.has(String(i)) && st.badges.set(String(i), [...(st.badges.get(String(i)) ?? []), `${v.n}=${val === INF ? '∞' : val}`]));
      st.legend.push(`${v.n}: badge`);
    }
  }

  // current node and the neighbor being looked at
  if (g.kind === 'heap') {
    const ptrs = pointerVars(step.stack.at(-1), 'graph', step.heap);
    st.current = ptrAddr(ptrs[0]?.v);
    st.neighbor = ptrAddr(ptrs.find((v) => NEIGHBOR.test(v.n))?.v);
    for (const v of ptrs) {
      const a = ptrAddr(v.v);
      if (a) st.labels.set(a, [...(st.labels.get(a) ?? []), v.n]);
    }
  } else {
    const active = step.stack.at(-1);
    const named = (re: RegExp) => [...vars.values()].find((v) => re.test(v.n) && nodeOf(v.v));
    let cur = named(CURRENT);
    // a recursive DFS(…, int node): its first node-valued parameter
    if (!cur && active && step.stack.filter((f) => f.fn === active.fn).length > 1) cur = active.vars.find((v) => typeof v.v === 'number' && nodeOf(v.v));
    st.current = cur ? nodeOf(cur.v) : undefined;
    const nb = named(NEIGHBOR);
    st.neighbor = nb && nb !== cur ? nodeOf(nb.v) : undefined;
  }
  return st;
}

// ---------------------------------------------------------------------------
// View
// ---------------------------------------------------------------------------

const R = 17; // node radius

export function GraphView(p: { graph: GraphModel; step: TraceStep; hints: VizHints; stepKey: number }) {
  const arrowId = useId();
  const g = p.graph;
  const st = graphState(g, p.step, p.hints);
  // Node* graphs: only the nodes that exist at this step (clones appear as they're made)
  const present = g.kind === 'heap' ? new Set(Object.keys(p.step.heap ?? {})) : new Set(g.nodes);
  const shown = g.nodes.filter((id) => present.has(id));
  const at = (id: string) => g.pos.get(id)!;
  const highlighted = (e: Edge) => (st.current === e.u && st.neighbor === e.v) || (!g.directed && st.current === e.v && st.neighbor === e.u);
  return (
    <div>
      {st.legend.length > 0 && <div className="muted small mono graph-legend">{st.legend.join(' · ')}</div>}
      <svg className="viz graph" width={g.width} height={g.height}>
        <defs>
          <marker id={arrowId} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" />
          </marker>
        </defs>
        {g.edges
          .filter((e) => present.has(e.u) && present.has(e.v))
          .map((e) => {
            const a = at(e.u);
            const b = at(e.v);
            const d = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
            const ux = (b.x - a.x) / d;
            const uy = (b.y - a.y) / d;
            const x1 = a.x + ux * R;
            const y1 = a.y + uy * R;
            const x2 = b.x - ux * (R + (g.directed ? 3 : 0));
            const y2 = b.y - uy * (R + (g.directed ? 3 : 0));
            return (
              <g key={`${e.u}>${e.v}`} className={cls('gedge', highlighted(e) && 'hot')}>
                <line x1={x1} y1={y1} x2={x2} y2={y2} markerEnd={g.directed ? `url(#${CSS.escape(arrowId)})` : undefined} />
                {e.w !== undefined && (
                  <text className="weight" x={(x1 + x2) / 2 - uy * 9} y={(y1 + y2) / 2 + ux * 9}>
                    {fmtCell(e.w)}
                  </text>
                )}
              </g>
            );
          })}
        {shown.map((id) => {
          const { x, y } = at(id);
          const s = st.state.get(id);
          const badges = st.badges.get(id) ?? [];
          const labels = st.labels.get(id) ?? [];
          return (
            <g key={id} transform={`translate(${x}, ${y})`} className={cls('gnode', s, st.frontier.has(id) && 'frontier', st.current === id && 'current', st.neighbor === id && 'neighbor')}>
              <title>{g.kind === 'heap' ? `${id} (val ${g.label.get(id)})` : `node ${id}`}</title>
              <circle r={R} />
              <text>{g.label.get(id)}</text>
              {badges.map((b, i) => (
                <text key={b} className="badge" y={R + 11 + i * 12}>
                  {b}
                </text>
              ))}
              {labels.length > 0 && (
                <text className="glabel" x={R + 4} y={-R + 2}>
                  {labels.join(', ')}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <div className="muted small graph-key">
        <span className="key current">current</span> <span className="key neighbor">neighbor</span> <span className="key frontier">frontier</span> <span className="key visited">visited</span>
      </div>
    </div>
  );
}
