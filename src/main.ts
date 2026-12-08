import * as core from '@actions/core';
import * as github from '@actions/github';
import { createGitHubApi } from './github.js';
import { readConfig } from './inputs.js';
import { ChatClient } from './llm.js';
import type { Logger } from './logger.js';
import { reviewPullRequest } from './pipeline.js';
import { parsePullRequest, skipReason } from './pull-request.js';
import { meetsThreshold } from './severity.js';

const logger: Logger = {
  debug: (message) => {
    core.debug(message);
  },
  info: (message) => {
    core.info(message);
  },
  warning: (message) => {
    core.warning(message);
  },
};

function setOutputs(summary: string, findingsCount: number): void {
  core.setOutput('summary', summary);
  core.setOutput('findings-count', findingsCount);
}

export async function run(): Promise<void> {
  try {
    const config = readConfig((name) => core.getInput(name));
    if (config.apiKey !== '') core.setSecret(config.apiKey);
    if (config.githubToken !== '') core.setSecret(config.githubToken);

    const context = github.context;
    if (context.payload.pull_request === undefined) {
      core.info(`Event "${context.eventName}" has no pull request; nothing to review.`);
      setOutputs('', 0);
      return;
    }

    const pr = parsePullRequest(context.payload.pull_request);
    const reason = skipReason(pr, config);
    if (reason !== undefined) {
      core.info(reason);
      setOutputs('', 0);
      return;
    }

    if (config.apiKey === '') {
      if (pr.isFork) {
        core.warning(
          'api-key is empty. Secrets are not passed to workflows triggered by pull requests from forks; ' +
            'skipping the review. See the README section on forks.',
        );
        setOutputs('', 0);
        return;
      }
      throw new Error('Input "api-key" is required.');
    }
    if (config.githubToken === '') throw new Error('Input "github-token" is required.');

    const api = createGitHubApi(github.getOctokit(config.githubToken));
    const chat = new ChatClient({
      baseUrl: config.baseUrl,
      apiKey: config.apiKey,
      model: config.model,
      timeoutMs: config.timeoutMs,
    });

    const result = await reviewPullRequest({
      api,
      chat,
      config,
      pr,
      repo: context.repo,
      serverUrl: context.serverUrl,
      logger,
    });

    setOutputs(result.summary, result.findings.length);

    if (process.env.GITHUB_STEP_SUMMARY) {
      await core.summary.addRaw(result.commentBody, true).write();
    }

    if (config.failOn !== 'none') {
      const threshold = config.failOn;
      const blocking = result.findings.filter((finding) =>
        meetsThreshold(finding.severity, threshold),
      ).length;
      if (blocking > 0) {
        core.setFailed(`${blocking} finding(s) at or above "${threshold}" severity.`);
      }
    }
  } catch (error) {
    core.setFailed(error instanceof Error ? error.message : String(error));
  }
}
