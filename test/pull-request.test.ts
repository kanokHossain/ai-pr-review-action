import { describe, expect, it } from 'vitest';
import { isBotAuthor, parsePullRequest, skipReason } from '../src/pull-request.js';
import { makePr } from './helpers.js';

const payload = {
  number: 12,
  title: 'Add cache',
  body: null,
  draft: false,
  user: { login: 'octocat', type: 'User' },
  head: { sha: 'abc123', repo: { full_name: 'someone/widgets' } },
  base: { repo: { full_name: 'acme/widgets' } },
};

describe('parsePullRequest', () => {
  it('extracts the fields the action needs', () => {
    expect(parsePullRequest(payload)).toEqual({
      number: 12,
      title: 'Add cache',
      body: '',
      draft: false,
      headSha: 'abc123',
      authorLogin: 'octocat',
      authorType: 'User',
      isFork: true,
    });
  });

  it('treats a missing head repo (deleted fork) as not comparable', () => {
    const pr = parsePullRequest({ ...payload, head: { sha: 'abc', repo: null } });
    expect(pr.isFork).toBe(false);
  });

  it('rejects an unusable payload', () => {
    expect(() => parsePullRequest({ number: 'x' })).toThrow(/pull_request/);
  });
});

describe('skipReason', () => {
  const defaults = { skipDraft: true, skipBots: true };

  it('reviews a normal pull request', () => {
    expect(skipReason(makePr(), defaults)).toBeUndefined();
  });

  it('skips drafts unless disabled', () => {
    expect(skipReason(makePr({ draft: true }), defaults)).toMatch(/draft/);
    expect(skipReason(makePr({ draft: true }), { ...defaults, skipDraft: false })).toBeUndefined();
  });

  it('skips bots unless disabled', () => {
    const bot = makePr({ authorLogin: 'dependabot[bot]', authorType: 'Bot' });
    expect(skipReason(bot, defaults)).toMatch(/bot/);
    expect(skipReason(bot, { ...defaults, skipBots: false })).toBeUndefined();
  });
});

describe('isBotAuthor', () => {
  it('recognises bots by type or login suffix', () => {
    expect(isBotAuthor({ authorLogin: 'renovate[bot]', authorType: 'User' })).toBe(true);
    expect(isBotAuthor({ authorLogin: 'x', authorType: 'Bot' })).toBe(true);
    expect(isBotAuthor({ authorLogin: 'octocat', authorType: 'User' })).toBe(false);
  });
});
