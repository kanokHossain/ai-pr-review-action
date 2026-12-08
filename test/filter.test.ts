import { describe, expect, it } from 'vitest';
import { isExcluded } from '../src/filter.js';
import { DEFAULT_EXCLUDE } from '../src/inputs.js';

describe('isExcluded', () => {
  it.each([
    'package-lock.json',
    'apps/web/package-lock.json',
    'pnpm-lock.yaml',
    'yarn.lock',
    'Cargo.lock',
    'services/api/go.sum',
    'dist/index.js',
    'packages/ui/dist/button.js',
    'public/vendor.min.js',
    'styles/site.min.css',
    'dist/index.js.map',
    'src/__snapshots__/app.test.ts.snap',
  ])('excludes %s with the default patterns', (path) => {
    expect(isExcluded(path, DEFAULT_EXCLUDE)).toBe(true);
  });

  it.each(['src/index.ts', 'README.md', 'distribution/notes.md', 'src/lockfile.ts'])(
    'keeps %s with the default patterns',
    (path) => {
      expect(isExcluded(path, DEFAULT_EXCLUDE)).toBe(false);
    },
  );

  it('matches a pattern without a slash at any depth', () => {
    expect(isExcluded('a/b/c/schema.generated.ts', ['*.generated.ts'])).toBe(true);
  });

  it('anchors a pattern with a slash to the repository root', () => {
    expect(isExcluded('docs/api.md', ['docs/*.md'])).toBe(true);
    expect(isExcluded('site/docs/api.md', ['docs/*.md'])).toBe(false);
  });

  it('lets a later negated pattern re-include a file', () => {
    const patterns = ['**/dist/**', '!**/dist/keep.js'];
    expect(isExcluded('dist/drop.js', patterns)).toBe(true);
    expect(isExcluded('dist/keep.js', patterns)).toBe(false);
  });

  it('matches dotfiles', () => {
    expect(isExcluded('.github/workflows/ci.yml', ['.github/**'])).toBe(true);
  });

  it('excludes nothing with an empty list', () => {
    expect(isExcluded('package-lock.json', [])).toBe(false);
  });
});
