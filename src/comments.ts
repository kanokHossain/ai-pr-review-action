import { createHash } from 'node:crypto';
import type { GitHubApi, InlineCommentInput, RepoRef } from './github.js';
import type { Logger } from './logger.js';
import type { MappedFinding } from './mapping.js';
import { renderInlineComment, SUMMARY_MARKER } from './render.js';
import { sortFindings } from './mapping.js';

export interface UpsertResult {
  action: 'created' | 'updated';
  id: number;
}

/**
 * Creates the summary comment, or updates the existing one found by its hidden marker,
 * so each pull request carries exactly one summary comment from this action.
 */
export async function upsertSummaryComment(
  api: GitHubApi,
  ref: RepoRef,
  issueNumber: number,
  body: string,
  marker = SUMMARY_MARKER,
): Promise<UpsertResult> {
  const content = body.includes(marker) ? body : `${marker}\n${body}`;
  const comments = await api.listIssueComments(ref, issueNumber);
  const existing = comments.find((comment) => comment.body?.includes(marker) === true);
  if (existing) {
    const { id } = await api.updateIssueComment(ref, existing.id, content);
    return { action: 'updated', id };
  }
  const { id } = await api.createIssueComment(ref, issueNumber, content);
  return { action: 'created', id };
}

const FINGERPRINT_PATTERN = /<!-- ai-pr-review-action:finding:([a-f0-9]{16}) -->/;

/**
 * Identifies a finding independent of its line number, so the same finding is not
 * posted again when later pushes shift lines around.
 */
export function fingerprint(finding: Pick<MappedFinding, 'path' | 'message'>): string {
  const normalized = finding.message.trim().replace(/\s+/g, ' ').toLowerCase();
  return createHash('sha256').update(`${finding.path}\n${normalized}`).digest('hex').slice(0, 16);
}

export function findingMarker(hash: string): string {
  return `<!-- ai-pr-review-action:finding:${hash} -->`;
}

export interface InlineResult {
  posted: number;
  alreadyPosted: number;
  failed: number;
}

/**
 * Posts up to `max` inline comments as a single review. Findings that this action
 * already posted on the pull request are skipped. If GitHub rejects the batch, the
 * comments are retried one by one so a single bad line does not lose the rest.
 */
export async function postInlineComments(
  api: GitHubApi,
  ref: RepoRef,
  pullNumber: number,
  commitId: string,
  findings: readonly MappedFinding[],
  max: number,
  logger: Logger,
): Promise<InlineResult> {
  if (max <= 0 || findings.length === 0) return { posted: 0, alreadyPosted: 0, failed: 0 };

  const existing = await api.listReviewComments(ref, pullNumber);
  const postedHashes = new Set(
    existing
      .map((comment) => FINGERPRINT_PATTERN.exec(comment.body)?.[1])
      .filter((hash): hash is string => hash !== undefined),
  );

  let alreadyPosted = 0;
  const fresh: { finding: MappedFinding; hash: string }[] = [];
  const batchHashes = new Set<string>();
  for (const finding of sortFindings(findings)) {
    const hash = fingerprint(finding);
    if (postedHashes.has(hash)) {
      alreadyPosted += 1;
      continue;
    }
    if (batchHashes.has(hash)) continue;
    batchHashes.add(hash);
    fresh.push({ finding, hash });
  }

  const selected = fresh.slice(0, max);
  if (selected.length === 0) return { posted: 0, alreadyPosted, failed: 0 };

  const comments: InlineCommentInput[] = selected.map(({ finding, hash }) => ({
    path: finding.path,
    line: finding.line,
    side: finding.side,
    body: renderInlineComment(finding, findingMarker(hash)),
  }));

  const reviewBody =
    `AI review: ${comments.length} inline comment${comments.length === 1 ? '' : 's'}. ` +
    'See the summary comment for an overview.';

  try {
    await api.createReview(ref, pullNumber, commitId, reviewBody, comments);
    return { posted: comments.length, alreadyPosted, failed: 0 };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    logger.warning(
      `Posting the review in one batch failed (${reason}); posting comments one by one.`,
    );
  }

  let posted = 0;
  let failed = 0;
  for (const comment of comments) {
    try {
      await api.createReviewComment(ref, pullNumber, commitId, comment);
      posted += 1;
    } catch (error) {
      failed += 1;
      const reason = error instanceof Error ? error.message : String(error);
      logger.warning(`Could not comment on ${comment.path}:${comment.line} (${reason}).`);
    }
  }
  return { posted, alreadyPosted, failed };
}
