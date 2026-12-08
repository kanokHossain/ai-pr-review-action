import { describe, expect, it } from 'vitest';
import { parseReviewResponse, stripCodeFence } from '../src/schema.js';

const valid = {
  summary: 'Adds a guard.',
  findings: [{ file: 'src/app.ts', line: 3, severity: 'high', message: 'Null is not handled.' }],
};

describe('parseReviewResponse', () => {
  it('accepts a plain JSON object', () => {
    const result = parseReviewResponse(JSON.stringify(valid));
    expect(result).toEqual({ ok: true, value: valid });
  });

  it('accepts a fenced JSON block', () => {
    const result = parseReviewResponse('```json\n' + JSON.stringify(valid) + '\n```');
    expect(result.ok).toBe(true);
  });

  it('accepts JSON surrounded by stray prose', () => {
    const result = parseReviewResponse(`Here you go:\n${JSON.stringify(valid)}\nThanks.`);
    expect(result.ok).toBe(true);
  });

  it('normalizes severity case and numeric strings', () => {
    const result = parseReviewResponse(
      JSON.stringify({
        summary: 's',
        findings: [{ file: 'a.ts', line: '12', severity: ' HIGH ', message: 'm' }],
      }),
    );
    expect(result.ok && result.value.findings[0]).toEqual({
      file: 'a.ts',
      line: 12,
      severity: 'high',
      message: 'm',
    });
  });

  it('defaults findings to an empty list and ignores unknown keys', () => {
    const result = parseReviewResponse('{"summary": "ok", "extra": true}');
    expect(result).toEqual({ ok: true, value: { summary: 'ok', findings: [] } });
  });

  it('rejects text that is not JSON', () => {
    const result = parseReviewResponse('I could not review this.');
    expect(result).toEqual({ ok: false, error: 'the reply is not valid JSON' });
  });

  it('rejects an unknown severity with a readable error', () => {
    const result = parseReviewResponse(
      JSON.stringify({
        summary: 's',
        findings: [{ file: 'a', line: 1, severity: 'urgent', message: 'm' }],
      }),
    );
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toContain('findings.0.severity');
  });

  it('rejects non-positive or fractional lines', () => {
    for (const line of [0, -3, 1.5]) {
      const result = parseReviewResponse(
        JSON.stringify({
          summary: 's',
          findings: [{ file: 'a', line, severity: 'low', message: 'm' }],
        }),
      );
      expect(result.ok).toBe(false);
    }
  });

  it('rejects a missing summary', () => {
    expect(parseReviewResponse('{"findings": []}').ok).toBe(false);
  });
});

describe('stripCodeFence', () => {
  it('leaves unfenced text alone', () => {
    expect(stripCodeFence('  {"a":1} ')).toBe('{"a":1}');
  });

  it('removes a bare fence', () => {
    expect(stripCodeFence('```\n{"a":1}\n```')).toBe('{"a":1}');
  });
});
