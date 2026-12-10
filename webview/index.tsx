import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { CaseResult, Json, RunResult, ToExtension, ToWebview, TraceFrame, TraceStep, TraceVar, VizHints } from '../src/types';
import { buildCallTree, cls, clamp, firstVisits, fmtCell, frameSummary, hasListNodes, hasTreeNodes, HeapContext, layoutLists, ListView, pointerVars, RecursionTreeView, SegInfoContext, segTreeInfo, TreeView, ValueView } from './renderers';
import { buildGraph, GraphView } from './graph';
import { hasStructNodes, StructNodesView, structTitle } from './structures';
import { HIDDEN_MARKER } from '../src/spoilerGuard';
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

// The starter example shows off the newest phase's views. Update it at the end of every phase.
// Phase 11: a custom struct (TrieNode) drawn as a trie: letters on the links, end-of-word nodes ringed, `node` walking down.
const DEFAULT_CODE = `struct TrieNode {
    TrieNode* children[26] = {};
    bool isEnd = false;
};

class Trie {
    TrieNode* root;
public:
    Trie() { root = new TrieNode(); }
    void insert(string word) {
        TrieNode* node = root;
        for (char c : word) {
            int i = c - 'a';
            if (!node->children[i]) node->children[i] = new TrieNode();
            node = node->children[i];
        }
        node->isEnd = true;
    }
    bool search(string word) {
        TrieNode* node = walk(word);
        return node && node->isEnd;
    }
    bool startsWith(string prefix) { return walk(prefix) != nullptr; }
private:
    TrieNode* walk(const string& s) {
        TrieNode* node = root;
        for (char c : s) {
            node = node->children[c - 'a'];
            if (!node) return nullptr;
        }
        return node;
    }
};
`;
const DEFAULT_INPUT =
  '["Trie","insert","search","search","startsWith","insert","search"]\n[[],["apple"],["apple"],["app"],["app"],["app"],["app"]]\n' +
  '["Trie","insert","insert","insert","search","startsWith","search"]\n[[],["cat"],["car"],["dog"],["car"],["ca"],["ca"]]';
const DEFAULT_EXPECTED = '[null,null,true,false,true,null,true]\n[null,null,null,null,true,true,false]';

type Speed = 'slow' | 'normal' | 'fast' | 'off';
const TRANSITION_MS: Record<Speed, number> = { slow: 700, normal: 350, fast: 150, off: 0 };
const PLAY_MS: Record<Speed, number> = { slow: 1400, normal: 700, fast: 300, off: 400 };

// ---------------------------------------------------------------------------
// Verdicts
// ---------------------------------------------------------------------------

type Verdict = 'pass' | 'fail' | 'error' | 'unknown';

const expectedLines = (expected: string) => expected.split('\n').map((l) => l.replace(/^\s*Output:\s*/i, '').trim()).filter(Boolean);

function sameAsExpected(result: Json | undefined, expected: string): boolean {
  try {
    return JSON.stringify(result) === JSON.stringify(JSON.parse(expected));
  } catch {
    return JSON.stringify(result).replace(/\s/g, '') === expected.replace(/\s/g, '');
  }
}

function verdict(c: CaseResult, expected: string | undefined): Verdict {
  if (c.error || c.truncated) return 'error';
  if (!c.hasResult || expected === undefined) return 'unknown';
  return sameAsExpected(c.result, expected) ? 'pass' : 'fail';
}

