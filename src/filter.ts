import { minimatch } from 'minimatch';

/**
 * Returns true when `path` is excluded by the given glob patterns.
 *
 * - Patterns are evaluated in order; the last matching pattern wins.
 * - A pattern starting with `!` re-includes paths matched by an earlier pattern.
 * - A pattern without a slash (for example `*.lock`) matches the file name at any depth.
 */
export function isExcluded(path: string, patterns: readonly string[]): boolean {
  let excluded = false;
  for (const raw of patterns) {
    const negated = raw.startsWith('!');
    const pattern = negated ? raw.slice(1) : raw;
    if (pattern === '') continue;
    const matched = minimatch(path, pattern, {
      dot: true,
      matchBase: !pattern.includes('/'),
    });
    if (matched) excluded = !negated;
  }
  return excluded;
}
