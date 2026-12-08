import { z } from 'zod';
import type { Config } from './inputs.js';

const PayloadSchema = z.object({
  number: z.number().int().positive(),
  title: z.string().default(''),
  body: z.string().nullish(),
  draft: z.boolean().optional(),
  user: z.object({ login: z.string(), type: z.string().optional() }).nullish(),
  head: z.object({
    sha: z.string().min(1),
    repo: z.object({ full_name: z.string() }).nullish(),
  }),
  base: z.object({
    repo: z.object({ full_name: z.string() }).nullish(),
  }),
});

export interface PullRequestInfo {
  number: number;
  title: string;
  body: string;
  draft: boolean;
  headSha: string;
  authorLogin: string;
  authorType: string;
  isFork: boolean;
}

/** Validates the `pull_request` object from the event payload. */
export function parsePullRequest(payload: unknown): PullRequestInfo {
  const result = PayloadSchema.safeParse(payload);
  if (!result.success) {
    throw new Error('The event payload does not contain a usable pull_request object.');
  }
  const pr = result.data;
  const headRepo = pr.head.repo?.full_name;
  const baseRepo = pr.base.repo?.full_name;
  return {
    number: pr.number,
    title: pr.title,
    body: pr.body ?? '',
    draft: pr.draft ?? false,
    headSha: pr.head.sha,
    authorLogin: pr.user?.login ?? '',
    authorType: pr.user?.type ?? 'User',
    isFork: headRepo !== undefined && baseRepo !== undefined && headRepo !== baseRepo,
  };
}

export function isBotAuthor(pr: Pick<PullRequestInfo, 'authorLogin' | 'authorType'>): boolean {
  return pr.authorType === 'Bot' || pr.authorLogin.endsWith('[bot]');
}

/** Returns a human-readable reason to skip the pull request, or undefined to review it. */
export function skipReason(
  pr: PullRequestInfo,
  config: Pick<Config, 'skipDraft' | 'skipBots'>,
): string | undefined {
  if (config.skipDraft && pr.draft) {
    return `Pull request #${pr.number} is a draft; skipping (set skip-draft: false to review drafts).`;
  }
  if (config.skipBots && isBotAuthor(pr)) {
    return `Pull request #${pr.number} was opened by a bot (${pr.authorLogin}); skipping (set skip-bots: false to review it).`;
  }
  return undefined;
}
