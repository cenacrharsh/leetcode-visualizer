// One streamed Claude request, through the spoiler guard. No VS Code imports, so scripts can use it too.
import Anthropic from '@anthropic-ai/sdk';
import { SpoilerGuard } from './spoilerGuard';

export const DEFAULT_MODEL = 'claude-opus-5-5';

/** Models with server-side refusal fallbacks: a declined request is re-run on a fallback model in the same call. */
const WITH_FALLBACKS = new Set(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-fable-5-2']);
/** $ per million input / output tokens (Anthropic API list prices; the panel shows an estimate). */
const PRICES: Record<string, [number, number]> = {
  'claude-opus-5-5': [4, 20],
  'claude-sonnet-5-5': [2, 10],
  'claude-haiku-5-5': [0.1, 0.5],
  'claude-fable-5-2': [8, 40],
};

export interface ClaudeRequest {
  apiKey?: string; // else ANTHROPIC_API_KEY
  model: string;
  maxTokens: number;
  system: string;
  user: string;
  onText(text: string): void; // reply text that passed the spoiler guard, as it streams
}

export interface ClaudeResult {
  model: string;
  inputTokens?: number;
  outputTokens?: number;
  cost?: number;
  stop?: string; // why it ended early, in words
  hidden: number; // code blocks the guard removed
}

/** One request whose answer must follow a JSON schema (structured outputs); returns the parsed object. */
export async function jsonClaude<T>(
  req: Omit<ClaudeRequest, 'onText'> & { schema: Record<string, unknown> },
  onStart?: (abort: () => void) => void,
): Promise<{ value?: T; result: ClaudeResult }> {
  const client = new Anthropic(req.apiKey ? { apiKey: req.apiKey } : {});
  const stream = client.beta.messages.stream({
    model: req.model,
    max_tokens: req.maxTokens,
    system: req.system,
    messages: [{ role: 'user', content: req.user }],
    output_config: { format: { type: 'json_schema', schema: req.schema } },
    ...(WITH_FALLBACKS.has(req.model) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
  });
  onStart?.(() => stream.abort());
  let msg;
  try {
    msg = await stream.finalMessage();
  } catch (e) {
    if (e instanceof Anthropic.APIUserAbortError) return { result: { model: req.model, stop: 'stopped', hidden: 0 } };
    throw e;
  }
  const result = usageOf(msg, req);
  if (msg.stop_reason !== 'end_turn') return { result };
  const text = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
  try {
    return { value: JSON.parse(text) as T, result };
  } catch {
    return { result: { ...result, stop: 'the answer was not valid JSON' } };
  }
}

function usageOf(msg: Anthropic.Beta.BetaMessage, req: { model: string; maxTokens: number }): ClaudeResult {
  const price = PRICES[req.model];
  const { input_tokens: inputTokens, output_tokens: outputTokens } = msg.usage;
  return {
    model: msg.model,
    inputTokens,
    outputTokens,
    cost: price ? (inputTokens * price[0] + outputTokens * price[1]) / 1e6 : undefined,
    stop:
      msg.stop_reason === 'max_tokens'
        ? `cut off at the ${req.maxTokens}-token cap (setting leetcodeViz.ai.maxTokens)`
        : msg.stop_reason === 'refusal'
          ? 'Claude declined to answer this one'
          : undefined,
    hidden: 0,
  };
}

/** Plain words for an API failure. */
export function describeError(e: unknown, model: string): { message: string; needsKey: boolean } {
  const m = (message: string, needsKey = false) => ({ message, needsKey });
  if (e instanceof Anthropic.AuthenticationError) return m('Your Anthropic API key was rejected. Set it again with "C++ Dry Run Visualizer: Set Anthropic API Key".', true);
  if (e instanceof Anthropic.PermissionDeniedError) return m(`Your API key isn't allowed to use ${model}. Pick another model in the setting leetcodeViz.ai.model.`);
  if (e instanceof Anthropic.NotFoundError) return m(`Model ${model} wasn't found for your account. Check the setting leetcodeViz.ai.model.`);
  if (e instanceof Anthropic.RateLimitError) return m('Rate limited by the Anthropic API. Wait a moment and ask again.');
  if (e instanceof Anthropic.OverloadedError) return m('The Anthropic API is overloaded right now. Try again in a minute.');
  if (e instanceof Anthropic.PaymentRequiredError) return m('Your Anthropic account has a billing problem (check credits at platform.claude.com).');
  if (e instanceof Anthropic.APIConnectionError) return m("Couldn't reach the Anthropic API. Check your internet connection.");
  if (e instanceof Anthropic.APIError) return m(`Anthropic API error${e.status ? ` ${e.status}` : ''}: ${e.message}`);
  return m(`Something went wrong: ${String(e)}`);
}

/**
 * Streams one answer. `abort` (set before the stream starts) cancels it: the promise then resolves with
 * `stop: 'stopped'`. API errors reject; turn them into words with `describeError`.
 */
export async function streamClaude(req: ClaudeRequest, onStart?: (abort: () => void) => void): Promise<ClaudeResult> {
  const client = new Anthropic(req.apiKey ? { apiKey: req.apiKey } : {});
  const guard = new SpoilerGuard();
  const stream = client.beta.messages.stream({
    model: req.model,
    max_tokens: req.maxTokens,
    system: req.system,
    messages: [{ role: 'user', content: req.user }],
    ...(WITH_FALLBACKS.has(req.model) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
  });
  onStart?.(() => stream.abort());
  try {
    for await (const event of stream) {
      if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
        const safe = guard.push(event.delta.text);
        if (safe) req.onText(safe);
      }
    }
  } catch (e) {
    if (e instanceof Anthropic.APIUserAbortError) return { model: req.model, stop: 'stopped', hidden: guard.hiddenBlocks };
    throw e;
  }
  const tail = guard.flush();
  if (tail) req.onText(tail);
  const msg = await stream.finalMessage();
  return { ...usageOf(msg, req), hidden: guard.hiddenBlocks };
}
