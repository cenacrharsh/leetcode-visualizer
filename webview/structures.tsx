// Nodes of the pasted code's own structs, reached through pointers (heap entries with `$struct`):
// tries (`TrieNode* children[26]`, `unordered_map<char, TrieNode*>`) and other custom node types.
// A tree (every node has at most one incoming link) gets a tidy layout per step, so new nodes slide in;
// anything else a force-directed layout.
import type { HeapNode, TraceFrame, TraceStep } from '../src/types';
import { forceLayout } from './graph';
import { cls, fmtCell, isMap, isStructNode, measure, pointerVars, ptrAddr, shorten, structSummary, tidy } from './renderers';

interface Link {
  from: string;
  to: string;
  label: string;
  slot: boolean; // from an array slot or map key (a trie's letter), not a named pointer field
}

/** A slot of a pointer array: a letter for 26 slots (a trie), a character for 128 / 256, else the index. */
const slotLabel = (i: number, len: number) =>
  len === 26 ? String.fromCharCode(97 + i) : (len === 128 || len === 256) && i > 32 && i < 127 ? String.fromCharCode(i) : `[${i}]`;

/** Links out of a struct node: pointer fields (labelled by name), arrays of pointers (by slot), maps of pointers (by key). */
function linksOf(addr: string, n: HeapNode): Link[] {
  const out: Link[] = [];
  const fields = Object.entries(n.f ?? {});
  const containers = fields.filter(([, v]) => Array.isArray(v) || isMap(v)).length;
  const prefix = (name: string, slot: string) => (containers > 1 ? `${name}:${slot}` : slot); // one children container: the slot alone
  for (const [name, v] of fields) {
    const to = ptrAddr(v);
    if (to) out.push({ from: addr, to, label: name, slot: false });
    else if (Array.isArray(v)) {
      v.forEach((x, i) => {
        const t = ptrAddr(x);
        if (t) out.push({ from: addr, to: t, label: prefix(name, slotLabel(i, v.length)), slot: containers === 1 });
      });
    } else if (isMap(v)) {
      for (const e of v.$map) {
        if (!Array.isArray(e) || e.length !== 2) continue;
        const t = ptrAddr(e[1]);
        if (t) out.push({ from: addr, to: t, label: prefix(name, fmtCell(e[0])), slot: containers === 1 });
      }
    }
  }
  return out;
}

export const hasStructNodes = (heap?: Record<string, HeapNode>) => Object.values(heap ?? {}).some(isStructNode);

/** Section title: "trie" for trie nodes, else the struct names. */
export function structTitle(heap?: Record<string, HeapNode>): string {
  const names = [...new Set(Object.values(heap ?? {}).flatMap((n) => (n.$struct ? [n.$struct] : [])))];
  return names.some((n) => /trie/i.test(n)) ? 'trie' : `${names.join(', ') || 'struct'} nodes`;
}

const NODE_H = 24;
const DY = 58; // one level (room for the link labels)
const NULLW = 40; // ∅ slot on the left

/** True flags and non-empty strings (`isEnd`, a stored `word`): the node ends a word. */
const flaggedNode = (n: HeapNode) => Object.values(n.f ?? {}).some((x) => x === true || (typeof x === 'string' && x !== ''));

const TR = 13; // trie node radius

/**
 * Two looks:
 * - trie (a tree whose links all come from one children array / map): each node shows the letter that leads to it,
 *   a node ending a word shows that word under it (spelled from the root), links are plain lines
 * - other struct nodes: pills with their simple fields, links labelled by field name
 */
