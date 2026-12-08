import { parseReviewResponse, type ModelReview } from './schema.js';
import type { Logger } from './logger.js';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/** Anything that can turn a list of chat messages into a reply. */
export interface ChatCompleter {
  complete(messages: ChatMessage[]): Promise<string>;
}

export interface ChatClientOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
  maxRetries?: number;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export class LlmError extends Error {
  readonly status: number | undefined;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'LlmError';
    this.status = status;
  }
}

export class InvalidModelOutputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidModelOutputError';
  }
}

const RETRYABLE_STATUS = new Set([408, 409, 429, 500, 502, 503, 504]);
const MAX_RETRY_DELAY_MS = 30_000;

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

function extractContent(data: unknown): string | undefined {
  if (typeof data !== 'object' || data === null) return undefined;
  const choices = (data as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return undefined;
  const message = (choices[0] as { message?: { content?: unknown } } | undefined)?.message;
  const content = message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    // Some providers return content as an array of typed parts.
    return content
      .map((part: unknown) =>
        typeof part === 'object' && part !== null && 'text' in part ? String(part.text) : '',
      )
      .join('');
  }
  return undefined;
}

/**
 * Minimal client for any OpenAI-compatible `POST {baseUrl}/chat/completions` endpoint.
 * The API key is only ever placed in request headers and is redacted from error messages.
 */
export class ChatClient implements ChatCompleter {
  private readonly options: Required<Omit<ChatClientOptions, 'fetch' | 'sleep'>>;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private jsonMode = true;

  constructor(options: ChatClientOptions) {
    this.options = {
      baseUrl: options.baseUrl.replace(/\/+$/, ''),
      apiKey: options.apiKey,
      model: options.model,
      timeoutMs: options.timeoutMs,
      maxRetries: options.maxRetries ?? 2,
    };
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    this.sleep = options.sleep ?? defaultSleep;
  }

  get endpoint(): string {
    return `${this.options.baseUrl}/chat/completions`;
  }

  private headers(): Record<string, string> {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      authorization: `Bearer ${this.options.apiKey}`,
    };
    // Azure OpenAI's OpenAI-compatible v1 endpoints authenticate with an `api-key` header.
    if (new URL(this.options.baseUrl).hostname.endsWith('.azure.com')) {
      headers['api-key'] = this.options.apiKey;
    }
    return headers;
  }

  private redact(text: string): string {
    const key = this.options.apiKey;
    return key.length > 0 ? text.split(key).join('***') : text;
  }

  async complete(messages: ChatMessage[]): Promise<string> {
    let attempt = 0;
    for (;;) {
      const body: Record<string, unknown> = { model: this.options.model, messages };
      if (this.jsonMode) body.response_format = { type: 'json_object' };

      let response: Response;
      try {
        response = await this.fetchImpl(this.endpoint, {
          method: 'POST',
          headers: this.headers(),
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(this.options.timeoutMs),
        });
      } catch (error) {
        if (attempt < this.options.maxRetries) {
          attempt += 1;
          await this.sleep(1000 * 2 ** (attempt - 1));
          continue;
        }
        const reason = error instanceof Error ? error.message : String(error);
        throw new LlmError(`LLM request failed: ${this.redact(reason)}`);
      }

      if (response.ok) {
        const data: unknown = await response.json().catch(() => undefined);
        const content = extractContent(data);
        if (content === undefined) {
          throw new LlmError('LLM response did not contain choices[0].message.content.');
        }
        return content;
      }

      const text = this.redact(await response.text().catch(() => ''));

      // Not every compatible server supports response_format; retry once without it.
      if (response.status === 400 && this.jsonMode && /response_format|json_object/i.test(text)) {
        this.jsonMode = false;
        continue;
      }

      if (RETRYABLE_STATUS.has(response.status) && attempt < this.options.maxRetries) {
        attempt += 1;
        const retryAfter = Number(response.headers.get('retry-after'));
        const delay =
          Number.isFinite(retryAfter) && retryAfter > 0
            ? Math.min(retryAfter * 1000, MAX_RETRY_DELAY_MS)
            : 1000 * 2 ** (attempt - 1);
        await this.sleep(delay);
        continue;
      }

      throw new LlmError(
        `LLM request failed with HTTP ${response.status}: ${text.slice(0, 300) || response.statusText}`,
        response.status,
      );
    }
  }
}

/**
 * Asks the model for a review and validates the reply. If the reply is not valid,
 * the model gets one more attempt with the validation error explained.
 */
export async function requestReview(
  chat: ChatCompleter,
  messages: ChatMessage[],
  logger: Logger,
): Promise<ModelReview> {
  const first = await chat.complete(messages);
  const firstResult = parseReviewResponse(first);
  if (firstResult.ok) return firstResult.value;

  logger.warning(`Model reply was not usable (${firstResult.error}); retrying once.`);
  const retryMessages: ChatMessage[] = [
    ...messages,
    { role: 'assistant', content: first.slice(0, 4_000) },
    {
      role: 'user',
      content:
        `Your previous reply could not be used: ${firstResult.error}. ` +
        'Reply again with only the JSON object described in the instructions. ' +
        'No prose and no code fences.',
    },
  ];
  const second = await chat.complete(retryMessages);
  const secondResult = parseReviewResponse(second);
  if (secondResult.ok) return secondResult.value;

  throw new InvalidModelOutputError(
    `Model reply was not usable after a retry: ${secondResult.error}.`,
  );
}
