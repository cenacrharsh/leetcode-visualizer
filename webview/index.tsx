import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Json, RunResult, ToExtension, ToWebview, TraceFrame, TraceStep, TraceVar } from '../src/types';
import './style.css';

interface Saved {
  code: string;
  input: string;
  expected: string;
}
interface VsCodeApi {
  postMessage(m: ToExtension): void;
  getState(): Saved | undefined;
  setState(s: Saved): void;
}
declare function acquireVsCodeApi(): VsCodeApi;
const vscode = acquireVsCodeApi();

const DEFAULT_CODE = `class Solution {
public:
    int search(vector<int>& nums, int target) {
        int lo = 0, hi = (int)nums.size() - 1;
        while (lo <= hi) {
            int mid = lo + (hi - lo) / 2;
            if (nums[mid] == target) return mid;
            else if (nums[mid] < target) lo = mid + 1;
            else hi = mid - 1;
        }
        return -1;
    }
};
`;
const DEFAULT_INPUT = 'nums = [-1,0,3,5,9,12], target = 9';
const DEFAULT_EXPECTED = '4';

type Speed = 'slow' | 'normal' | 'fast' | 'off';
const TRANSITION_MS: Record<Speed, number> = { slow: 700, normal: 350, fast: 150, off: 0 };
const PLAY_MS: Record<Speed, number> = { slow: 1400, normal: 700, fast: 300, off: 400 };

const cls = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(' ');
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