export function StructNodesView(p: { step: TraceStep; prev?: TraceStep; hidden: string[]; stepKey: number }) {
  const heap = p.step.heap ?? {};
  const ids = Object.keys(heap).filter((a) => isStructNode(heap[a]));
  const nodeSet = new Set(ids);
  const links = ids.flatMap((a) => linksOf(a, heap[a])).filter((l) => nodeSet.has(l.to) && l.to !== l.from);
  const incoming = new Map<string, number>();
  for (const l of links) incoming.set(l.to, (incoming.get(l.to) ?? 0) + 1);
  const isTree = [...incoming.values()].every((c) => c <= 1);
  const trie = isTree && links.length > 0 && links.every((l) => l.slot);

  // trie: the letter into each node, and the word spelled from the root
  const inLink = new Map(links.map((l) => [l.to, l]));
  const letter = (a: string) => (inLink.get(a)?.label ?? '').replace(/^\[(.*)\]$/, '$1');
  const spelled = (a: string) => {
    let word = '';
    const seen = new Set<string>();
    for (let x: string | undefined = a; x && inLink.has(x) && !seen.has(x); x = inLink.get(x)!.from) {
      seen.add(x);
      word = letter(x) + word;
    }
    return word;
  };
  // trie: under a node, its simple fields with true flags replaced by the word they end ("apple", not "isEnd")
  const caption = (a: string) => {
    const parts = new Set<string>();
    for (const [k, v] of Object.entries(heap[a].f ?? {})) {
      if (v === true) parts.add(spelled(a));
      else if (typeof v === 'string' && v) parts.add(v);
      else if (typeof v === 'number') parts.add(`${k}=${v}`);
    }
    return shorten([...parts].join(' '), 16);
  };
  const text = new Map(ids.map((a) => [a, trie ? caption(a) : shorten(structSummary(heap[a].f ?? {}), 14)]));
  const w = trie ? Math.max(2 * TR + 8, ...ids.map((a) => measure(text.get(a)!, 11) + 8)) : Math.max(24, ...ids.map((a) => measure(text.get(a)!, 12) + 14));
  const half = trie ? TR : w / 2; // from a node's centre to its right edge (labels go there)

  let at: (a: string) => { x: number; y: number }; // top-left of a node's w × NODE_H box
  let width: number;
  let height: number;
  if (isTree) {
    const kids = (a: string) => links.filter((l) => l.from === a).map((l) => l.to);
    const frames = p.step.stack;
    const fromVars = frames.flatMap((f) => f.vars.map((v) => ptrAddr(v.v)).filter((a): a is string => !!a && nodeSet.has(a)));
    const roots = [...fromVars, ...ids].filter((a) => !incoming.has(a));
    const t = tidy([...roots, ...ids], kids);
    const DX = w + (trie ? 8 : 14);
    at = (a) => ({ x: NULLW + 10 + t.pos.get(a)!.x * DX, y: 22 + t.pos.get(a)!.depth * DY });
    width = NULLW + 60 + t.width * DX + w;
    height = 22 + t.depth * DY + NODE_H + (trie ? 24 : 10);
  } else {
    const g = forceLayout(ids, links.map((l) => ({ u: l.from, v: l.to })));
    at = (a) => ({ x: NULLW + g.pos.get(a)!.x - w / 2, y: g.pos.get(a)!.y - NODE_H / 2 });
    width = NULLW + g.width + w;
    height = g.height + NODE_H;
  }
  const centre = (a: string) => ({ x: at(a).x + w / 2, y: at(a).y + NODE_H / 2 });

  const frames = p.step.stack;
  const active = frames.at(-1);
  // members (a Trie's `root`) are labelled but not "current"
  const current = new Set(pointerVars(active, 'struct', heap).filter((v) => !v.t.endsWith('· member')).map((v) => ptrAddr(v.v)).filter(Boolean));
  const onPath = new Set(frames.slice(0, -1).flatMap((f: TraceFrame) => pointerVars(f, 'struct', heap).map((v) => ptrAddr(v.v)).filter(Boolean)));
  const labels = new Map<string, string[]>();
  for (const v of pointerVars(active, 'struct', heap)) {
    if (p.hidden.includes(v.n)) continue;
    const a = ptrAddr(v.v);
    const key = a && nodeSet.has(a) ? a : 'null';
    labels.set(key, [...(labels.get(key) ?? []), v.n]);
  }
  const prevLinks = new Set(
    Object.entries(p.prev?.heap ?? {})
      .filter(([, n]) => isStructNode(n))
      .flatMap(([a, n]) => linksOf(a, n).map((l) => `${l.from}>${l.to}`)),
  );

  return (
    <svg className={cls('viz structs', trie && 'trie')} width={width} height={height}>
      <g className="null-slot" transform="translate(2, 18)">
        <rect width={NULLW - 10} height={NODE_H + 4} rx={4} />
        <text x={(NULLW - 10) / 2} y={(NODE_H + 4) / 2}>∅</text>
      </g>
      {links.map((l) => {
        const a = centre(l.from);
        const b = centre(l.to);
        const below = trie ? TR + (text.get(l.from) ? 14 : 0) : NODE_H / 2; // under the parent (and its caption)
        const [sx, sy, tx, ty] = [a.x, a.y + below, b.x, b.y - (trie ? TR : NODE_H / 2)];
        const d = `path("M ${sx} ${sy} C ${sx} ${(sy + ty) / 2} ${tx} ${(sy + ty) / 2} ${tx} ${ty}")`;
        const added = p.prev !== undefined && !prevLinks.has(`${l.from}>${l.to}`);
        return (
          <g key={`${l.from}>${l.label}`} className={cls('slink', added && 'added')}>
            <path style={{ d } as React.CSSProperties} />
            {!trie && (
              <g className="slide" style={{ transform: `translate(${(sx + tx) / 2}px, ${(sy + ty) / 2}px)` }}>
                <text className="slink-label">{l.label}</text>
              </g>
            )}
          </g>
        );
      })}
      {ids.map((a) => {
        const node = heap[a];
        const before = p.prev?.heap?.[a];
        const status = p.prev === undefined ? 'same' : !before ? 'added' : JSON.stringify(structSummary(before.f ?? {})) !== JSON.stringify(structSummary(node.f ?? {})) ? 'updated' : 'same';
        const { x, y } = centre(a);
        const isRoot = !inLink.has(a);
        return (
          <g key={a} className="slide" style={{ transform: `translate(${x}px, ${y}px)` }}>
            <g key={status === 'same' ? 'same' : `${status}-${p.stepKey}`} className={cls('row snode', status, flaggedNode(node) && 'flagged', onPath.has(a) && 'on-path', current.has(a) && 'current')}>
              <title>{`${node.$struct}${trie ? ` "${spelled(a)}"` : ''} @${a}\n${structSummary(node.f ?? {}) || '(no simple fields set)'}`}</title>
              {trie ? (
                <>
                  <circle r={TR} />
                  <text className="letter">{isRoot ? '·' : letter(a)}</text>
                  {text.get(a) && (
                    <text className="caption" y={TR + 9}>
                      {text.get(a)}
                    </text>
                  )}
                </>
              ) : (
                <>
                  <rect x={-w / 2} y={-NODE_H / 2} width={w} height={NODE_H} rx={NODE_H / 2} />
                  <text>{text.get(a)}</text>
                </>
              )}
            </g>
          </g>
        );
      })}
      {[...labels.entries()].map(([key, names]) => {
        const { x, y } = key === 'null' ? { x: 2 + (NULLW - 10) / 2 - half - 2, y: 20 + NODE_H / 2 } : centre(key);
        return (
          <g key={`l-${names.join(',')}`} className={cls('slide struct-label', key === 'null' && 'is-null')} style={{ transform: `translate(${x + half + 4}px, ${y - (trie ? TR : NODE_H / 2) - 2}px)` }}>
            <text>{names.join(', ')}</text>
          </g>
        );
      })}
    </svg>
  );
}
