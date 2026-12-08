import { postInlineComments, upsertSummaryComment, type InlineResult } from './comments.js';
import { chunkFiles, parsePatch, toPromptFile, type ParsedPatch, type PromptFile } from './diff.js';
import { isExcluded } from './filter.js';
import type { GitHubApi, RepoRef } from './github.js';
import type { Config } from './inputs.js';
import { InvalidModelOutputError, requestReview, type ChatCompleter } from './llm.js';
import type { Logger } from './logger.js';
import { mapFindings, type MappedFinding } from './mapping.js';
import { buildMessages } from './prompt.js';
import type { PullRequestInfo } from './pull-request.js';
import { renderSummaryComment, type ReviewStats } from './render.js';
import type { Finding } from './schema.js';

export interface ReviewDeps {
  api: GitHubApi;
  chat: ChatCompleter;
  config: Config;
  pr: PullRequestInfo;
  repo: RepoRef;
  serverUrl: string;
  logger: Logger;
}

export interface ReviewResult {
  summary: string;
  findings: MappedFinding[];
  commentBody: string;
  stats: ReviewStats;
  summaryComment?: { action: 'created' | 'updated'; id: number };
  inline?: InlineResult;
}

const NOTHING_TO_REVIEW =
  'No reviewable changes: every changed file was excluded, removed, binary, or too large for GitHub to return a patch.';

export async function reviewPullRequest(deps: ReviewDeps): Promise<ReviewResult> {
  const { api, chat, config, pr, repo, logger } = deps;

  const files = await api.listPullFiles(repo, pr.number);
  const index = new Map<string, ParsedPatch>();
  const promptFiles: PromptFile[] = [];
  let excluded = 0;
  let skipped = 0;

  for (const file of files) {
    if (isExcluded(file.filename, config.exclude)) {
      excluded += 1;
      logger.debug(`Excluded by pattern: ${file.filename}`);
      continue;
    }
    if (file.status === 'removed' || file.patch === undefined || file.patch === '') {
      skipped += 1;
      logger.debug(`No reviewable patch: ${file.filename}`);
      continue;
    }
    const parsed = parsePatch(file.patch);
    if (parsed.rightLines.size === 0) {
      skipped += 1;
      continue;
    }
    index.set(file.filename, parsed);
    promptFiles.push(
      toPromptFile(
        {
          path: file.filename,
          status: file.status,
          additions: file.additions,
          deletions: file.deletions,
          previousPath: file.previous_filename,
        },
        parsed,
      ),
    );
  }

  const allChunks = chunkFiles(promptFiles, config.maxDiffChars);
  const chunks = allChunks.slice(0, config.maxChunks);
  if (allChunks.length > chunks.length) {
    logger.warning(
      `The diff needs ${allChunks.length} requests but max-chunks is ${config.maxChunks}; ` +
        `${allChunks.length - chunks.length} part(s) will not be reviewed.`,
    );
  }
  logger.info(
    `Reviewing ${index.size} of ${files.length} changed files in ${chunks.length} request(s) ` +
      `(${excluded} excluded, ${skipped} without a reviewable patch).`,
  );

  const summaries: string[] = [];
  const rawFindings: Finding[] = [];
  let requests = 0;
  let failedChunks = 0;

  for (const [i, chunk] of chunks.entries()) {
    const messages = buildMessages(
      { language: config.language, systemPromptExtra: config.systemPromptExtra },
      { title: pr.title, body: pr.body },
      chunk,
      i,
      chunks.length,
    );
    requests += 1;
    try {
      const review = await requestReview(chat, messages, logger);
      if (review.summary !== '') summaries.push(review.summary);
      rawFindings.push(...review.findings);
    } catch (error) {
      if (!(error instanceof InvalidModelOutputError)) throw error;
      failedChunks += 1;
      logger.warning(`Part ${i + 1} of ${chunks.length}: ${error.message}`);
    }
  }

  if (chunks.length > 0 && failedChunks === chunks.length) {
    throw new Error('The model did not return a usable review for any part of the diff.');
  }

  const { mapped, dropped } = mapFindings(rawFindings, index);
  if (dropped.length > 0) {
    logger.info(`Left out ${dropped.length} finding(s) that pointed outside the diff.`);
  }

  const summary = chunks.length === 0 ? NOTHING_TO_REVIEW : summaries.join('\n\n');
  const stats: ReviewStats = {
    model: config.model,
    headSha: pr.headSha,
    filesChanged: files.length,
    filesReviewed: index.size,
    filesExcluded: excluded,
    filesSkipped: skipped,
    requests,
    chunksNotReviewed: allChunks.length - chunks.length + failedChunks,
    findingsDropped: dropped.length,
  };
  const commentBody = renderSummaryComment({
    summary,
    findings: mapped,
    stats,
    link: { serverUrl: deps.serverUrl, owner: repo.owner, repo: repo.repo },
  });

  const result: ReviewResult = { summary, findings: mapped, commentBody, stats };

  if (config.mode === 'summary' || config.mode === 'both') {
    result.summaryComment = await upsertSummaryComment(api, repo, pr.number, commentBody);
    logger.info(
      `Summary comment ${result.summaryComment.action} (id ${result.summaryComment.id}).`,
    );
  }

  if ((config.mode === 'review' || config.mode === 'both') && config.maxInlineComments > 0) {
    result.inline = await postInlineComments(
      api,
      repo,
      pr.number,
      pr.headSha,
      mapped,
      config.maxInlineComments,
      logger,
    );
    logger.info(
      `Inline comments: ${result.inline.posted} posted, ${result.inline.alreadyPosted} already present, ` +
        `${result.inline.failed} failed.`,
    );
  }

  return result;
}