function App() {
  const saved = vscode.getState();
  const [code, setCode] = useState(saved?.code ?? DEFAULT_CODE);
  const [input, setInput] = useState(saved?.input ?? DEFAULT_INPUT);
  const [expected, setExpected] = useState(saved?.expected ?? DEFAULT_EXPECTED);
  const [editing, setEditing] = useState(true);
  const [running, setRunning] = useState(false);
  const [run, setRun] = useState<RunResult | null>(null);
  const [idx, setIdx] = useState(0);
  const [jumped, setJumped] = useState(false); // multi-step jumps snap instead of animating
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<Speed>('normal');
  const [pinned, setPinned] = useState<string[]>([]);
  const [hidden, setHidden] = useState<string[]>([]);

  useEffect(() => {
    vscode.setState({ code, input, expected });
  }, [code, input, expected]);

  useEffect(() => {
    const onMessage = (e: MessageEvent<ToWebview>) => {
      const m = e.data;
      if (m.type === 'running') setRunning(true);
      if (m.type === 'runResult') {
        setRunning(false);
        setRun(m.result);
        setIdx(0);
        setJumped(true);
        setPlaying(false);
        setEditing(false);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const total = run?.steps.length ?? 0;
  const goTo = useCallback(
    (next: (cur: number) => number) =>
      setIdx((cur) => {
        const target = clamp(next(cur), 0, Math.max(total - 1, 0));
        setJumped(Math.abs(target - cur) > 1);
        return target;
      }),
    [total],
  );

  useEffect(() => {
    if (!playing) return;
    if (idx >= total - 1) {
      setPlaying(false);
      return;
    }
    const t = setTimeout(() => goTo((c) => c + 1), PLAY_MS[speed]);
    return () => clearTimeout(t);
  }, [playing, idx, total, speed, goTo]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof Element && e.target.closest('textarea, input, select')) return;
      if (e.key === 'ArrowRight') goTo((c) => c + 1);
      else if (e.key === 'ArrowLeft') goTo((c) => c - 1);
      else if (e.key === 'Home') goTo(() => 0);
      else if (e.key === 'End') goTo(() => total - 1);
      else if (e.key === ' ') setPlaying((p) => !p);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [goTo, total]);

  const step = run?.steps[idx];
  const prev = idx > 0 ? run?.steps[idx - 1] : undefined;
  const startRun = () => vscode.postMessage({ type: 'run', code, input });

  return (
    <div className="app" style={{ ['--dur' as string]: `${jumped ? 0 : TRANSITION_MS[speed]}ms` }}>
      <header>
        <strong>LeetCode Visualizer</strong>
        <span className="muted">C++ · dry run</span>
        <span className="spacer" />
        <label className="muted">
          Animation{' '}
          <select value={speed} onChange={(e) => setSpeed(e.target.value as Speed)}>
            <option value="slow">slow</option>
            <option value="normal">normal</option>
            <option value="fast">fast</option>
            <option value="off">off</option>
          </select>
        </label>
        <button className="run primary" onClick={startRun} disabled={running}>
          {running ? 'Running…' : '▶ Run & Record'}
        </button>
      </header>

      <main>
        <section className="left">
          {editing ? (
            <Editor code={code} setCode={setCode} input={input} setInput={setInput} expected={expected} setExpected={setExpected} />
          ) : (
            <CodeView code={code} input={input} line={step?.line} errorLine={idx === total - 1 || total === 0 ? run?.error?.line : undefined} onEdit={() => setEditing(true)} />
          )}
        </section>
        <section className="right">
          <Canvas
            step={step}
            prev={prev}
            stepKey={idx}
            pointers={run?.pointers ?? {}}
            pinned={pinned}
            hidden={hidden}
            onPin={(n) => setPinned((p) => (p.includes(n) ? p.filter((x) => x !== n) : [...p, n]))}
            onHide={(n) => setHidden((h) => [...h, n])}
            onUnhide={(n) => setHidden((h) => h.filter((x) => x !== n))}
            hasRun={!!run}
          />
        </section>
      </main>

      <footer>
        {total > 0 && (
          <div className="controls">
            <button title="First step (Home)" onClick={() => goTo(() => 0)}>⏮</button>
            <button title="Previous step (←)" onClick={() => goTo((c) => c - 1)}>◀</button>
            <button title="Play / pause (Space)" onClick={() => setPlaying((p) => !p)}>{playing ? '❚❚' : '▷'}</button>
            <button title="Next step (→)" onClick={() => goTo((c) => c + 1)}>▶</button>
            <button title="Last step (End)" onClick={() => goTo(() => total - 1)}>⏭</button>
            <input type="range" min={0} max={total - 1} value={idx} onChange={(e) => goTo(() => Number(e.target.value))} />
            <span className="muted step-label">
              step {idx + 1} / {total} · line {step?.line}
            </span>
          </div>
        )}
        <Output run={run} expected={expected} />
      </footer>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Left pane
// ---------------------------------------------------------------------------

function Editor(p: { code: string; setCode(s: string): void; input: string; setInput(s: string): void; expected: string; setExpected(s: string): void }) {
  return (
    <div className="editor">
      <label>Solution (C++)</label>
      <textarea className="mono grow" value={p.code} onChange={(e) => p.setCode(e.target.value)} spellCheck={false} />
      <label>
        Input <span className="muted">e.g. nums = [2,7,11,15], target = 9 (or one value per line)</span>
      </label>
      <textarea className="mono" rows={3} value={p.input} onChange={(e) => p.setInput(e.target.value)} spellCheck={false} />
      <label>
        Expected output <span className="muted">(optional)</span>
      </label>
      <input className="mono" value={p.expected} onChange={(e) => p.setExpected(e.target.value)} spellCheck={false} />
    </div>
  );
}

function CodeView(p: { code: string; input: string; line?: number; errorLine?: number; onEdit(): void }) {
  const ref = useRef<HTMLPreElement>(null);
  useEffect(() => {
    ref.current?.querySelector('.current')?.scrollIntoView({ block: 'nearest' }); // returns a Promise in new Chromium: don't return it
  }, [p.line]);
  return (
    <div className="codeview">
      <div className="toolbar">
        <span className="muted mono ellipsis">input: {p.input}</span>
        <button onClick={p.onEdit}>✎ Edit</button>
      </div>
      <pre className="mono" ref={ref}>
        {p.code.split('\n').map((text, i) => (
          <div key={i} className={cls('line', i + 1 === p.line && 'current', i + 1 === p.errorLine && 'error')}>
            <span className="ln">{i + 1}</span>
            {text || ' '}
          </div>
        ))}
      </pre>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Canvas: call stack + variables
// ---------------------------------------------------------------------------

interface CanvasProps {
  step?: TraceStep;
  prev?: TraceStep;
  stepKey: number;
  pointers: Record<string, string[]>;
  pinned: string[];
  hidden: string[];
  onPin(n: string): void;
  onHide(n: string): void;
  onUnhide(n: string): void;
  hasRun: boolean;
}

function Canvas(p: CanvasProps) {
  if (!p.step) return <div className="empty muted">{p.hasRun ? 'No steps were recorded.' : 'Paste a solution and input, then press ▶ Run & Record.'}</div>;
  const depth = p.step.stack.length;
  return (
    <div className="canvas">
      {[...p.step.stack].reverse().map((frame, k) => {
        const level = depth - 1 - k;
        const prevFrame = p.prev?.stack[level]?.fn === frame.fn ? p.prev.stack[level] : undefined;
        return <FrameView key={level} frame={frame} prevFrame={prevFrame} active={k === 0} {...p} />;
      })}
      {p.hidden.length > 0 && (
        <div className="tray muted">
          Hidden:{' '}
          {p.hidden.map((n) => (
            <button key={n} className="chip" title="Show again" onClick={() => p.onUnhide(n)}>
              {n} ✕
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function FrameView(p: CanvasProps & { frame: TraceFrame; prevFrame?: TraceFrame; active: boolean }) {
  // Inner scopes can shadow names: the latest declaration wins.
  const latest = new Map<string, TraceVar>();
  p.frame.vars.forEach((v) => latest.set(v.n, v));
  const vars = [...latest.values()]
    .filter((v) => !p.hidden.includes(v.n))
    .sort((a, b) => rank(p.pinned, a.n) - rank(p.pinned, b.n));
  const prevVars = new Map(p.prevFrame?.vars.map((v) => [v.n, v]));
  return (
    <div className={cls('frame', p.active && 'active')}>
      <div className="frame-title mono">{p.frame.fn}()</div>
      {vars.length === 0 && <div className="muted small">no variables yet</div>}
      {vars.map((v) => (
        <div key={v.n} className="var">
          <div className="var-head">
            <span className="mono name">{v.n}</span>
            <span className="muted mono small">{v.t}</span>
            <span className="spacer" />
            <button className={cls('icon', p.pinned.includes(v.n) && 'on')} title="Pin to top" onClick={() => p.onPin(v.n)}>📌</button>
            <button className="icon" title="Hide" onClick={() => p.onHide(v.n)}>✕</button>
          </div>
          <ValueView v={v} prev={prevVars.get(v.n)} frame={p.frame} pointers={p.pointers} stepKey={p.stepKey} />
        </div>
      ))}
    </div>
  );
}

const rank = (pinned: string[], n: string) => (pinned.includes(n) ? pinned.indexOf(n) : pinned.length);

const isCells = (v: Json): v is (string | number | boolean | null)[] => Array.isArray(v) && v.every((x) => x === null || typeof x !== 'object');

function ValueView(p: { v: TraceVar; prev?: TraceVar; frame: TraceFrame; pointers: Record<string, string[]>; stepKey: number }) {
  const { v, prev } = p;
  const ptrs = pointerPositions(v.n, p.frame, p.pointers);
  if (isCells(v.v)) {
    return <ArrayView items={v.v} prev={prev && isCells(prev.v) ? prev.v : undefined} ptrs={ptrs} stepKey={p.stepKey} />;
  }
  if (typeof v.v === 'string' && /string/.test(v.t)) {
    return <ArrayView items={[...v.v]} prev={typeof prev?.v === 'string' ? [...prev.v] : undefined} ptrs={ptrs} stepKey={p.stepKey} />;
  }
  const changed = prev !== undefined && JSON.stringify(prev.v) !== JSON.stringify(v.v);
  return (
    <span key={changed ? `c${p.stepKey}` : 'same'} className={cls('scalar mono', changed && 'changed')}>
      {typeof v.v === 'object' && v.v !== null ? JSON.stringify(v.v) : fmt(v.v)}
    </span>
  );
}

const fmt = (x: Json) => (typeof x === 'string' ? JSON.stringify(x) : String(x));
const fmtCell = (x: Json) => (typeof x === 'string' ? (x === ' ' ? '␣' : x) : String(x));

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

// ---------------------------------------------------------------------------
// Array renderer (SVG). Pointers are keyed by name, so they slide between steps.
// ---------------------------------------------------------------------------

const CW = 44; // cell width
const CH = 34; // cell height
const IDX = 20; // index label row
const PTR = 26; // height of one pointer row

function ArrayView(p: { items: Json[]; prev?: Json[]; ptrs: Ptr[]; stepKey: number }) {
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
    <svg className="array" width={width} height={height}>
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
          <g key={ptr.name} className={cls('ptr', ptr.oob && 'oob')} style={{ transform: `translate(${ptr.slot * CW + CW / 2}px, ${CH + IDX + ptr.level * PTR}px)` }}>
            <path d="M0,0 L-6,8 L6,8 Z" />
            <text y={19}>{ptr.oob ? `${ptr.name}=${ptr.index}` : ptr.name}</text>
          </g>
        ))}
      </g>
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

const ERROR_LABEL: Record<string, string> = {
  parse: 'Could not read the code',
  input: 'Input problem',
  compile: 'Compile error',
  runtime: 'Runtime error',
  timeout: 'Time limit',
  internal: 'Internal error',
};

function sameAsExpected(result: Json | undefined, expected: string): boolean {
  try {
    return JSON.stringify(result) === JSON.stringify(JSON.parse(expected));
  } catch {
    return JSON.stringify(result).replace(/\s/g, '') === expected.replace(/\s/g, '');
  }
}

function Output({ run, expected }: { run: RunResult | null; expected: string }) {
  if (!run) return null;
  const verdict = run.hasResult && expected.trim() ? sameAsExpected(run.result, expected.trim()) : undefined;
  return (
    <div className="output">
      {run.error && (
        <div className="error-box">
          <strong>{ERROR_LABEL[run.error.kind]}</strong>
          {run.error.line ? <span className="muted"> · line {run.error.line}</span> : null}
          <pre className="mono">{run.error.message}</pre>
        </div>
      )}
      {run.truncated && <div className="warn">Trace stopped at the step limit ({run.steps.length} steps). Use a smaller input, or raise the "leetcodeViz.stepCap" setting.</div>}
      {run.hasResult && (
        <div className="result mono">
          Output: <strong>{JSON.stringify(run.result)}</strong>
          {verdict === true && <span className="ok"> ✅ matches expected</span>}
          {verdict === false && <span className="bad"> ❌ expected {expected.trim()}</span>}
        </div>
      )}
      {run.stdout && (
        <details>
          <summary className="muted">stdout</summary>
          <pre className="mono">{run.stdout}</pre>
        </details>
      )}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
