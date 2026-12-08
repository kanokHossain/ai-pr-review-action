import { z } from 'zod';
import { SEVERITIES } from './severity.js';

const severity = z.preprocess(
  (value) => (typeof value === 'string' ? value.trim().toLowerCase() : value),
  z.enum(SEVERITIES),
);

export const FindingSchema = z.object({
  file: z.string().trim().min(1),
  line: z.coerce.number().int().positive(),
  severity,
  message: z.string().trim().min(1),
});

export const ReviewSchema = z.object({
  summary: z.string().trim(),
  findings: z.array(FindingSchema).default([]),
});

export type Finding = z.infer<typeof FindingSchema>;
export type ModelReview = z.infer<typeof ReviewSchema>;

export type ParseResult = { ok: true; value: ModelReview } | { ok: false; error: string };

/** Removes a surrounding markdown code fence, which some models add despite instructions. */
export function stripCodeFence(text: string): string {
  const trimmed = text.trim();
  const fenced = /^```[a-zA-Z]*\s*\n?([\s\S]*?)\n?\s*```$/.exec(trimmed);
  return fenced?.[1] !== undefined ? fenced[1].trim() : trimmed;
}

function parseJson(text: string): { ok: true; data: unknown } | { ok: false } {
  try {
    return { ok: true, data: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}

function formatIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 5)
    .map((issue) => {
      const path = issue.path.map((part) => String(part)).join('.');
      return `${path === '' ? '(root)' : path}: ${issue.message}`;
    })
    .join('; ');
}

/**
 * Parses and validates the model's reply. Accepts a bare JSON object, a fenced
 * JSON block, or a JSON object surrounded by stray text.
 */
export function parseReviewResponse(text: string): ParseResult {
  const candidate = stripCodeFence(text);
  let parsed = parseJson(candidate);
  if (!parsed.ok) {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start !== -1 && end > start) parsed = parseJson(candidate.slice(start, end + 1));
  }
  if (!parsed.ok) return { ok: false, error: 'the reply is not valid JSON' };

  const result = ReviewSchema.safeParse(parsed.data);
  if (!result.success) {
    return {
      ok: false,
      error: `the JSON does not match the schema (${formatIssues(result.error)})`,
    };
  }
  return { ok: true, value: result.data };
}
