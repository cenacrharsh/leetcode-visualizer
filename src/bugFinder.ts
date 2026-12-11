// "Find my bug" (BRAINSTORM §7.2 feature 3): where the run first goes wrong, why, and a hint, never code.
// No VS Code imports: the extension and `npm run bug-eval` both use it.
//
// - Short runs (up to 150 steps): one request with the whole step log.
// - Long runs: bisecting. Request 1 sees 40 checkpoints and picks a range (up to 60 steps); request 2 gets that
//   range step by step. Both stay under the per-request token cap.
// The answer is structured (a JSON schema with no field for code), checked against the trace (the step must be on
// the line it names), and its text goes through the spoiler guard.
import { jsonClaude, type ClaudeResult } from './claude';
import { bugFindPrompt, bugLocatePrompt, failureOf } from './prompts';
import { SpoilerGuard } from './spoilerGuard';
import type { BugReport, CaseResult } from './types';

export const DIRECT_MAX = 150;
const ZOOM_MAX = 80;

const REPORT_SCHEMA = {
  type: 'object',
  properties: {
    step: { type: 'integer' },
    line: { type: 'integer' },
    variable: { type: 'string' },
    why: { type: 'string' },
    hint: { type: 'string' },
  },
  required: ['step', 'line', 'variable', 'why', 'hint'],
  additionalProperties: false,
};

const RANGE_SCHEMA = {
  type: 'object',
  properties: { from: { type: 'integer' }, to: { type: 'integer' }, reason: { type: 'string' } },
  required: ['from', 'to', 'reason'],
  additionalProperties: false,
};

export interface FindBugOptions {
  apiKey?: string;
  model: string;
  maxTokens: number;
  code: string;
  c: CaseResult;
  expected?: string;
  onProgress(text: string): void;
  onStart?(abort: () => void): void;
}

export interface FindBugResult {
  report?: BugReport;
  problem?: string; // why there is no report
  calls: ClaudeResult[];
  range?: [number, number]; // 1-based steps the detailed request saw
  stepMoved?: boolean; // the cited step wasn't on the cited line: moved to the nearest step that is
}

/** Text through the spoiler guard (code becomes the "code hidden" note). */
function guarded(text: string): { text: string; hidden: number } {
  const g = new SpoilerGuard();
  const out = g.push(text) + g.flush();
  return { text: out, hidden: g.hiddenBlocks };
}

/** The range to examine in detail, from the locator's pick: inside the run, at least 10 steps, at most ZOOM_MAX. */
function zoomRange(from: number, to: number, n: number): [number, number] {
  let a = Math.max(0, Math.min(from, to) - 1);
  let b = Math.min(n - 1, Math.max(from, to) - 1);
  if (b - a < 10) b = Math.min(n - 1, a + 10);
  if (b - a + 1 > ZOOM_MAX) b = a + ZOOM_MAX - 1;
  b = Math.min(n - 1, b + 3); // a few steps of what follows
  return [a, b];
}

export async function findBug(o: FindBugOptions): Promise<FindBugResult> {
  const { c } = o;
  const failure = failureOf(c, o.expected);
  if (!failure) return { calls: [], problem: o.expected === undefined ? 'Add the expected output first: there is nothing to compare the result with.' : 'This test case passes.' };
  const n = c.steps.length;
  if (n === 0) return { calls: [], problem: 'The run recorded no steps.' };
  const calls: ClaudeResult[] = [];
  const ask = { apiKey: o.apiKey, model: o.model, maxTokens: o.maxTokens };

  let [from, to] = [0, n - 1];
  if (n > DIRECT_MAX) {
    o.onProgress(`The run has ${n} steps: looking at it as checkpoints first…`);
    const located = await jsonClaude<{ from: number; to: number; reason: string }>({ ...ask, ...bugLocatePrompt(o.code, c, o.expected, failure), schema: RANGE_SCHEMA }, o.onStart);
    calls.push(located.result);
    if (!located.value) return { calls, problem: located.result.stop ?? 'No answer.' };
    [from, to] = zoomRange(located.value.from, located.value.to, n);
    o.onProgress(`Zooming in on steps ${from + 1}–${to + 1}: ${guarded(located.value.reason).text.trim()}`);
  } else {
    o.onProgress(`Reading the whole run (${n} steps)…`);
  }

  const found = await jsonClaude<BugReport>({ ...ask, ...bugFindPrompt(o.code, c, o.expected, failure, from, to), schema: REPORT_SCHEMA }, o.onStart);
  if (!found.value) return { calls: [...calls, found.result], problem: found.result.stop ?? 'No answer.', range: [from + 1, to + 1] };
  const r = found.value;

  // the step must be on the line it names; else the nearest step that is (none: the line never ran)
  let step: number | null = Number.isInteger(r.step) && r.step! >= 1 && r.step! <= n ? r.step : null;
  let stepMoved = false;
  if (step === null || c.steps[step - 1].line !== r.line) {
    const target = step ?? from + 1;
    let best: number | null = null;
    c.steps.forEach((s, i) => {
      if (s.line === r.line && (best === null || Math.abs(i + 1 - target) < Math.abs(best - target))) best = i + 1;
    });
    stepMoved = step !== best;
    step = best;
  }
  const why = guarded(r.why);
  const hint = guarded(r.hint);
  const variable = guarded(r.variable);
  return {
    calls: [...calls, { ...found.result, hidden: why.hidden + hint.hidden + variable.hidden }],
    report: { step, line: r.line, variable: variable.text.trim(), why: why.text.trim(), hint: hint.text.trim() },
    range: [from + 1, to + 1],
    stepMoved,
  };
}
