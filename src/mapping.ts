import type { ParsedPatch } from './diff.js';
import type { Finding } from './schema.js';
import { severityRank, type Severity } from './severity.js';

export interface MappedFinding {
  path: string;
  line: number;
  side: 'RIGHT';
  /** Diff position, kept for APIs and tooling that still use it. */
  position: number;
  severity: Severity;
  message: string;
}

export interface MappingResult {
  mapped: MappedFinding[];
  dropped: Finding[];
}

/** Resolves the path a model wrote to a path that exists in the diff, or undefined. */
export function resolvePath(
  raw: string,
  files: ReadonlyMap<string, ParsedPatch>,
): string | undefined {
  const candidates = [raw.trim()];
  const stripped = raw
    .trim()
    .replace(/^\.\//, '')
    .replace(/^[ab]\//, '');
  candidates.push(stripped);
  for (const candidate of candidates) {
    if (files.has(candidate)) return candidate;
  }
  // Fall back to a unique suffix match, e.g. "client.ts" for "src/api/client.ts".
  const suffixMatches = [...files.keys()].filter((path) => path.endsWith(`/${stripped}`));
  return suffixMatches.length === 1 ? suffixMatches[0] : undefined;
}

/**
 * Maps model findings onto lines that exist on the RIGHT side of the diff.
 * Findings on unknown files or on lines outside the diff are dropped, never fatal.
 * Duplicate findings (same file, line and message) are collapsed.
 */
export function mapFindings(
  findings: readonly Finding[],
  files: ReadonlyMap<string, ParsedPatch>,
): MappingResult {
  const mapped: MappedFinding[] = [];
  const dropped: Finding[] = [];
  const seen = new Set<string>();

  for (const finding of findings) {
    const path = resolvePath(finding.file, files);
    const patch = path === undefined ? undefined : files.get(path);
    const position = patch?.rightLines.get(finding.line);
    if (path === undefined || position === undefined) {
      dropped.push(finding);
      continue;
    }
    const key = `${path}\u0000${finding.line}\u0000${finding.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    mapped.push({
      path,
      line: finding.line,
      side: 'RIGHT',
      position,
      severity: finding.severity,
      message: finding.message,
    });
  }

  return { mapped: sortFindings(mapped), dropped };
}

/** Most severe first, then by path and line. */
export function sortFindings<T extends { severity: Severity; path: string; line: number }>(
  findings: readonly T[],
): T[] {
  return [...findings].sort(
    (a, b) =>
      severityRank(b.severity) - severityRank(a.severity) ||
      a.path.localeCompare(b.path) ||
      a.line - b.line,
  );
}
