import { vi } from 'vitest';
import type { GitHubApi, IssueComment, PullFile, ReviewComment } from '../src/github.js';
import type { Config } from '../src/inputs.js';
import { DEFAULT_EXCLUDE } from '../src/inputs.js';
import type { Logger } from '../src/logger.js';
import type { PullRequestInfo } from '../src/pull-request.js';

export const PATCH_APP = [
  '@@ -1,4 +1,5 @@',
  " import { db } from './db';",
  '-export function find(id) {',
  '+export async function find(id: string) {',
  '+  if (!id) return null;',
  '   return db.get(id);',
  ' }',
  '@@ -20,3 +21,4 @@ export function other() {',
  '   const a = 1;',
  '+  const b = a + 1;',
  '   return a;',
  ' }',
].join('\n');

export function makeConfig(overrides: Partial<Config> = {}): Config {
  return {
    apiKey: 'sk-test-secret',
    model: 'test-model',
    baseUrl: 'https://llm.example.com/v1',
    mode: 'both',
    maxInlineComments: 10,
    maxDiffChars: 60_000,
    maxChunks: 5,
    exclude: [...DEFAULT_EXCLUDE],
    language: 'English',
    systemPromptExtra: '',
    githubToken: 'ghs_test',
    failOn: 'none',
    skipDraft: true,
    skipBots: true,
    timeoutMs: 30_000,
    ...overrides,
  };
}

export function makePr(overrides: Partial<PullRequestInfo> = {}): PullRequestInfo {
  return {
    number: 7,
    title: 'Make find async',
    body: 'Converts find to async and adds a guard.',
    draft: false,
    headSha: 'abcdef1234567890',
    authorLogin: 'octocat',
    authorType: 'User',
    isFork: false,
    ...overrides,
  };
}

export function makeLogger() {
  return {
    debug: vi.fn<Logger['debug']>(),
    info: vi.fn<Logger['info']>(),
    warning: vi.fn<Logger['warning']>(),
  } satisfies Logger;
}

export interface FakeApiState {
  files: PullFile[];
  issueComments: IssueComment[];
  reviewComments: ReviewComment[];
}

export function makeApi(state: Partial<FakeApiState> = {}) {
  const files = state.files ?? [];
  const issueComments = state.issueComments ?? [];
  const reviewComments = state.reviewComments ?? [];
  let nextId = 1000;
  const api = {
    listPullFiles: vi.fn<GitHubApi['listPullFiles']>(async () => files),
    listIssueComments: vi.fn<GitHubApi['listIssueComments']>(async () => issueComments),
    createIssueComment: vi.fn<GitHubApi['createIssueComment']>(async () => ({ id: nextId++ })),
    updateIssueComment: vi.fn<GitHubApi['updateIssueComment']>(async (_ref, id) => ({ id })),
    listReviewComments: vi.fn<GitHubApi['listReviewComments']>(async () => reviewComments),
    createReview: vi.fn<GitHubApi['createReview']>(async () => undefined),
    createReviewComment: vi.fn<GitHubApi['createReviewComment']>(async () => undefined),
  } satisfies GitHubApi;
  return api;
}
