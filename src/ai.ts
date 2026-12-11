// Claude, with each user's own Anthropic API key (BRAINSTORM §7): the VS Code side.
// - The key lives in VS Code's SecretStorage (the OS keychain): never in settings, never sent to the webview.
//   An ANTHROPIC_API_KEY in VS Code's environment works too.
// - The last run is kept here, so the panel asks about "case 2, step 41" and the trace slicer builds the prompt.
// - Replies stream to the panel through the spoiler guard (src/claude.ts), so code never reaches it.
import * as vscode from 'vscode';
import { findBug } from './bugFinder';
import { DEFAULT_MODEL, describeError, streamClaude, type ClaudeResult } from './claude';
import { askPrompt, explainPrompt, narratePrompt, type Prompt } from './prompts';
import { scopeRange } from './slicer';
import type { AiRequest, RunResult, ToWebview } from './types';

const SECRET = 'leetcodeViz.anthropicApiKey';

let lastRun: { code: string; result: RunResult } | undefined;

/** The run the AI features talk about (the code as it was run, and its trace). */
export function rememberRun(code: string, result: RunResult) {
  lastRun = { code, result };
}

export async function hasCredentials(secrets: vscode.SecretStorage): Promise<boolean> {
  return !!(await secrets.get(SECRET)) || !!process.env.ANTHROPIC_API_KEY;
}

export function modelSetting(): string {
  return vscode.workspace.getConfiguration('leetcodeViz.ai').get<string>('model', DEFAULT_MODEL);
}

/** "Set Anthropic API key": asks for the key (hidden input) and stores it in SecretStorage. */
export async function setApiKey(secrets: vscode.SecretStorage): Promise<void> {
  const key = await vscode.window.showInputBox({
    title: 'Anthropic API key',
    prompt: 'Stored in your OS keychain (VS Code SecretStorage), never in settings. Create one at platform.claude.com → API keys.',
    placeHolder: 'sk-ant-…',
    password: true,
    ignoreFocusOut: true,
    validateInput: (v) => (v.trim().startsWith('sk-ant-') ? undefined : 'An Anthropic API key starts with sk-ant-'),
  });
  if (!key) return;
  await secrets.store(SECRET, key.trim());
  vscode.window.showInformationMessage('Anthropic API key saved.');
}

export async function clearApiKey(secrets: vscode.SecretStorage): Promise<void> {
  await secrets.delete(SECRET);
  vscode.window.showInformationMessage('Anthropic API key removed.');
}

const running = new Map<number, () => void>();

export function cancel(id: number) {
  running.get(id)?.();
}

class NoContext extends Error {}

/** The prompt for a request, built from the last run. */
function promptFor(req: Exclude<AiRequest, { kind: 'bug' }>): Prompt {
  if (req.kind === 'ask') {
    // the run only counts if it is of the code the panel shows now
    const c = lastRun?.code === req.code && req.caseIdx !== undefined ? lastRun.result.cases[req.caseIdx] : undefined;
    const run = c && req.step !== undefined && c.steps[req.step] ? { c, focus: req.step, expected: req.expected } : undefined;
    return askPrompt(req.question, req.code, req.input, run);
  }
  if (!lastRun) throw new NoContext('Run the code first.');
  const c = lastRun.result.cases[req.caseIdx];
  if (req.kind === 'explain') {
    const error = lastRun.result.error ?? c?.error;
    if (!error) throw new NoContext('This run has no error to explain.');
    return explainPrompt(lastRun.code, c, req.expected, error);
  }
  if (!c?.steps[req.step]) throw new NoContext('That step is not in the last run.');
  const range = scopeRange(c.steps, lastRun.result.loops, req.step, req.scope);
  if (!range) throw new NoContext("This step isn't inside a loop.");
  return narratePrompt(lastRun.code, c, req.expected, range);
}

/** Find my bug: progress while it works, then the report, then the summed cost of its requests. */
async function bugRequest(
  id: number,
  req: Extract<AiRequest, { kind: 'bug' }>,
  ask: { apiKey?: string; model: string; maxTokens: number },
  post: (m: ToWebview) => void,
): Promise<void> {
  const c = lastRun?.result.cases[req.caseIdx];
  if (!lastRun || !c) throw new NoContext('Run the code first.');
  const res = await findBug({
    ...ask,
    code: lastRun.code,
    c,
    expected: req.expected,
    onProgress: (text) => post({ type: 'aiProgress', id, text }),
    onStart: (abort) => running.set(id, abort),
  });
  if (res.report) post({ type: 'aiBug', id, report: res.report });
  else if (res.calls.at(-1)?.stop !== 'stopped') throw new NoContext(res.problem ?? 'No answer.');
  const sum = (f: (r: ClaudeResult) => number | undefined) => res.calls.reduce((t, r) => t + (f(r) ?? 0), 0);
  post({
    type: 'aiDone',
    id,
    model: res.calls.at(-1)?.model ?? ask.model,
    inputTokens: sum((r) => r.inputTokens),
    outputTokens: sum((r) => r.outputTokens),
    cost: res.calls.every((r) => r.cost !== undefined) ? sum((r) => r.cost) : undefined,
    stop: res.calls.find((r) => r.stop)?.stop,
    hidden: sum((r) => r.hidden),
  });
}

/** Streams one answer to the panel. */
export async function handleAiRequest(id: number, req: AiRequest, secrets: vscode.SecretStorage, post: (m: ToWebview) => void): Promise<void> {
  const config = vscode.workspace.getConfiguration('leetcodeViz.ai');
  const model = config.get<string>('model', DEFAULT_MODEL);
  const apiKey = await secrets.get(SECRET);
  if (!apiKey && !process.env.ANTHROPIC_API_KEY) {
    post({ type: 'aiError', id, message: 'No Anthropic API key yet.', needsKey: true });
    return;
  }
  const maxTokens = config.get<number>('maxTokens', 8000);
  try {
    if (req.kind === 'bug') return await bugRequest(id, req, { apiKey, model, maxTokens }, post);
    const prompt = promptFor(req);
    const result = await streamClaude(
      { apiKey, model, maxTokens, ...prompt, onText: (text) => post({ type: 'aiDelta', id, text }) },
      (abort) => running.set(id, abort),
    );
    post({ type: 'aiDone', id, ...result });
  } catch (e) {
    post({ type: 'aiError', id, ...(e instanceof NoContext ? { message: e.message, needsKey: false } : describeError(e, model)) });
  } finally {
    running.delete(id);
  }
}