const VERDICT_ICON: Record<Verdict, string> = { pass: '✅', fail: '❌', error: '⚠️', unknown: '•' };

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
  const [caseIdx, setCaseIdx] = useState(0);
  const [idx, setIdx] = useState(0);
  const [jumped, setJumped] = useState(false); // multi-step jumps snap instead of animating
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<Speed>('normal');
  const [pinned, setPinned] = useState<string[]>([]);
  const [hidden, setHidden] = useState<string[]>([]);

  useEffect(() => {
    vscode.setState({ code, input, expected });
  }, [code, input, expected]);

  // The latest expected text, read when a result arrives (the message listener is registered once).
  const expectedRef = useRef(expected);
  expectedRef.current = expected;

  useEffect(() => {
    const onMessage = (e: MessageEvent<ToWebview>) => {
      const m = e.data;
      if (m.type === 'running') setRunning(true);
      if (m.type === 'runResult') {
        const exp = expectedLines(expectedRef.current);
        const firstBad = m.result.cases.findIndex((c, i) => ['fail', 'error'].includes(verdict(c, exp[i])));
        setRunning(false);
        setRun(m.result);
        setCaseIdx(Math.max(firstBad, 0)); // open the first failing case: that's what you want to debug
        setIdx(0);
        setJumped(true);
        setPlaying(false);
        setEditing(false);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const current = run?.cases[caseIdx];
  const total = current?.steps.length ?? 0;
  const goTo = useCallback(
    (next: (cur: number) => number) =>
      setIdx((cur) => {
        const target = clamp(next(cur), 0, Math.max(total - 1, 0));
        setJumped(Math.abs(target - cur) > 1);
        return target;
      }),
    [total],
  );

  const selectCase = (k: number) => {
    setCaseIdx(k);
    setIdx(0);
    setJumped(true);
    setPlaying(false);
  };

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

  const step = current?.steps[idx];
  const prev = idx > 0 ? current?.steps[idx - 1] : undefined;
  const exp = expectedLines(expected);
  const atEnd = idx === total - 1 || total === 0;
  const errorLine = run?.error?.line ?? (atEnd ? current?.error?.line : undefined);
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
            <CodeView code={code} input={current?.input ?? input} line={step?.line} errorLine={errorLine} onEdit={() => setEditing(true)} />
          )}
        </section>
        <section className="right">
          <Canvas
            step={step}
            prev={prev}
            stepKey={idx}
            steps={current?.steps ?? []}
            crashed={!!current?.error && atEnd}
            hints={run?.hints ?? { pointers: {}, cursors: {}, windows: {}, kinds: {}, stores: {} }}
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
        {run && run.cases.length > 1 && (
          <div className="cases">
            <span className="muted">Test cases:</span>
            {run.cases.map((c, k) => (
              <button key={k} className={cls('case', k === caseIdx && 'selected')} title={c.input} onClick={() => selectCase(k)}>
                {VERDICT_ICON[verdict(c, exp[k])]} Case {k + 1}
              </button>
            ))}
          </div>
        )}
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
        <Output run={run} current={current} expected={exp[caseIdx]} />
        <AiPanel code={code} input={current?.input ?? input} line={step?.line} />
      </footer>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Ask Claude (AI-0): the key stays in the extension; this panel only sees whether one is set, and the reply
// text that passed the spoiler guard.
// ---------------------------------------------------------------------------

interface AiReply {
  id: number;
  question: string;
  text: string;
  done?: Extract<ToWebview, { type: 'aiDone' }>;
  error?: string;
  needsKey?: boolean;
}

function AiPanel(p: { code: string; input?: string; line?: number }) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<{ hasKey: boolean; model: string }>();
  const [question, setQuestion] = useState('');
  const [reply, setReply] = useState<AiReply>();
  const busy = !!reply && !reply.done && !reply.error;

  useEffect(() => {
    const onMessage = (e: MessageEvent<ToWebview>) => {
      const m = e.data;
      if (m.type === 'aiStatus') setStatus({ hasKey: m.hasKey, model: m.model });
      else if (m.type === 'aiDelta') setReply((r) => (r?.id === m.id ? { ...r, text: r.text + m.text } : r));
      else if (m.type === 'aiDone') setReply((r) => (r?.id === m.id ? { ...r, done: m } : r));
      else if (m.type === 'aiError') setReply((r) => (r?.id === m.id ? { ...r, error: m.message, needsKey: m.needsKey } : r));
    };
    window.addEventListener('message', onMessage);
    vscode.postMessage({ type: 'aiStatus' });
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const send = () => {
    const id = Date.now();
    setReply({ id, question, text: '' });
    vscode.postMessage({ type: 'aiAsk', id, question, code: p.code, input: p.input, line: p.line });
  };
  const setKey = () => vscode.postMessage({ type: 'aiSetKey' });
  const d = reply?.done;

  return (
    <div className="ai">
      <div className="ai-head">
        <button className="ai-toggle" onClick={() => setOpen((o) => !o)}>
          {open ? '▾' : '▸'} Ask Claude
        </button>
        {status && <span className="muted small mono">{status.model}</span>}
        {status && !status.hasKey && (
          <button className="small" onClick={setKey}>
            Set API key
          </button>
        )}
      </div>
      {open && (
        <>
          {status && !status.hasKey && (
            <div className="muted small">
              Claude runs on your own Anthropic API key. It's kept in your OS keychain, never in settings or in this panel. Each request is capped (setting <span className="mono">leetcodeViz.ai.maxTokens</span>).
            </div>
          )}
          <form
            className="ai-ask"
            onSubmit={(e) => {
              e.preventDefault();
              if (question.trim() && !busy) send();
            }}
          >
            <input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Ask about your code or this step, e.g. why does hi never move?" />
            <button className="primary" type="submit" disabled={!question.trim() || busy}>
              Ask
            </button>
            {busy && (
              <button type="button" onClick={() => vscode.postMessage({ type: 'aiCancel', id: reply!.id })}>
                Stop
              </button>
            )}
          </form>
          {reply && (
            <div className="ai-reply">
              {reply.text ? <ReplyText text={reply.text} /> : busy && <span className="muted">Claude is thinking…</span>}
              {reply.error && (
                <div className="error-box">
                  <strong>Claude:</strong> {reply.error}{' '}
                  {reply.needsKey && (
                    <button className="small" onClick={setKey}>
                      Set API key
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          {d && (
            <div className="muted small mono">
              {[
                d.cost !== undefined && `≈ $${d.cost.toFixed(4)}`,
                d.inputTokens !== undefined && `${d.inputTokens.toLocaleString()} tokens in / ${d.outputTokens?.toLocaleString()} out`,
                d.model,
                d.hidden > 0 && `${d.hidden} code block${d.hidden > 1 ? 's' : ''} hidden`,
                d.stop,
              ]
                .filter(Boolean)
                .join(' · ')}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Reply text with `code` spans and **bold**; the spoiler guard's marker is styled as a note. */
function ReplyText({ text }: { text: string }) {
  const inline = (s: string) =>
    s.split(/(`[^`]+`|\*\*[^*]+\*\*)/).map((part, i) =>
      part.length > 2 && part.startsWith('`') && part.endsWith('`') ? (
        <code key={i}>{part.slice(1, -1)}</code>
      ) : part.length > 4 && part.startsWith('**') && part.endsWith('**') ? (
        <strong key={i}>{part.slice(2, -2)}</strong>
      ) : (
        part
      ),
    );
  return (
    <>
      {text.split('\n').map((line, i) => (
        <div key={i} className={cls(line === HIDDEN_MARKER && 'ai-hidden')}>
          {line ? inline(line) : ' '}
        </div>
      ))}
    </>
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
        Input <span className="muted">one test case per line: nums = [2,7,11,15], target = 9 (or LeetCode's one value per line)</span>
      </label>
      <textarea className="mono" rows={4} value={p.input} onChange={(e) => p.setInput(e.target.value)} spellCheck={false} />
      <label>
        Expected output <span className="muted">(optional, one line per test case)</span>
      </label>
      <textarea className="mono" rows={3} value={p.expected} onChange={(e) => p.setExpected(e.target.value)} spellCheck={false} />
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
        <span className="muted mono ellipsis" title={p.input}>
          input: {p.input.replace(/\n/g, ', ')}
        </span>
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
  steps: TraceStep[]; // the whole case (linked-list layout is computed once per case)
  stepKey: number;
  crashed: boolean; // this step is where the run crashed: out-of-bounds indexes are shown as errors
  hints: VizHints;
  pinned: string[];
  hidden: string[];
  onPin(n: string): void;
  onHide(n: string): void;
  onUnhide(n: string): void;
  hasRun: boolean;
}

function Canvas(p: CanvasProps) {
  const layout = useMemo(() => layoutLists(p.steps), [p.steps]);
  const visits = useMemo(() => firstVisits(p.steps), [p.steps]);
  const calls = useMemo(() => buildCallTree(p.steps, p.hints), [p.steps, p.hints]);
  const graph = useMemo(() => buildGraph(p.steps), [p.steps]);
  const segInfo = useMemo(() => segTreeInfo(p.steps, p.hints), [p.steps, p.hints]);
  const [expanded, setExpanded] = useState<number[]>([]); // outer frames the user opened
  if (!p.step) return <div className="empty muted">{p.hasRun ? 'No steps were recorded.' : 'Paste a solution and input, then press ▶ Run & Record.'}</div>;
  const step = p.step;
  const depth = step.stack.length;
  const active = step.stack.at(-1);
  const showList = hasListNodes(step.heap) || pointerVars(active, 'list', step.heap).length > 0;
  const showTree = hasTreeNodes(step.heap) || pointerVars(active, 'tree', step.heap).length > 0;
  const showStructs = hasStructNodes(step.heap) || pointerVars(active, 'struct', step.heap).length > 0;
  const toggle = (level: number) => setExpanded((e) => (e.includes(level) ? e.filter((x) => x !== level) : [...e, level]));
  return (
    <HeapContext.Provider value={step.heap}>
      <SegInfoContext.Provider value={segInfo}>
      <div className="canvas">
        {depth > 1 && (
          <div className="callstack mono small">
            <span className="muted">call stack:</span>
            {step.stack.map((f, level) => (
              <button key={level} className={cls('chip', level === depth - 1 && 'selected')} title="Show / hide this call's variables" onClick={() => toggle(level)}>
                {f.fn}({frameSummary(f, step.heap)})
              </button>
            ))}
          </div>
        )}
        {graph &&
          (graph.kind === 'heap' ? Object.values(step.heap ?? {}).some((n) => 'neighbors' in n) : step.stack.some((f) => f.vars.some((v) => v.n === graph.source))) && (
            <div className="frame active heap-section">
              <div className="frame-title mono">graph{graph.source ? ` (from ${graph.source})` : ''}</div>
              <GraphView graph={graph} step={step} hints={p.hints} stepKey={p.stepKey} />
            </div>
          )}
        {calls.recursive && (
          <div className="frame active heap-section">
            <div className="frame-title mono">recursion tree</div>
            <RecursionTreeView tree={calls} step={step} stepKey={p.stepKey} />
          </div>
        )}
        {showTree && (
          <div className="frame active heap-section">
            <div className="frame-title mono">binary tree</div>
            <TreeView step={step} prev={p.prev} hidden={p.hidden} stepKey={p.stepKey} visits={visits} />
          </div>
        )}
        {showStructs && (
          <div className="frame active heap-section">
            <div className="frame-title mono">{structTitle(step.heap)}</div>
            <StructNodesView step={step} prev={p.prev} hidden={p.hidden} stepKey={p.stepKey} />
          </div>
        )}
        {showList && (
          <div className="frame active heap-section">
            <div className="frame-title mono">linked list</div>
            <ListView layout={layout} step={step} prev={p.prev} frame={active} hidden={p.hidden} stepKey={p.stepKey} />
          </div>
        )}
        {[...step.stack].reverse().map((frame, k) => {
          const level = depth - 1 - k;
          const prevFrame = p.prev?.stack[level]?.fn === frame.fn ? p.prev.stack[level] : undefined;
          // Only the innermost call is open by default: deep recursion would otherwise repeat everything per frame.
          return k === 0 || expanded.includes(level) ? (
            <FrameView key={level} frame={frame} prevFrame={prevFrame} active={k === 0} {...p} />
          ) : (
            <button key={level} className="frame collapsed mono" title="Show this call's variables" onClick={() => toggle(level)}>
              ▸ {frame.fn}({frameSummary(frame, step.heap)})
            </button>
          );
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
      </SegInfoContext.Provider>
    </HeapContext.Provider>
  );
}

function FrameView(p: CanvasProps & { frame: TraceFrame; prevFrame?: TraceFrame; active: boolean }) {
  // Inner scopes can shadow names: the latest declaration wins.
  const latest = new Map<string, TraceVar>();
  p.frame.vars.forEach((v) => latest.set(v.n, v));
  const vars = [...latest.values()]
    .filter((v) => !p.hidden.includes(v.n) && !(v.t === 'auto&&' && v.v === '‹unprintable›')) // a generic lambda's `self`
    .sort((a, b) => rank(p.pinned, a.n) - rank(p.pinned, b.n));
  const prevVars = new Map(p.prevFrame?.vars.map((v) => [v.n, v]));
  return (
    <div className={cls('frame', p.active && 'active')}>
      <div className="frame-title mono">
        {p.frame.fn}()
        {p.active && p.step && 'ret' in p.step && <span className="ret-badge"> ↩ returns {fmtCell(p.step.ret ?? null, p.step.heap)}</span>}
      </div>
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
          <ValueView v={v} prev={prevVars.get(v.n)} frame={p.frame} prevFrame={p.prevFrame} heap={p.step?.heap} reads={p.active ? p.step?.acc?.filter(([n]) => n === v.n).map(([, k]) => k) : undefined} stack={p.step?.stack} hints={p.hints} stepKey={p.stepKey} crashed={p.crashed && p.active} />
        </div>
      ))}
    </div>
  );
}

const rank = (pinned: string[], n: string) => (pinned.includes(n) ? pinned.indexOf(n) : pinned.length);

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

function Output({ run, current, expected }: { run: RunResult | null; current?: CaseResult; expected?: string }) {
  if (!run) return null;
  const error = run.error ?? current?.error;
  const v = current ? verdict(current, expected) : undefined;
  return (
    <div className="output">
      {error && (
        <div className="error-box">
          <strong>{ERROR_LABEL[error.kind]}</strong>
          {error.line ? <span className="muted"> · line {error.line}</span> : null}
          <pre className="mono">{error.message}</pre>
        </div>
      )}
      {current?.truncated && (
        <div className="warn">Trace stopped at the step limit ({current.steps.length} steps). Use a smaller input, or raise the "leetcodeViz.stepCap" setting.</div>
      )}
      {current?.hasResult && (
        <div className="result mono">
          Output: <strong>{JSON.stringify(current.result)}</strong>
          {v === 'pass' && <span className="ok"> ✅ matches expected</span>}
          {v === 'fail' && <span className="bad"> ❌ expected {expected}</span>}
        </div>
      )}
      {current?.stdout && (
        <details>
          <summary className="muted">stdout</summary>
          <pre className="mono">{current.stdout}</pre>
        </details>
      )}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
