import { describe, expect, it } from 'vitest';
import { parsePatch, type ParsedPatch } from '../src/diff.js';
import { mapFindings, resolvePath } from '../src/mapping.js';
import type { Finding } from '../src/schema.js';
import { PATCH_APP } from './helpers.js';

const files = new Map<string, ParsedPatch>([
  ['src/app.ts', parsePatch(PATCH_APP)],
  ['src/api/client.ts', parsePatch('@@ -1 +1,2 @@\n a\n+b')],
]);

const finding = (overrides: Partial<Finding>): Finding => ({
  file: 'src/app.ts',
  line: 3,
  severity: 'medium',
  message: 'Check this.',
  ...overrides,
});

describe('resolvePath', () => {
  it('matches exact paths', () => {
    expect(resolvePath('src/app.ts', files)).toBe('src/app.ts');
  });

  it('strips ./ and git a/ b/ prefixes', () => {
    expect(resolvePath('./src/app.ts', files)).toBe('src/app.ts');
    expect(resolvePath('b/src/app.ts', files)).toBe('src/app.ts');
  });

  it('accepts a unique suffix', () => {
    expect(resolvePath('client.ts', files)).toBe('src/api/client.ts');
    expect(resolvePath('api/client.ts', files)).toBe('src/api/client.ts');
  });

  it('returns undefined for unknown files', () => {
    expect(resolvePath('src/other.ts', files)).toBeUndefined();
  });
});

describe('mapFindings', () => {
  it('maps findings on added and context lines to line and position', () => {
    const { mapped, dropped } = mapFindings(
      [finding({ line: 3 }), finding({ line: 21, severity: 'low' })],
      files,
    );
    expect(dropped).toEqual([]);
    expect(mapped).toEqual([
      {
        path: 'src/app.ts',
        line: 3,
        side: 'RIGHT',
        position: 4,
        severity: 'medium',
        message: 'Check this.',
      },
      {
        path: 'src/app.ts',
        line: 21,
        side: 'RIGHT',
        position: 8,
        severity: 'low',
        message: 'Check this.',
      },
    ]);
  });

  it('drops findings outside the diff instead of failing', () => {
    const outside = finding({ line: 10 });
    const unknownFile = finding({ file: 'nope.ts' });
    const { mapped, dropped } = mapFindings([outside, unknownFile, finding({ line: 2 })], files);
    expect(mapped).toHaveLength(1);
    expect(dropped).toEqual([outside, unknownFile]);
  });

  it('removes exact duplicates', () => {
    const { mapped } = mapFindings([finding({}), finding({})], files);
    expect(mapped).toHaveLength(1);
  });

  it('sorts by severity, then path, then line', () => {
    const { mapped } = mapFindings(
      [
        finding({ line: 5, severity: 'low' }),
        finding({ file: 'src/api/client.ts', line: 2, severity: 'critical' }),
        finding({ line: 2, severity: 'low' }),
      ],
      files,
    );
    expect(mapped.map((item) => `${item.severity}:${item.path}:${item.line}`)).toEqual([
      'critical:src/api/client.ts:2',
      'low:src/app.ts:2',
      'low:src/app.ts:5',
    ]);
  });
});
