import { describe, expect, it, vi } from 'vitest';
import type { ChatCompleter } from '../src/llm.js';
import { LlmError } from '../src/llm.js';
import type { Config } from '../src/inputs.js';
import { reviewPullRequest } from '../src/pipeline.js';
import { SUMMARY_MARKER } from '../src/render.js';
import { makeApi, makeConfig, makeLogger, makePr, PATCH_APP } from './helpers.js';

const repo = { owner: 'acme', repo: 'widgets' };

const files = [
  { filename: 'src/app.ts', status: 'modified', additions: 3, deletions: 1, patch: PATCH_APP },
  {
    filename: 'package-lock.json',
    status: 'modified',
    additions: 900,
    deletions: 20,
    patch: '@@ -1 +1 @@\n-a\n+b',
  },
  { filename: 'assets/logo.png', status: 'added', additions: 0, deletions: 0 },
  {
    filename: 'src/old.ts',
    status: 'removed',
    additions: 0,
    deletions: 5,
    patch: '@@ -1,5 +0,0 @@\n-a',
  },
];

function chatReturning(...replies: string[]) {
  const complete = vi.fn<ChatCompleter['complete']>();
  for (const reply of replies) complete.mockResolvedValueOnce(reply);
  return { complete };
}

const reply = JSON.stringify({
  summary: 'Makes `find` async and guards empty ids.',
  findings: [
    {
      file: 'src/app.ts',
      line: 3,
      severity: 'high',
      message: 'Callers still use the sync result.',
    },
    { file: 'src/app.ts', line: 99, severity: 'low', message: 'Outside the diff.' },
  ],
});

function deps(
  overrides: {
    api?: ReturnType<typeof makeApi>;
    chat?: { complete: ReturnType<typeof vi.fn<ChatCompleter['complete']>> };
    config?: Config;
  } = {},
) {
  return {
    api: makeApi({ files }),
    chat: chatReturning(reply),
    config: makeConfig(),
    pr: makePr(),
    repo,
    serverUrl: 'https://github.com',
    logger: makeLogger(),
    ...overrides,
  };
}

describe('reviewPullRequest', () => {
  it('reviews only included files and sends their diff to the model', async () => {
    const d = deps();
    await reviewPullRequest(d);
    expect(d.chat.complete).toHaveBeenCalledTimes(1);
    const user = d.chat.complete.mock.calls[0]![0][1]!.content;
    expect(user).toContain('File: src/app.ts');
    expect(user).not.toContain('package-lock.json');
    expect(user).not.toContain('src/old.ts');
  });

  it('upserts one summary comment and posts inline comments in "both" mode', async () => {
    const d = deps();
    const result = await reviewPullRequest(d);
    expect(result.findings).toHaveLength(1);
    expect(result.stats).toMatchObject({
      filesChanged: 4,
      filesReviewed: 1,
      filesExcluded: 1,
      filesSkipped: 2,
      requests: 1,
      findingsDropped: 1,
    });
    expect(d.api.createIssueComment).toHaveBeenCalledTimes(1);
    const body = d.api.createIssueComment.mock.calls[0]![2];
    expect(body.startsWith(SUMMARY_MARKER)).toBe(true);
    expect(body).toContain('Callers still use the sync result.');
    expect(d.api.createReview).toHaveBeenCalledTimes(1);
    expect(d.api.createReview.mock.calls[0]![4]).toHaveLength(1);
    expect(result.inline).toEqual({ posted: 1, alreadyPosted: 0, failed: 0 });
  });

  it('only comments the summary in "summary" mode', async () => {
    const d = deps({ config: makeConfig({ mode: 'summary' }) });
    await reviewPullRequest(d);
    expect(d.api.createIssueComment).toHaveBeenCalledTimes(1);
    expect(d.api.createReview).not.toHaveBeenCalled();
  });

  it('only posts inline comments in "review" mode', async () => {
    const d = deps({ config: makeConfig({ mode: 'review' }) });
    await reviewPullRequest(d);
    expect(d.api.listIssueComments).not.toHaveBeenCalled();
    expect(d.api.createReview).toHaveBeenCalledTimes(1);
  });

  it('updates the existing summary on a later push', async () => {
    const api = makeApi({ files, issueComments: [{ id: 77, body: `${SUMMARY_MARKER}\nold` }] });
    const result = await reviewPullRequest(deps({ api }));
    expect(result.summaryComment).toEqual({ action: 'updated', id: 77 });
    expect(api.createIssueComment).not.toHaveBeenCalled();
  });

  it('skips the model when nothing is reviewable', async () => {
    const d = deps({ api: makeApi({ files: [files[1]!] }) });
    const result = await reviewPullRequest(d);
    expect(d.chat.complete).not.toHaveBeenCalled();
    expect(result.summary).toMatch(/No reviewable changes/);
    expect(d.api.createIssueComment).toHaveBeenCalledTimes(1);
  });

  it('splits large diffs and respects max-chunks', async () => {
    const many = Array.from({ length: 4 }, (_, i) => ({
      filename: `src/f${i}.ts`,
      status: 'modified',
      additions: 40,
      deletions: 0,
      patch: [
        '@@ -0,0 +1,40 @@',
        ...Array.from({ length: 40 }, (_, n) => `+const v${n} = ${n};`),
      ].join('\n'),
    }));
    const chat = chatReturning(
      '{"summary":"part one"}',
      '{"summary":"part two"}',
      '{"summary":"never"}',
    );
    const d = deps({
      api: makeApi({ files: many }),
      chat,
      config: makeConfig({ maxDiffChars: 1_200, maxChunks: 2 }),
    });
    const result = await reviewPullRequest(d);
    expect(chat.complete).toHaveBeenCalledTimes(2);
    expect(result.summary).toBe('part one\n\npart two');
    expect(result.stats.chunksNotReviewed).toBeGreaterThan(0);
    expect(d.logger.warning).toHaveBeenCalledWith(expect.stringContaining('max-chunks'));
  });

  it('keeps going when one part returns unusable output', async () => {
    const many = ['a', 'b'].map((name) => ({
      filename: `${name}.ts`,
      status: 'added',
      additions: 40,
      deletions: 0,
      patch: [
        '@@ -0,0 +1,40 @@',
        ...Array.from({ length: 40 }, (_, n) => `+const ${name}${n} = ${n};`),
      ].join('\n'),
    }));
    const chat = chatReturning('bad', 'still bad', '{"summary":"second part ok"}');
    const result = await reviewPullRequest(
      deps({ api: makeApi({ files: many }), chat, config: makeConfig({ maxDiffChars: 1_200 }) }),
    );
    expect(result.summary).toBe('second part ok');
    expect(result.stats.chunksNotReviewed).toBe(1);
  });

  it('fails when no part produces a usable review', async () => {
    await expect(reviewPullRequest(deps({ chat: chatReturning('x', 'y') }))).rejects.toThrow(
      /did not return a usable review/,
    );
  });

  it('propagates provider errors such as a bad API key', async () => {
    const chat = {
      complete: vi.fn<ChatCompleter['complete']>().mockRejectedValue(new LlmError('HTTP 401', 401)),
    };
    await expect(reviewPullRequest(deps({ chat }))).rejects.toThrow('HTTP 401');
  });
});
