import { describe, expect, it } from 'vitest';
import {
  findingMarker,
  fingerprint,
  postInlineComments,
  upsertSummaryComment,
} from '../src/comments.js';
import type { MappedFinding } from '../src/mapping.js';
import { SUMMARY_MARKER } from '../src/render.js';
import { makeApi, makeLogger } from './helpers.js';

const ref = { owner: 'acme', repo: 'widgets' };

describe('upsertSummaryComment', () => {
  it('creates a comment when none carries the marker', async () => {
    const api = makeApi({
      issueComments: [
        { id: 1, body: 'LGTM' },
        { id: 2, body: null },
      ],
    });
    const result = await upsertSummaryComment(api, ref, 7, `${SUMMARY_MARKER}\nhello`);
    expect(result).toEqual({ action: 'created', id: 1000 });
    expect(api.createIssueComment).toHaveBeenCalledWith(ref, 7, `${SUMMARY_MARKER}\nhello`);
    expect(api.updateIssueComment).not.toHaveBeenCalled();
  });

  it('updates the existing marked comment instead of adding another', async () => {
    const api = makeApi({
      issueComments: [
        { id: 1, body: 'LGTM' },
        { id: 42, body: `${SUMMARY_MARKER}\nold summary` },
      ],
    });
    const result = await upsertSummaryComment(api, ref, 7, `${SUMMARY_MARKER}\nnew summary`);
    expect(result).toEqual({ action: 'updated', id: 42 });
    expect(api.updateIssueComment).toHaveBeenCalledWith(ref, 42, `${SUMMARY_MARKER}\nnew summary`);
    expect(api.createIssueComment).not.toHaveBeenCalled();
  });

  it('adds the marker when the body lacks it', async () => {
    const api = makeApi();
    await upsertSummaryComment(api, ref, 7, 'plain');
    expect(api.createIssueComment).toHaveBeenCalledWith(ref, 7, `${SUMMARY_MARKER}\nplain`);
  });
});

const finding = (overrides: Partial<MappedFinding>): MappedFinding => ({
  path: 'src/app.ts',
  line: 3,
  side: 'RIGHT',
  position: 4,
  severity: 'medium',
  message: 'Handle the null case.',
  ...overrides,
});

describe('fingerprint', () => {
  it('ignores line numbers, case and whitespace', () => {
    expect(fingerprint(finding({ line: 3 }))).toBe(
      fingerprint(finding({ line: 30, message: '  handle the   NULL case. ' })),
    );
  });

  it('differs by path', () => {
    expect(fingerprint(finding({}))).not.toBe(fingerprint(finding({ path: 'src/b.ts' })));
  });
});

describe('postInlineComments', () => {
  it('posts one review with the most severe findings first, up to the cap', async () => {
    const api = makeApi();
    const findings = [
      finding({ line: 1, severity: 'low', message: 'a' }),
      finding({ line: 2, severity: 'critical', message: 'b' }),
      finding({ line: 3, severity: 'high', message: 'c' }),
    ];
    const result = await postInlineComments(api, ref, 7, 'sha1', findings, 2, makeLogger());
    expect(result).toEqual({ posted: 2, alreadyPosted: 0, failed: 0 });
    expect(api.createReview).toHaveBeenCalledTimes(1);
    const [, pullNumber, commitId, body, comments] = api.createReview.mock.calls[0]!;
    expect(pullNumber).toBe(7);
    expect(commitId).toBe('sha1');
    expect(body).toContain('2 inline comments');
    expect(comments.map((comment) => comment.line)).toEqual([2, 3]);
    expect(comments[0]!.side).toBe('RIGHT');
    expect(comments[0]!.body).toContain('**Critical**: b');
    expect(comments[0]!.body).toContain(findingMarker(fingerprint(findings[1]!)));
  });

  it('skips findings that were already posted on an earlier run', async () => {
    const old = finding({ line: 9, message: 'Handle the null case.' });
    const api = makeApi({
      reviewComments: [
        { id: 5, path: old.path, body: `**Medium**: x\n\n${findingMarker(fingerprint(old))}` },
      ],
    });
    const result = await postInlineComments(
      api,
      ref,
      7,
      'sha2',
      [finding({ line: 3 }), finding({ line: 4, message: 'New issue.' })],
      10,
      makeLogger(),
    );
    expect(result).toEqual({ posted: 1, alreadyPosted: 1, failed: 0 });
    const comments = api.createReview.mock.calls[0]![4];
    expect(comments.map((comment) => comment.line)).toEqual([4]);
  });

  it('does nothing when the cap is zero or there are no findings', async () => {
    const api = makeApi();
    expect(await postInlineComments(api, ref, 7, 's', [finding({})], 0, makeLogger())).toEqual({
      posted: 0,
      alreadyPosted: 0,
      failed: 0,
    });
    expect(await postInlineComments(api, ref, 7, 's', [], 5, makeLogger())).toEqual({
      posted: 0,
      alreadyPosted: 0,
      failed: 0,
    });
    expect(api.listReviewComments).not.toHaveBeenCalled();
    expect(api.createReview).not.toHaveBeenCalled();
  });

  it('falls back to single comments when the batch is rejected', async () => {
    const api = makeApi();
    api.createReview.mockRejectedValueOnce(new Error('Unprocessable Entity'));
    api.createReviewComment
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('line could not be resolved'));
    const logger = makeLogger();
    const result = await postInlineComments(
      api,
      ref,
      7,
      'sha',
      [finding({ line: 1, message: 'a' }), finding({ line: 2, message: 'b' })],
      10,
      logger,
    );
    expect(result).toEqual({ posted: 1, alreadyPosted: 0, failed: 1 });
    expect(api.createReviewComment).toHaveBeenCalledTimes(2);
    expect(logger.warning).toHaveBeenCalledTimes(2);
  });
});
