import { describe, expect, it } from 'vitest';
import { DEFAULT_EXCLUDE, DEFAULTS, parseList, readConfig } from '../src/inputs.js';

function reader(values: Record<string, string>) {
  return (name: string): string => values[name] ?? '';
}

describe('readConfig', () => {
  it('applies defaults for empty inputs', () => {
    const config = readConfig(reader({ 'api-key': ' key ', 'github-token': 't' }));
    expect(config).toMatchObject({
      apiKey: 'key',
      model: DEFAULTS.model,
      baseUrl: DEFAULTS.baseUrl,
      mode: 'both',
      maxInlineComments: 10,
      maxDiffChars: 60_000,
      maxChunks: 5,
      exclude: [...DEFAULT_EXCLUDE],
      language: 'English',
      failOn: 'none',
      skipDraft: true,
      skipBots: true,
      timeoutMs: 120_000,
    });
  });

  it('parses explicit values', () => {
    const config = readConfig(
      reader({
        'api-key': 'k',
        model: 'llama3.1',
        'base-url': 'http://localhost:11434/v1/',
        mode: 'Review',
        'max-inline-comments': '0',
        'max-diff-chars': '20000',
        exclude: '**/*.generated.ts\n# comment\n docs/**, ',
        language: 'German',
        'system-prompt-extra': 'Prefer composition.',
        'fail-on': 'HIGH',
        'skip-draft': 'false',
        'skip-bots': 'no',
        'timeout-seconds': '60',
      }),
    );
    expect(config).toMatchObject({
      model: 'llama3.1',
      baseUrl: 'http://localhost:11434/v1',
      mode: 'review',
      maxInlineComments: 0,
      maxDiffChars: 20_000,
      exclude: ['**/*.generated.ts', 'docs/**'],
      language: 'German',
      systemPromptExtra: 'Prefer composition.',
      failOn: 'high',
      skipDraft: false,
      skipBots: false,
      timeoutMs: 60_000,
    });
  });

  it.each([
    [{ mode: 'everything' }, /mode/],
    [{ 'max-inline-comments': '-1' }, /whole number/],
    [{ 'max-diff-chars': '10' }, /between 1000/],
    [{ 'fail-on': 'severe' }, /fail-on/],
    [{ 'skip-draft': 'maybe' }, /true or false/],
    [{ 'base-url': 'not a url' }, /base-url/],
    [{ 'base-url': 'ftp://example.com' }, /http or https/],
  ])('rejects invalid input %o', (values, message) => {
    expect(() => readConfig(reader(values))).toThrow(message);
  });

  it('never includes the API key in validation errors', () => {
    try {
      readConfig(reader({ 'api-key': 'sk-very-secret', mode: 'bad' }));
    } catch (error) {
      expect(String(error)).not.toContain('sk-very-secret');
    }
  });
});

describe('parseList', () => {
  it('splits on newlines and commas and drops blanks and comments', () => {
    expect(parseList('a, b\n\n# skip\n c ')).toEqual(['a', 'b', 'c']);
  });
});
