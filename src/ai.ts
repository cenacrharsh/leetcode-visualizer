// Claude, with each user's own Anthropic API key (BRAINSTORM §7, AI-0).
// - The key lives in VS Code's SecretStorage (the OS keychain): never in settings, never sent to the webview.
//   An ANTHROPIC_API_KEY in VS Code's environment works too.
// - Replies stream to the panel through the spoiler guard, so code never reaches it.
// - Each request is capped by `leetcodeViz.ai.maxTokens`; the panel shows its token use and estimated cost.
import Anthropic from '@anthropic-ai/sdk';
import * as vscode from 'vscode';
import { SpoilerGuard } from './spoilerGuard';
import type { AiAsk, ToWebview } from './types';

const SECRET = 'leetcodeViz.anthropicApiKey';
const DEFAULT_MODEL = 'claude-opus-5-5';

/** Models with server-side refusal fallbacks: a declined request is re-run on a fallback model in the same call. */
const WITH_FALLBACKS = new Set(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-fable-5-2']);
/** $ per million input / output tokens (Anthropic API list prices; the panel shows an estimate). */
const PRICES: Record<string, [number, number]> = {
  'claude-opus-5-5': [4, 20],
  'claude-sonnet-5-5': [2, 10],
  'claude-haiku-5-5': [0.1, 0.5],
  'claude-fable-5-2': [8, 40],
};

const TUTOR_RULES = `You are a debugging tutor inside a LeetCode dry-run visualizer for C++. The student pasted their own solution and is stepping through its execution to understand it and find their own mistakes.

Never write code. That means no code blocks, no corrected lines, no rewritten functions, and no pseudocode that could be pasted in: the student learns by fixing it themselves. Talk about their code by line number and variable name instead (for example "on line 7, \`hi\` is never moved"). Concrete values are fine and useful ("at this step \`dp[3]\` is 5").

Keep answers short: a few sentences or a short list.`;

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

const running = new Map<number, { abort(): void }>();

export function cancel(id: number) {
  running.get(id)?.abort();
}

function userMessage(req: AiAsk): string {
  const numbered = req.code
    .split('\n')
    .map((l, i) => `${String(i + 1).padStart(3)}| ${l}`)
    .join('\n');
  return [
    'My solution (with line numbers):',
    `<code>\n${numbered}\n</code>`,
    req.input ? `Test input: ${req.input}` : '',
    req.line ? `I'm at a step on line ${req.line}.` : '',
    `My question: ${req.question}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** Plain words for an API failure. */
function describe(e: unknown, model: string): string {
  if (e instanceof Anthropic.AuthenticationError) return 'Your Anthropic API key was rejected. Set it again with "LeetCode Visualizer: Set Anthropic API Key".';
  if (e instanceof Anthropic.PermissionDeniedError) return `Your API key isn't allowed to use ${model}. Pick another model in the setting leetcodeViz.ai.model.`;
  if (e instanceof Anthropic.NotFoundError) return `Model ${model} wasn't found for your account. Check the setting leetcodeViz.ai.model.`;
  if (e instanceof Anthropic.RateLimitError) return 'Rate limited by the Anthropic API. Wait a moment and ask again.';
  if (e instanceof Anthropic.OverloadedError) return 'The Anthropic API is overloaded right now. Try again in a minute.';
  if (e instanceof Anthropic.PaymentRequiredError) return 'Your Anthropic account has a billing problem (check credits at platform.claude.com).';
  if (e instanceof Anthropic.APIConnectionError) return "Couldn't reach the Anthropic API. Check your internet connection.";
  if (e instanceof Anthropic.APIError) return `Anthropic API error${e.status ? ` ${e.status}` : ''}: ${e.message}`;
  return `Something went wrong: ${String(e)}`;
}

/** Streams one answer to the panel. */
export async function ask(req: AiAsk, secrets: vscode.SecretStorage, post: (m: ToWebview) => void): Promise<void> {
  const config = vscode.workspace.getConfiguration('leetcodeViz.ai');
  const model = config.get<string>('model', DEFAULT_MODEL);
  const maxTokens = config.get<number>('maxTokens', 8000);
  const key = await secrets.get(SECRET);
  if (!key && !process.env.ANTHROPIC_API_KEY) {
    post({ type: 'aiError', id: req.id, message: 'No Anthropic API key yet.', needsKey: true });
    return;
  }

  const client = new Anthropic(key ? { apiKey: key } : {});
  const guard = new SpoilerGuard();
  const stream = client.beta.messages.stream({
    model,
    max_tokens: maxTokens,
    system: TUTOR_RULES,
    messages: [{ role: 'user', content: userMessage(req) }],
    ...(WITH_FALLBACKS.has(model) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
  });
  running.set(req.id, stream);
  try {
    for await (const event of stream) {
      if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
        const safe = guard.push(event.delta.text);
        if (safe) post({ type: 'aiDelta', id: req.id, text: safe });
      }
    }
    const tail = guard.flush();
    if (tail) post({ type: 'aiDelta', id: req.id, text: tail });
    const msg = await stream.finalMessage();
    const [inPrice, outPrice] = PRICES[model] ?? [0, 0];
    const { input_tokens: inputTokens, output_tokens: outputTokens } = msg.usage;
    post({
      type: 'aiDone',
      id: req.id,
      model: msg.model,
      inputTokens,
      outputTokens,
      cost: PRICES[model] ? (inputTokens * inPrice + outputTokens * outPrice) / 1e6 : undefined,
      stop: msg.stop_reason === 'max_tokens' ? `cut off at the ${maxTokens}-token cap (setting leetcodeViz.ai.maxTokens)` : msg.stop_reason === 'refusal' ? 'Claude declined to answer this one' : undefined,
      hidden: guard.hiddenBlocks,
    });
  } catch (e) {
    if (e instanceof Anthropic.APIUserAbortError) post({ type: 'aiDone', id: req.id, model, stop: 'stopped', hidden: guard.hiddenBlocks });
    else post({ type: 'aiError', id: req.id, message: describe(e, model), needsKey: e instanceof Anthropic.AuthenticationError });
  } finally {
    running.delete(req.id);
  }
}
