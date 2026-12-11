// What Claude is asked, for each AI action. The context comes from the trace slicer; replies cite steps as
// `[step N]`, which the panel turns into links that jump to that step.
import { checkpoints, errorContext, LOG_FORMAT, narrationContext, numbered, runHeader, stateAt, stepContext, stepLog, type ScopeRange } from './slicer';
import type { CaseResult, RunError } from './types';

const TUTOR = `You are a debugging tutor inside a LeetCode dry-run visualizer for C++. The student pasted their own solution and is stepping through a recorded run of it to understand it and find their own mistakes.

Never write code. That means no code blocks, no corrected lines, no rewritten functions, and no pseudocode that could be pasted in: the student learns by fixing it themselves. Talk about their code by line number and variable name instead (for example "on line 7, \`hi\` is never moved"). Concrete values from the run are fine and useful.

When a recorded run is given, it is the truth: use its values, and don't work out values it doesn't show. Refer to steps as [step N] with the step numbers given (the student can click them to jump there).`;

const NARRATOR = `${TUTOR}

Narrate the scope below the way a student dry-runs code on paper, in order: one short line per step, or per run of consecutive steps that do one thing. Start each line with its step and line exactly like "[step 12] line 5:", or "[steps 12–14] line 5:" for a run of steps on one line. Say what the line does with the actual values ("\`i\` goes from 1 to 2", "nums[2] is 11, and 7 + 11 = 18 is more than the target"). If something looks wrong, like an index past the end or a value that never changes, point it out in a few words without fixing it. Finish with one plain sentence on what this scope did.`;

const EXPLAINER = `${TUTOR}

Explain the error below so the student understands it: what went wrong, on which line of their code, and why. For a compile error, turn the compiler's message (often a wall of template text) into one or two plain sentences that point at their line. For a crash or a timeout, use the recorded steps to show how the program got there ("at [step 41], \`i\` is 5, one past the last index of \`nums\`"). Describe what is wrong in words; don't write the fix.`;

const BUG_RULES = `Find the bug: the first place in the recorded run where the program does something wrong that leads to the failure. Answer with:
- step: the step number (from the log) where the faulty line is about to run, at the first moment it does the wrong thing
- line: that line's number (it must be the line the log shows for that step)
- variable: the variable that ends up wrong (or is used wrongly) there
- why: two or three sentences: what the state is at that point, what it should be instead, and why that leads to the failure. Cite steps as [step N].
- hint: one nudge in words toward the fix, like a question or a thing to compare. Not the fix itself: no code, no corrected expression, no rewritten condition.`;

const BUG_FINDER = `${TUTOR}

${BUG_RULES}`;

const BUG_LOCATOR = `${TUTOR}

The run is long, so you first see it as checkpoints: evenly spaced steps with the variables at each. Pick the range of steps (at most 60) where the program first goes wrong, so that range can be examined step by step next. If the checkpoints are not enough to tell, pick the earliest range where the values start to look off. Give from and to as step numbers, and a one-sentence reason in words.`;

/** How the run fails, in words; undefined if it doesn't (no error, and the output matches the expected one). */
export function failureOf(c: CaseResult, expected: string | undefined): string | undefined {
  if (c.error) return `The run ended with a ${c.error.kind} error: ${c.error.message}`;
  if (c.truncated) return `The run hit the step cap after ${c.steps.length} steps without finishing: most likely an infinite loop.`;
  if (!c.hasResult || expected === undefined) return undefined;
  const norm = (s: string) => s.replace(/\s/g, '');
  let same = norm(JSON.stringify(c.result)) === norm(expected);
  try {
    same = JSON.stringify(c.result) === JSON.stringify(JSON.parse(expected));
  } catch {
    // not JSON: the whitespace-free comparison stands
  }
  return same ? undefined : `The output is ${JSON.stringify(c.result)}, but the expected output is ${expected}.`;
}

/** Bisecting, step 1: the whole run as checkpoints, to pick the range to look at closely. */
export function bugLocatePrompt(code: string, c: CaseResult, expected: string | undefined, failure: string): Prompt {
  return {
    system: BUG_LOCATOR,
    user: [runHeader(code, c, expected), failure, '', `The run as ${Math.min(40, c.steps.length)} checkpoints:`, checkpoints(c.steps)].join('\n'),
  };
}

/** The bug report, from a step-by-step log of steps from..to (0-based; the whole run when it is short). */
export function bugFindPrompt(code: string, c: CaseResult, expected: string | undefined, failure: string, from: number, to: number): Prompt {
  const whole = from === 0 && to === c.steps.length - 1;
  const last = c.steps.length - 1;
  return {
    system: BUG_FINDER,
    user: [
      runHeader(code, c, expected),
      failure,
      '',
      whole ? 'The whole run:' : `Steps ${from + 1}–${to + 1} of ${c.steps.length}, picked from checkpoints as where it first goes wrong.`,
      `State at step ${from + 1}, before line ${c.steps[from]?.line} runs:`,
      stateAt(c.steps, from),
      '',
      LOG_FORMAT,
      stepLog(c.steps, from, to, 150),
      to < last ? `\nState at the last recorded step (step ${last + 1}):\n${stateAt(c.steps, last)}` : '',
    ].join('\n'),
  };
}

export interface Prompt {
  system: string;
  user: string;
}

export function narratePrompt(code: string, c: CaseResult, expected: string | undefined, range: ScopeRange): Prompt {
  return { system: NARRATOR, user: narrationContext(code, c, expected, range) };
}

export function explainPrompt(code: string, c: CaseResult | undefined, expected: string | undefined, error: RunError): Prompt {
  return { system: EXPLAINER, user: errorContext(code, c, expected, error) };
}

/** A free question; with the run when the panel is showing one for this code. */
export function askPrompt(question: string, code: string, input: string | undefined, run?: { c: CaseResult; focus: number; expected?: string }): Prompt {
  const context = run
    ? [runHeader(code, run.c, run.expected), '', stepContext(run.c, run.focus)].join('\n')
    : ['Code (line numbers added):', `<code>\n${numbered(code)}\n</code>`, input ? `Test input: ${input}` : '(not run yet)'].join('\n');
  return { system: TUTOR, user: `${context}\n\nThe student's question: ${question}` };
}
