// The AI panel ("Ask Claude"): free questions, narrations of a step / loop iteration / call, and error explanations.
// The key stays in the extension: this panel only learns whether one is set, and gets the reply text that passed
// the spoiler guard. `[step N]` in a reply is a link that jumps to that step.
import { useEffect, useState } from 'react';
import { HIDDEN_MARKER } from '../src/spoilerGuard';
import { scopeRange } from '../src/slicer';
import type { AiRequest, LoopInfo, Scope, ToExtension, ToWebview, TraceStep } from '../src/types';
import { cls } from './renderers';

interface AiReply {
  id: number;
  title: string;
  caseIdx?: number; // the case its [step N] links point into
  text: string;
  done?: Extract<ToWebview, { type: 'aiDone' }>;
  error?: string;
  needsKey?: boolean;
}

export function useAi(post: (m: ToExtension) => void) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<{ hasKey: boolean; model: string }>();
  const [reply, setReply] = useState<AiReply>();

  useEffect(() => {
    const onMessage = (e: MessageEvent<ToWebview>) => {
      const m = e.data;
      if (m.type === 'aiStatus') setStatus({ hasKey: m.hasKey, model: m.model });
      else if (m.type === 'aiDelta') setReply((r) => (r?.id === m.id ? { ...r, text: r.text + m.text } : r));
      else if (m.type === 'aiDone') setReply((r) => (r?.id === m.id ? { ...r, done: m } : r));
      else if (m.type === 'aiError') setReply((r) => (r?.id === m.id ? { ...r, error: m.message, needsKey: m.needsKey } : r));
    };
    window.addEventListener('message', onMessage);
    post({ type: 'aiStatus' });
    return () => window.removeEventListener('message', onMessage);
  }, [post]);

  const busy = !!reply && !reply.done && !reply.error;
  return {
    open,
    setOpen,
    status,
    reply,
    busy,
    send(req: AiRequest, title: string, caseIdx?: number) {
      const id = Date.now();
      setReply({ id, title, caseIdx, text: '' });
      setOpen(true);
      post({ type: 'aiRequest', id, req });
    },
    cancel: () => reply && post({ type: 'aiCancel', id: reply.id }),
    setKey: () => post({ type: 'aiSetKey' }),
  };
}

export type Ai = ReturnType<typeof useAi>;

/** What the panel is showing: a case of a run, at a step. */
export interface Viewing {
  caseIdx: number;
  step: number;
  steps: TraceStep[];
  loops?: LoopInfo[];
  expected?: string;
}

const SCOPES: { scope: Scope; label: string }[] = [
  { scope: 'step', label: 'this step' },
  { scope: 'iteration', label: 'this iteration' },
  { scope: 'call', label: 'this call' },
];

export function AiPanel(p: { ai: Ai; code: string; input?: string; viewing?: Viewing; onJump(caseIdx: number, step: number): void }) {
  const { ai, viewing: v } = p;
  const [question, setQuestion] = useState('');
  const { reply, status } = ai;
  const d = reply?.done;
  const ask = () =>
    ai.send({ kind: 'ask', question, code: p.code, input: p.input, caseIdx: v?.caseIdx, step: v?.step, expected: v?.expected }, question, v?.caseIdx);

  return (
    <div className="ai">
      <div className="ai-head">
        <button className="ai-toggle" onClick={() => ai.setOpen((o) => !o)}>
          {ai.open ? '▾' : '▸'} Ask Claude
        </button>
        {v && (
          <span className="ai-narrate">
            <span className="muted small">Narrate:</span>
            {SCOPES.map(({ scope, label }) => {
              const range = scopeRange(v.steps, v.loops, v.step, scope);
              return (
                <button
                  key={scope}
                  className="small"
                  disabled={!range || ai.busy}
                  title={range ? `${range.label}: steps ${range.from + 1}–${range.to + 1}` : 'This step is not inside a loop'}
                  onClick={() =>
                    range &&
                    ai.send(
                      { kind: 'narrate', scope, caseIdx: v.caseIdx, step: v.step, expected: v.expected },
                      `Narrating ${range.label} · steps ${range.from + 1}–${range.to + 1}`,
                      v.caseIdx,
                    )
                  }
                >
                  {label}
                </button>
              );
            })}
          </span>
        )}
        <span className="spacer" />
        {status && <span className="muted small mono">{status.model}</span>}
        {status && !status.hasKey && (
          <button className="small" onClick={ai.setKey}>
            Set API key
          </button>
        )}
      </div>
      {ai.open && (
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
              if (question.trim() && !ai.busy) ask();
            }}
          >
            <input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Ask about your code or this step, e.g. why does hi never move?" />
            <button className="primary" type="submit" disabled={!question.trim() || ai.busy}>
              Ask
            </button>
            {ai.busy && (
              <button type="button" onClick={ai.cancel}>
                Stop
              </button>
            )}
          </form>
          {reply && (
            <div className="ai-reply">
              <div className="ai-title muted small">{reply.title}</div>
              {reply.text ? (
                <ReplyText text={reply.text} steps={reply.caseIdx !== undefined && reply.caseIdx === v?.caseIdx ? v.steps.length : undefined} onJump={(s) => p.onJump(reply.caseIdx!, s)} />
              ) : (
                ai.busy && <span className="muted">Claude is thinking…</span>
              )}
              {reply.error && (
                <div className="error-box">
                  <strong>Claude:</strong> {reply.error}{' '}
                  {reply.needsKey && (
                    <button className="small" onClick={ai.setKey}>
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

const INLINE = /(\[steps? \d+(?:\s*[–-]\s*\d+)?\]|`[^`]+`|\*\*[^*]+\*\*)/;

/**
 * Reply text with `code` spans, **bold**, and [step N] / [steps N–M] links (to step N) when `steps` (the case's
 * step count) says the step exists. The spoiler guard's marker is styled as a note.
 */
function ReplyText(p: { text: string; steps?: number; onJump(step: number): void }) {
  const inline = (s: string) =>
    s.split(INLINE).map((part, i) => {
      const ref = /^\[steps? (\d+)/.exec(part);
      const n = ref ? Number(ref[1]) : 0;
      if (ref && p.steps && n >= 1 && n <= p.steps) {
        return (
          <button key={i} className="step-link" title={`Jump to step ${n}`} onClick={() => p.onJump(n - 1)}>
            {part.slice(1, -1)}
          </button>
        );
      }
      if (part.length > 2 && part.startsWith('`') && part.endsWith('`')) return <code key={i}>{part.slice(1, -1)}</code>;
      if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>;
      return part;
    });
  return (
    <>
      {p.text.split('\n').map((line, i) => (
        <div key={i} className={cls(line === HIDDEN_MARKER && 'ai-hidden')}>
          {line ? inline(line) : ' '}
        </div>
      ))}
    </>
  );
}
