import type { getOctokit } from '@actions/github';

export type Octokit = ReturnType<typeof getOctokit>;

export interface RepoRef {
  owner: string;
  repo: string;
}

export interface PullFile {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  patch?: string | undefined;
  previous_filename?: string | undefined;
}

export interface IssueComment {
  id: number;
  body?: string | null | undefined;
}

export interface ReviewComment {
  id: number;
  body: string;
  path: string;
}

export interface InlineCommentInput {
  path: string;
  line: number;
  side: 'RIGHT';
  body: string;
}

/** The small slice of the GitHub API this action uses. Keeps the core logic easy to test. */
export interface GitHubApi {
  listPullFiles(ref: RepoRef, pullNumber: number): Promise<PullFile[]>;
  listIssueComments(ref: RepoRef, issueNumber: number): Promise<IssueComment[]>;
  createIssueComment(ref: RepoRef, issueNumber: number, body: string): Promise<{ id: number }>;
  updateIssueComment(ref: RepoRef, commentId: number, body: string): Promise<{ id: number }>;
  listReviewComments(ref: RepoRef, pullNumber: number): Promise<ReviewComment[]>;
  createReview(
    ref: RepoRef,
    pullNumber: number,
    commitId: string,
    body: string,
    comments: InlineCommentInput[],
  ): Promise<void>;
  createReviewComment(
    ref: RepoRef,
    pullNumber: number,
    commitId: string,
    comment: InlineCommentInput,
  ): Promise<void>;
}

export function createGitHubApi(octokit: Octokit): GitHubApi {
  return {
    async listPullFiles(ref, pullNumber) {
      const files = await octokit.paginate(octokit.rest.pulls.listFiles, {
        ...ref,
        pull_number: pullNumber,
        per_page: 100,
      });
      return files.map((file) => ({
        filename: file.filename,
        status: file.status,
        additions: file.additions,
        deletions: file.deletions,
        patch: file.patch,
        previous_filename: file.previous_filename,
      }));
    },

    async listIssueComments(ref, issueNumber) {
      const comments = await octokit.paginate(octokit.rest.issues.listComments, {
        ...ref,
        issue_number: issueNumber,
        per_page: 100,
      });
      return comments.map((comment) => ({ id: comment.id, body: comment.body }));
    },

    async createIssueComment(ref, issueNumber, body) {
      const { data } = await octokit.rest.issues.createComment({
        ...ref,
        issue_number: issueNumber,
        body,
      });
      return { id: data.id };
    },

    async updateIssueComment(ref, commentId, body) {
      const { data } = await octokit.rest.issues.updateComment({
        ...ref,
        comment_id: commentId,
        body,
      });
      return { id: data.id };
    },

    async listReviewComments(ref, pullNumber) {
      const comments = await octokit.paginate(octokit.rest.pulls.listReviewComments, {
        ...ref,
        pull_number: pullNumber,
        per_page: 100,
      });
      return comments.map((comment) => ({
        id: comment.id,
        body: comment.body,
        path: comment.path,
      }));
    },

    async createReview(ref, pullNumber, commitId, body, comments) {
      await octokit.rest.pulls.createReview({
        ...ref,
        pull_number: pullNumber,
        commit_id: commitId,
        event: 'COMMENT',
        body,
        comments,
      });
    },

    async createReviewComment(ref, pullNumber, commitId, comment) {
      await octokit.rest.pulls.createReviewComment({
        ...ref,
        pull_number: pullNumber,
        commit_id: commitId,
        ...comment,
      });
    },
  };
}
