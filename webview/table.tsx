// The dry-run table (BRAINSTORM §6.4): the paper dry run, one column per variable. Rows are the current call's
// steps, or one per pass of a loop (the state each time its header is reached). Values that changed since the
// row above are highlighted; click a row to jump to its step.
import { useEffect, useRef, useState } from 'react';
import { fmt, loopAt } from '../src/slicer';
import type { Json, LoopInfo, TraceStep } from '../src/types';
import { cls, shorten } from './renderers';

const MAX_ROWS = 400; // around the current row
const SPLIT_MAX = 16; // arrays up to this long get a column per cell that changes

interface Column {
  label: string;
  get(vals: Map<string, Json>): Json | undefined;
}

const simple = (x: Json) => x === null || typeof x !== 'object' || typeof (x as { $ptr?: unknown }).$ptr === 'string';

/**
 * Columns for the rows' values: a variable that never changes goes to the "unchanged" line instead; a short array
 * of simple values gets one column per cell that changes (`dp[3]`), so the changing cell is visible; others, one column.
 * Simple variables (loop indexes, sums) come first, as on paper; then the cells and the containers.
 */
function columnsFor(names: string[], rowVals: Map<string, Json>[]): { columns: Column[]; constants: [string, Json][] } {
  const scalars: Column[] = [];
  const columns: Column[] = [];
  const constants: [string, Json][] = [];
  for (const name of names) {
    const seen = rowVals.filter((m) => m.has(name)).map((m) => m.get(name)!);
    const texts = new Set(seen.map((v) => JSON.stringify(v)));
    if (texts.size <= 1 && seen.length === rowVals.length) {
      constants.push([name, seen[0]]);
      continue;
    }
    const arrays = seen.filter(Array.isArray) as Json[][];
    if (arrays.length === seen.length && arrays.every((a) => a.length <= SPLIT_MAX && a.every(simple))) {
      const len = Math.max(0, ...arrays.map((a) => a.length));
      for (let i = 0; i < len; i++) {
        const cell = (m: Map<string, Json>) => {
          const a = m.get(name);
          return Array.isArray(a) && i < a.length ? a[i] : undefined;
        };
        if (new Set(rowVals.map((m) => JSON.stringify(cell(m)))).size > 1) columns.push({ label: `${name}[${i}]`, get: cell });
      }
      continue;
    }
    (seen.every(simple) ? scalars : columns).push({ label: name, get: (m) => m.get(name) });
  }
  return { columns: [...scalars, ...columns], constants };
}

type Rows = 'auto' | 'steps' | number; // a number: iterations of the loop with that header line

export function DryRunTable(p: { steps: TraceStep[]; loops?: LoopInfo[]; idx: number; hidden: string[]; onJump(step: number): void }) {
  const [choice, setChoice] = useState<Rows>('auto');
  const scroller = useRef<HTMLDivElement>(null);
  const cur = p.steps[p.idx];
  const callId = cur?.stack.at(-1)?.id;
  const fn = cur?.stack.at(-1)?.fn ?? '';
  const own = (i: number) => p.steps[i].stack.at(-1)?.id === callId;
  const ownSteps = p.steps.map((_, i) => i).filter(own);
  // loops this call actually runs (their header is reached in it)
  const loops = (p.loops ?? []).filter((l) => ownSteps.some((i) => p.steps[i].line === l.header)).sort((a, b) => a.header - b.header);
  const auto = loopAt(loops, cur?.line ?? 0)?.header;
  const header = choice === 'auto' ? auto : choice === 'steps' ? undefined : choice;
  const rows = header === undefined ? ownSteps : ownSteps.filter((i) => p.steps[i].line === header);

  // the row the current step belongs to: the last one at or before it
  let current = -1;
  rows.forEach((s, r) => s <= p.idx && (current = r));
  const first = Math.max(0, Math.min(current - MAX_ROWS / 2, rows.length - MAX_ROWS));
  const shown = rows.slice(first, first + MAX_ROWS);

  // the call's variables in the order they appear (inner scopes can shadow: the latest wins)
  const names: string[] = [];
  const valuesAt = (i: number) => new Map(p.steps[i].stack.at(-1)!.vars.map((v) => [v.n, v.v]));
  for (const i of rows) for (const v of p.steps[i].stack.at(-1)!.vars) if (!names.includes(v.n) && !p.hidden.includes(v.n)) names.push(v.n);
  const { columns, constants } = columnsFor(names, rows.map(valuesAt));

  useEffect(() => {
    const el = scroller.current;
    const row = el?.querySelector<HTMLElement>('tr.current');
    if (el && row) el.scrollTop = row.offsetTop - el.clientHeight / 2; // scroll the table only, not the page
  }, [p.idx, header]);

  if (!cur) return <div className="empty muted">No steps.</div>;
  return (
    <div className="dry-run">
      <div className="dry-run-head">
        <span className="mono">{fn}()</span>
        <label className="muted">
          Rows{' '}
          <select value={String(choice)} onChange={(e) => setChoice(e.target.value === 'auto' || e.target.value === 'steps' ? e.target.value : Number(e.target.value))}>
            <option value="auto">{auto ? `auto: each pass of the loop on line ${auto}` : 'auto: every step'}</option>
            <option value="steps">every step</option>
            {loops.map((l) => (
              <option key={l.header} value={l.header}>
                each pass of the loop on line {l.header}
              </option>
            ))}
          </select>
        </label>
        <span className="muted small">
          {rows.length} row{rows.length === 1 ? '' : 's'}
          {rows.length > MAX_ROWS ? ` (showing ${MAX_ROWS} around the current one)` : ''} · click a row to jump to it
        </span>
      </div>
      {constants.length > 0 && (
        <div className="muted small mono">
          unchanged: {constants.map(([n, v]) => `${n} = ${shorten(fmt(v, cur.heap), 40)}`).join(' · ')}
        </div>
      )}
      <div className="dry-run-scroll" ref={scroller}>
        <table className="mono">
          <thead>
            <tr>
              <th>{header === undefined ? 'step' : 'pass'}</th>
              <th>line</th>
              {columns.map((c) => (
                <th key={c.label}>{c.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((s, k) => {
              const r = first + k;
              const vals = valuesAt(s);
              const before = r > 0 ? valuesAt(rows[r - 1]) : undefined;
              return (
                <tr key={s} className={cls(r === current && 'current')} onClick={() => p.onJump(s)} title={`Jump to step ${s + 1}`}>
                  <td className="muted">{header === undefined ? s + 1 : `${r + 1} (step ${s + 1})`}</td>
                  <td className="muted">{p.steps[s].line}</td>
                  {columns.map((c) => {
                    const value = c.get(vals);
                    if (value === undefined) return <td key={c.label} />;
                    const text = fmt(value, p.steps[s].heap);
                    const changed = before !== undefined && JSON.stringify(c.get(before)) !== JSON.stringify(value);
                    return (
                      <td key={c.label} className={cls(changed && 'changed')} title={text.length > 28 ? text : undefined}>
                        {shorten(text, 28)}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
