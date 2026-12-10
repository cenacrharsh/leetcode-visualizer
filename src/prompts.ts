// What Claude is asked, for each AI action. The context comes from the trace slicer; replies cite steps as
// `[step N]`, which the panel turns into links that jump to that step.
import { errorContext, narrationContext, numbered, runHeader, stepContext, type ScopeRange } from './slicer';
import type { CaseResult, RunError } from './types';

const TUTOR = `You are a debugging tutor inside a LeetCode dry-run visualizer for C++. The student pasted their own solution and is stepping through a recorded run of it to understand it and find their own mistakes.

Never write code. That means no code blocks, no corrected lines, no rewritten functions, and no pseudocode that could be pasted in: the student learns by fixing it themselves. Talk about their code by line number and variable name instead (for example "on line 7, \`hi\` is never moved"). Concrete values from the run are fine and useful.

When a recorded run is given, it is the truth: use its values, and don't work out values it doesn't show. Refer to steps as [step N] with the step numbers given (the student can click them to jump there).`;

const NARRATOR = `${TUTOR}

Narrate the scope below the way a student dry-runs code on paper, in order: one short line per step, or per run of consecutive steps that do one thing. Start each line with its step and line exactly like "[step 12] line 5:", or "[steps 12–14] line 5:" for a run of steps on one line. Say what the line does with the actual values ("\`i\` goes from 1 to 2", "nums[2] is 11, and 7 + 11 = 18 is more than the target"). If something looks wrong, like an index past the end or a value that never changes, point it out in a few words without fixing it. Finish with one plain sentence on what this scope did.`;

const EXPLAINER = `${TUTOR}

Explain the error below so the student understands it: what went wrong, on which line of their code, and why. For a compile error, turn the compiler's message (often a wall of template text) into one or two plain sentences that point at their line. For a crash or a timeout, use the recorded steps to show how the program got there ("at [step 41], \`i\` is 5, one past the last index of \`nums\`"). Describe what is wrong in words; don't write the fix.`;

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
