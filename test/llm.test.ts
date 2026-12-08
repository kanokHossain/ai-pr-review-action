import { describe, expect, it, vi } from 'vitest';
import {
  ChatClient,
  InvalidModelOutputError,
  LlmError,
  requestReview,
  type ChatCompleter,
} from '../src/llm.js';
import { makeLogger } from './helpers.js';

const SECRET = 'sk-test-secret-value';

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function completion(content: unknown): Response {
  return jsonResponse({ choices: [{ message: { role: 'assistant', content } }] });
}

function makeClient(fetchMock: typeof fetch, baseUrl = 'https://llm.example.com/v1/') {
  return new ChatClient({
    baseUrl,
    apiKey: SECRET,
    model: 'test-model',
    timeoutMs: 5_000,
    fetch: fetchMock,
    sleep: () => Promise.resolve(),
  });
}

function requestBody(fetchMock: ReturnType<typeof vi.fn>, call = 0): Record<string, unknown> {
  const init = fetchMock.mock.calls[call]![1] as RequestInit;
  return JSON.parse(init.body as string) as Record<string, unknown>;
}

describe('ChatClient', () => {
  it('posts to /chat/completions with bearer auth and JSON mode', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => completion('{"summary":"ok"}'));
    const client = makeClient(fetchMock);
    const reply = await client.complete([{ role: 'user', content: 'hi' }]);

    expect(reply).toBe('{"summary":"ok"}');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://llm.example.com/v1/chat/completions');
    expect(init?.method).toBe('POST');
    expect((init?.headers as Record<string, string>).authorization).toBe(`Bearer ${SECRET}`);
    expect(requestBody(fetchMock)).toEqual({
      model: 'test-model',
      messages: [{ role: 'user', content: 'hi' }],
      response_format: { type: 'json_object' },
    });
  });

  it('adds an api-key header for Azure hosts', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => completion('x'));
    await makeClient(fetchMock, 'https://my-resource.openai.azure.com/openai/v1').complete([]);
    const headers = fetchMock.mock.calls[0]![1]?.headers as Record<string, string>;
    expect(headers['api-key']).toBe(SECRET);
  });

  it('joins content returned as an array of parts', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      completion([
        { type: 'text', text: '{"summary":' },
        { type: 'text', text: '"ok"}' },
      ]),
    );
    expect(await makeClient(fetchMock).complete([])).toBe('{"summary":"ok"}');
  });

  it('retries without response_format when the server rejects it', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ error: 'response_format is not supported' }, 400))
      .mockResolvedValueOnce(completion('{}'));
    const client = makeClient(fetchMock);
    await client.complete([]);
    expect(requestBody(fetchMock, 1)).not.toHaveProperty('response_format');
  });

  it('retries on 429 and 5xx, then succeeds', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({}, 429, { 'retry-after': '2' }))
      .mockResolvedValueOnce(jsonResponse({}, 503))
      .mockResolvedValueOnce(completion('done'));
    const sleep = vi.fn(() => Promise.resolve());
    const client = new ChatClient({
      baseUrl: 'https://llm.example.com/v1',
      apiKey: SECRET,
      model: 'm',
      timeoutMs: 1_000,
      fetch: fetchMock,
      sleep,
    });
    expect(await client.complete([])).toBe('done');
    expect(sleep).toHaveBeenNthCalledWith(1, 2_000);
    expect(sleep).toHaveBeenNthCalledWith(2, 2_000);
  });

  it('retries network errors', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(completion('ok'));
    expect(await makeClient(fetchMock).complete([])).toBe('ok');
  });

  it('fails on 401 without leaking the API key', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      jsonResponse({ error: `Incorrect API key provided: ${SECRET}` }, 401),
    );
    const error = await makeClient(fetchMock)
      .complete([])
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(LlmError);
    expect((error as LlmError).status).toBe(401);
    expect((error as LlmError).message).toContain('HTTP 401');
    expect((error as LlmError).message).not.toContain(SECRET);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('fails when the response has no content', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => jsonResponse({ choices: [] }));
    await expect(makeClient(fetchMock).complete([])).rejects.toThrow(/choices\[0\]/);
  });
});

describe('requestReview', () => {
  const messages = [{ role: 'user' as const, content: 'review' }];

  function fakeChat(...replies: string[]) {
    const complete = vi.fn<ChatCompleter['complete']>();
    for (const reply of replies) complete.mockResolvedValueOnce(reply);
    return { complete };
  }

  it('returns the parsed review on the first valid reply', async () => {
    const chat = fakeChat('{"summary":"ok","findings":[]}');
    await expect(requestReview(chat, messages, makeLogger())).resolves.toEqual({
      summary: 'ok',
      findings: [],
    });
    expect(chat.complete).toHaveBeenCalledTimes(1);
  });

  it('retries once with the validation error when the reply is invalid', async () => {
    const chat = fakeChat('Sure! Here is my review.', '{"summary":"ok"}');
    const logger = makeLogger();
    await expect(requestReview(chat, messages, logger)).resolves.toEqual({
      summary: 'ok',
      findings: [],
    });
    const retry = chat.complete.mock.calls[1]![0];
    expect(retry).toHaveLength(3);
    expect(retry[1]).toEqual({ role: 'assistant', content: 'Sure! Here is my review.' });
    expect(retry[2]!.content).toContain('the reply is not valid JSON');
    expect(logger.warning).toHaveBeenCalledOnce();
  });

  it('throws InvalidModelOutputError after a second invalid reply', async () => {
    const chat = fakeChat('nope', '{"summary": 5}');
    await expect(requestReview(chat, messages, makeLogger())).rejects.toBeInstanceOf(
      InvalidModelOutputError,
    );
    expect(chat.complete).toHaveBeenCalledTimes(2);
  });
});
