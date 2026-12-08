import { describe, expect, it } from 'vitest';
import { escapeTableCell, fileLink, renderSummaryComment, SUMMARY_MARKER } from '../src/render.js';

const stats = {
  model: 'test-model',
  headSha: 'abcdef1234567890',
  filesChanged: 4,
  filesReviewed: 2,
  filesExcluded: 1,
  filesSkipped: 1,
  requests: 1,
  chunksNotReviewed: 0,
  findingsDropped: 0,
};
const link = { serverUrl: 'https://github.com', owner: 'acme', repo: 'widgets' };

describe('renderSummaryComment', () => {
  it('starts with the hidden marker and lists findings in a table', () => {
    const body = renderSummaryComment({
      summary: 'Adds caching.',
      findings: [
        {
          path: 'src/cache.ts',
          line: 14,
          side: 'RIGHT',
          position: 3,
          severity: 'high',
          message: 'Key | collides\nacross tenants.',
        },
      ],
      stats,
      link,
    });
    expect(body.startsWith(SUMMARY_MARKER)).toBe(true);
    expect(body).toContain('### Findings (1)');
    expect(body).toContain(
      '| High | [`src/cache.ts:14`](https://github.com/acme/widgets/blob/abcdef1234567890/src/cache.ts#L14) | Key \\| collides across tenants. |',
    );
    expect(body).toContain('- Files reviewed: 2 of 4 (1 excluded, 1 without a reviewable patch)');
  });

  it('says so when there are no findings and notes skipped work', () => {
    const body = renderSummaryComment({
      summary: '',
      findings: [],
      stats: { ...stats, chunksNotReviewed: 2, findingsDropped: 1 },
      link,
    });
    expect(body).toContain('_No summary was produced._');
    expect(body).toContain('No issues found in the reviewed changes.');
    expect(body).toContain('> 2 parts of the diff exceeded `max-chunks`');
    expect(body).toContain('> 1 finding pointed outside the diff');
  });
});

describe('escapeTableCell', () => {
  it('truncates long text', () => {
    expect(escapeTableCell('x'.repeat(20), 10)).toBe('xxxxxxx...');
  });
});

describe('fileLink', () => {
  it('encodes path segments', () => {
    expect(fileLink(link, 'sha', 'docs/a b.md', 3)).toBe(
      'https://github.com/acme/widgets/blob/sha/docs/a%20b.md#L3',
    );
  });
});
