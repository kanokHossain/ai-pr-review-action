import { describe, expect, it, vi } from 'vitest';
import { createGitHubApi, type Octokit } from '../src/github.js';

function fakeOctokit() {
  const rest = {
    pulls: {
      listFiles: vi.fn(),
      listReviewComments: vi.fn(),
      createReview: vi.fn().mockResolvedValue({ data: {} }),
      createReviewComment: vi.fn().mockResolvedValue({ data: {} }),
    },
    issues: {
      listComments: vi.fn(),
      createComment: vi.fn().mockResolvedValue({ data: { id: 11 } }),
      updateComment: vi.fn().mockResolvedValue({ data: { id: 12 } }),
    },
  };
  const paginate = vi.fn(async (method: unknown) => {
    if (method === rest.pulls.listFiles) {
      return [
        { filename: 'a.ts', status: 'modified', additions: 1, deletions: 0, patch: '@@', sha: 'x' },
      ];
    }
    if (method === rest.issues.listComments) return [{ id: 1, body: 'hi', user: { login: 'u' } }];
    if (method === rest.pulls.listReviewComments) return [{ id: 2, body: 'b', path: 'a.ts' }];
    return [];
  });
  return { rest, paginate };
}

const ref = { owner: 'acme', repo: 'widgets' };

describe('createGitHubApi', () => {
  it('paginates pull request files and keeps only the needed fields', async () => {
    const octokit = fakeOctokit();
    const api = createGitHubApi(octokit as unknown as Octokit);
    const files = await api.listPullFiles(ref, 7);
    expect(octokit.paginate).toHaveBeenCalledWith(octokit.rest.pulls.listFiles, {
      owner: 'acme',
      repo: 'widgets',
      pull_number: 7,
      per_page: 100,
    });
    expect(files).toEqual([
      {
        filename: 'a.ts',
        status: 'modified',
        additions: 1,
        deletions: 0,
        patch: '@@',
        previous_filename: undefined,
      },
    ]);
  });

  it('creates and updates issue comments', async () => {
    const octokit = fakeOctokit();
    const api = createGitHubApi(octokit as unknown as Octokit);
    expect(await api.listIssueComments(ref, 7)).toEqual([{ id: 1, body: 'hi' }]);
    expect(await api.createIssueComment(ref, 7, 'body')).toEqual({ id: 11 });
    expect(octokit.rest.issues.createComment).toHaveBeenCalledWith({
      ...ref,
      issue_number: 7,
      body: 'body',
    });
    expect(await api.updateIssueComment(ref, 12, 'new')).toEqual({ id: 12 });
    expect(octokit.rest.issues.updateComment).toHaveBeenCalledWith({
      ...ref,
      comment_id: 12,
      body: 'new',
    });
  });

  it('creates a COMMENT review pinned to the head commit', async () => {
    const octokit = fakeOctokit();
    const api = createGitHubApi(octokit as unknown as Octokit);
    const comment = { path: 'a.ts', line: 3, side: 'RIGHT' as const, body: 'x' };
    await api.createReview(ref, 7, 'sha', 'summary', [comment]);
    expect(octokit.rest.pulls.createReview).toHaveBeenCalledWith({
      ...ref,
      pull_number: 7,
      commit_id: 'sha',
      event: 'COMMENT',
      body: 'summary',
      comments: [comment],
    });
    await api.createReviewComment(ref, 7, 'sha', comment);
    expect(octokit.rest.pulls.createReviewComment).toHaveBeenCalledWith({
      ...ref,
      pull_number: 7,
      commit_id: 'sha',
      ...comment,
    });
    expect(await api.listReviewComments(ref, 7)).toEqual([{ id: 2, body: 'b', path: 'a.ts' }]);
  });
});
