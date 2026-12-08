import { describe, expect, it } from 'vitest';
import {
  chunkFiles,
  parsePatch,
  toPromptFile,
  truncateText,
  type PromptFile,
} from '../src/diff.js';
import { PATCH_APP } from './helpers.js';

describe('parsePatch', () => {
  const parsed = parsePatch(PATCH_APP);

  it('splits hunks', () => {
    expect(parsed.hunks).toHaveLength(2);
    expect(parsed.hunks[1]!.header).toBe('@@ -20,3 +21,4 @@ export function other() {');
  });

  it('tracks new-file line numbers for added and context lines', () => {
    expect([...parsed.rightLines.keys()]).toEqual([1, 2, 3, 4, 5, 21, 22, 23, 24]);
    expect([...parsed.addedLines]).toEqual([2, 3, 22]);
  });

  it('computes GitHub diff positions, counting later hunk headers', () => {
    // Position 1 is the line below the first header. The removed line is position 2.
    expect(parsed.rightLines.get(1)).toBe(1);
    expect(parsed.rightLines.get(2)).toBe(3);
    expect(parsed.rightLines.get(5)).toBe(6);
    // The second header takes position 7, so its first line is position 8.
    expect(parsed.rightLines.get(21)).toBe(8);
    expect(parsed.rightLines.get(22)).toBe(9);
  });

  it('gives removed lines an old line number only', () => {
    const removed = parsed.hunks[0]!.lines.find((line) => line.kind === 'del')!;
    expect(removed.oldLine).toBe(2);
    expect(removed.newLine).toBeUndefined();
  });

  it('ignores "no newline" markers but counts their position', () => {
    const patch = ['@@ -1 +1 @@', '-a', '\\ No newline at end of file', '+b'].join('\n');
    const result = parsePatch(patch);
    expect(result.rightLines.get(1)).toBe(3);
  });

  it('handles single-line hunk headers and a trailing newline', () => {
    const result = parsePatch('@@ -0,0 +1 @@\n+hello\n');
    expect([...result.rightLines.entries()]).toEqual([[1, 1]]);
  });
});

describe('toPromptFile', () => {
  it('renders new-file line numbers and markers', () => {
    const file = toPromptFile(
      { path: 'src/app.ts', status: 'modified', additions: 3, deletions: 1 },
      parsePatch(PATCH_APP),
    );
    expect(file.header).toBe('File: src/app.ts\nChange: modified (+3 -1)');
    expect(file.hunks[0]).toContain('     3 +   if (!id) return null;');
    expect(file.hunks[0]).toContain('       - export function find(id) {');
    expect(file.hunks[0]).toContain("     1   import { db } from './db';");
  });

  it('mentions renames', () => {
    const file = toPromptFile(
      { path: 'b.ts', status: 'renamed', additions: 1, deletions: 0, previousPath: 'a.ts' },
      parsePatch('@@ -1 +1,2 @@\n x\n+y'),
    );
    expect(file.header).toContain('renamed from a.ts');
  });
});

function promptFile(path: string, hunkSizes: number[]): PromptFile {
  return {
    path,
    header: `File: ${path}\nChange: modified (+1 -0)`,
    hunks: hunkSizes.map((size, i) => {
      const lines = [`@@ -${i * 100 + 1},1 +${i * 100 + 1},1 @@`];
      while (lines.join('\n').length < size) lines.push(`${String(i).padStart(6)} + x`);
      return lines.join('\n');
    }),
  };
}

describe('chunkFiles', () => {
  it('packs small files into one chunk', () => {
    const chunks = chunkFiles([promptFile('a.ts', [100]), promptFile('b.ts', [100])], 5_000);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]!.files).toEqual(['a.ts', 'b.ts']);
    expect(chunks[0]!.text).toContain('File: a.ts');
    expect(chunks[0]!.text).toContain('File: b.ts');
  });

  it('starts a new chunk when the next file does not fit', () => {
    const chunks = chunkFiles(
      [promptFile('a.ts', [1_500]), promptFile('b.ts', [1_500]), promptFile('c.ts', [500])],
      2_200,
    );
    expect(chunks.map((chunk) => chunk.files)).toEqual([['a.ts'], ['b.ts', 'c.ts']]);
  });

  it('splits a large file at hunk boundaries and repeats the file header', () => {
    const chunks = chunkFiles([promptFile('big.ts', [1_500, 1_500, 1_500])], 2_000);
    expect(chunks).toHaveLength(3);
    for (const chunk of chunks) {
      expect(chunk.files).toEqual(['big.ts']);
      expect(chunk.text.startsWith('File: big.ts\n')).toBe(true);
    }
    expect(chunks[1]!.text).toContain('continued from the previous part');
  });

  it('truncates a single hunk that is larger than the limit', () => {
    const chunks = chunkFiles([promptFile('huge.ts', [10_000])], 2_000);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]!.text).toMatch(/\.\.\. \(truncated: \d+ more lines not shown\)$/);
  });

  it('never exceeds the limit', () => {
    const files = [
      promptFile('a.ts', [300, 4_000, 900]),
      promptFile('b.ts', [1_999]),
      promptFile('c.ts', [50, 50, 50]),
      promptFile('d.ts', [2_500, 10]),
    ];
    for (const limit of [1_000, 1_500, 2_000, 3_000, 10_000]) {
      for (const chunk of chunkFiles(files, limit)) {
        expect(chunk.text.length).toBeLessThanOrEqual(limit);
      }
    }
  });

  it('returns no chunks for no files', () => {
    expect(chunkFiles([], 1_000)).toEqual([]);
  });
});

describe('truncateText', () => {
  it('returns short text unchanged', () => {
    expect(truncateText('abc', 10)).toBe('abc');
  });
});
