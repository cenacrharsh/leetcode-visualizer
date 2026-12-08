// Visual renderers for traced values (SVG). Animation rules (BRAINSTORM §6.2):
// elements are keyed by a stable identity so they move instead of being redrawn; CSS transitions
// on `transform` (duration --dur) do the motion; a flash restarts by re-keying an inner element.
import type { Json, TraceFrame, TraceVar } from '../src/types';

export const cls = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(' ');
export const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

const fmt = (x: Json) => (typeof x === 'string' ? JSON.stringify(x) : typeof x === 'object' && x !== null ? JSON.stringify(x) : String(x));
const fmtCell = (x: Json) => (typeof x === 'string' ? (x === ' ' ? '␣' : x) : fmt(x));
const textWidth = (s: string) => s.length * 7.8 + 16; // monospace 13px, plus padding
const shorten = (s: string, max = 40) => (s.length > max ? s.slice(0, max - 1) + '…' : s);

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

const isObj = (v: Json | undefined): v is { [k: string]: Json } => typeof v === 'object' && v !== null && !Array.isArray(v);
const isMap = (v: Json | undefined): v is MapJson & { [k: string]: Json } => isObj(v) && Array.isArray(v.$map);
const isSet = (v: Json | undefined): v is SetJson & { [k: string]: Json } => isObj(v) && Array.isArray(v.$set);
const isCells = (v: Json | undefined): v is Cell[] => Array.isArray(v) && v.every((x) => x === null || typeof x !== 'object');

export function ValueView(p: { v: TraceVar; prev?: TraceVar; frame: TraceFrame; pointers: Record<string, string[]>; stepKey: number }) {
  const { v, prev } = p;
  if (isMap(v.v)) {
    return <MapView value={v.v} prev={isMap(prev?.v) ? prev.v : undefined} stepKey={p.stepKey} />;
  }
  if (isSet(v.v)) {
    return <SetView value={v.v} prev={isSet(prev?.v) ? prev.v : undefined} stepKey={p.stepKey} />;
  }
  const ptrs = pointerPositions(v.n, p.frame, p.pointers);
  if (isCells(v.v)) {
    return <ArrayView items={v.v} prev={isCells(prev?.v) ? prev.v : undefined} ptrs={ptrs} stepKey={p.stepKey} />;
  }
  if (typeof v.v === 'string' && /string/.test(v.t)) {
    return <ArrayView items={[...v.v]} prev={typeof prev?.v === 'string' ? [...prev.v] : undefined} ptrs={ptrs} stepKey={p.stepKey} />;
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

/** Integer variables of this frame used as indexes into `arr` (see inferPointers). */
function pointerPositions(arr: string, frame: TraceFrame, pointers: Record<string, string[]>): Ptr[] {
  const out: Ptr[] = [];
  for (const name of pointers[arr] ?? []) {
    const v = frame.vars.findLast((x) => x.n === name);
    if (v && typeof v.v === 'number' && Number.isInteger(v.v)) out.push({ name, index: v.v });
  }
  return out;
}

const CW = 44; // cell width
const CH = 34; // cell height
const IDX = 20; // index label row
const PTR = 26; // height of one pointer row

function ArrayView(p: { items: Cell[]; prev?: Cell[]; ptrs: Ptr[]; stepKey: number }) {
  const n = p.items.length;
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
  const height = CH + IDX + rows * PTR + 4;

  return (
    <svg className="viz" width={width} height={height}>
      <g transform={`translate(${leftPad * CW + 1}, 1)`}>
        {n === 0 && <text className="muted" x={CW / 2} y={CH / 2}>empty</text>}
        {p.items.map((x, i) => {
          const changed = p.prev !== undefined && (i >= p.prev.length || p.prev[i] !== x);
          return (
            <g key={changed ? `${i}-${p.stepKey}` : `${i}`} className={cls('cell', changed && 'changed')} transform={`translate(${i * CW}, 0)`}>
              <rect width={CW} height={CH} />
              <text x={CW / 2} y={CH / 2}>{fmtCell(x)}</text>
              <text className="idx" x={CW / 2} y={CH + 10}>{i}</text>
            </g>
          );
        })}
        {placed.map((ptr) => (
          <g key={ptr.name} className={cls('ptr slide', ptr.oob && 'oob')} style={{ transform: `translate(${ptr.slot * CW + CW / 2}px, ${CH + IDX + ptr.level * PTR}px)` }}>
            <path d="M0,0 L-6,8 L6,8 Z" />
            <text y={19}>{ptr.oob ? `${ptr.name}=${ptr.index}` : ptr.name}</text>
          </g>
        ))}
      </g>
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Maps and sets: entries keyed by their key, diffed against the previous step
// ---------------------------------------------------------------------------

type Status = 'same' | 'added' | 'updated' | 'removed';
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

const mapEntries = (m: MapJson) => m.$map.filter((e): e is [Json, Json] => Array.isArray(e) && e.length === 2).map(([key, value]) => ({ key, value }));
const setEntries = (s: SetJson) => s.$set.filter((x) => x !== '…').map((key) => ({ key }));

const RH = 30; // row height

function MapView(p: { value: MapJson; prev?: MapJson; stepKey: number }) {
  const entries = diffEntries(mapEntries(p.value), p.prev && mapEntries(p.prev), !!p.value.unordered);
  if (entries.length === 0) return <span className="scalar mono muted">{'{ }'} empty</span>;
  const keyW = Math.max(44, ...entries.map((e) => textWidth(shorten(fmtCell(e.key), 24))));
  const valW = Math.max(44, ...entries.map((e) => textWidth(shorten(fmtCell(e.value ?? null)))));
  return (
    <svg className="viz map" width={keyW + valW + 2} height={entries.length * RH + 2}>
      {entries.map((e, i) => (
        <g key={e.id} className="slide" style={{ transform: `translate(1px, ${i * RH + 1}px)` }}>
          <g key={e.status === 'same' ? 'same' : `${e.status}-${p.stepKey}`} className={cls('row', e.status)}>
            <title>{`${fmt(e.key)} → ${fmt(e.value ?? null)}`}</title>
            <g className="key">
              <rect width={keyW} height={RH} />
              <text x={keyW / 2} y={RH / 2}>{shorten(fmtCell(e.key), 24)}</text>
            </g>
            <g className="val" transform={`translate(${keyW}, 0)`}>
              <rect width={valW} height={RH} />
              <text x={valW / 2} y={RH / 2}>{shorten(fmtCell(e.value ?? null))}</text>
            </g>
          </g>
        </g>
      ))}
    </svg>
  );
}

function SetView(p: { value: SetJson; prev?: SetJson; stepKey: number }) {
  const entries = diffEntries(setEntries(p.value), p.prev && setEntries(p.prev), !!p.value.unordered);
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
          <g key={e.status === 'same' ? 'same' : `${e.status}-${p.stepKey}`} className={cls('row', e.status)}>
            <title>{fmt(e.key)}</title>
            <rect width={e.w} height={CH} />
            <text x={e.w / 2} y={CH / 2}>{shorten(fmtCell(e.key), 24)}</text>
          </g>
        </g>
      ))}
    </svg>
  );
}
