import { isSeverity, type Severity } from './severity.js';

export const MODES = ['summary', 'review', 'both'] as const;
export type Mode = (typeof MODES)[number];

export type FailOn = Severity | 'none';

export interface Config {
  apiKey: string;
  model: string;
  baseUrl: string;
  mode: Mode;
  maxInlineComments: number;
  maxDiffChars: number;
  maxChunks: number;
  exclude: string[];
  language: string;
  systemPromptExtra: string;
  githubToken: string;
  failOn: FailOn;
  skipDraft: boolean;
  skipBots: boolean;
  timeoutMs: number;
}

export const DEFAULT_EXCLUDE: readonly string[] = [
  '**/package-lock.json',
  '**/npm-shrinkwrap.json',
  '**/pnpm-lock.yaml',
  '**/*.lock',
  '**/go.sum',
  '**/dist/**',
  '**/build/**',
  '**/vendor/**',
  '**/*.min.js',
  '**/*.min.css',
  '**/*.map',
  '**/*.snap',
];

export const DEFAULTS = {
  model: 'gpt-4.1-mini',
  baseUrl: 'https://api.openai.com/v1',
  mode: 'both' as Mode,
  maxInlineComments: 10,
  maxDiffChars: 60_000,
  maxChunks: 5,
  language: 'English',
  failOn: 'none' as FailOn,
  timeoutSeconds: 120,
};

export type InputReader = (name: string) => string;

/** Splits a multi-line or comma-separated input into trimmed entries. Lines starting with # are ignored. */
export function parseList(value: string): string[] {
  return value
    .split(/[\n,]/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0 && !entry.startsWith('#'));
}

export function parseBoolean(name: string, value: string, fallback: boolean): boolean {
  const normalized = value.trim().toLowerCase();
  if (normalized === '') return fallback;
  if (['true', 'yes', '1', 'on'].includes(normalized)) return true;
  if (['false', 'no', '0', 'off'].includes(normalized)) return false;
  throw new Error(`Input "${name}" must be true or false, got "${value}".`);
}

export function parseInteger(
  name: string,
  value: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const trimmed = value.trim();
  if (trimmed === '') return fallback;
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`Input "${name}" must be a whole number, got "${value}".`);
  }
  const parsed = Number(trimmed);
  if (parsed < min || parsed > max) {
    throw new Error(`Input "${name}" must be between ${min} and ${max}, got ${parsed}.`);
  }
  return parsed;
}

function parseMode(value: string): Mode {
  const normalized = value.trim().toLowerCase();
  if (normalized === '') return DEFAULTS.mode;
  if ((MODES as readonly string[]).includes(normalized)) return normalized as Mode;
  throw new Error(`Input "mode" must be one of ${MODES.join(', ')}, got "${value}".`);
}

function parseFailOn(value: string): FailOn {
  const normalized = value.trim().toLowerCase();
  if (normalized === '' || normalized === 'none') return 'none';
  if (isSeverity(normalized)) return normalized;
  throw new Error(
    `Input "fail-on" must be none, info, low, medium, high or critical, got "${value}".`,
  );
}

function parseBaseUrl(value: string): string {
  const raw = value.trim() === '' ? DEFAULTS.baseUrl : value.trim();
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('Input "base-url" is not a valid URL.');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('Input "base-url" must use http or https.');
  }
  return raw.replace(/\/+$/, '');
}

/**
 * Reads and validates all action inputs. The API key may be empty here;
 * the caller decides whether that is an error (it is expected for fork PRs).
 */
export function readConfig(read: InputReader): Config {
  const excludeRaw = read('exclude');
  return {
    apiKey: read('api-key').trim(),
    model: read('model').trim() || DEFAULTS.model,
    baseUrl: parseBaseUrl(read('base-url')),
    mode: parseMode(read('mode')),
    maxInlineComments: parseInteger(
      'max-inline-comments',
      read('max-inline-comments'),
      DEFAULTS.maxInlineComments,
      0,
      100,
    ),
    maxDiffChars: parseInteger(
      'max-diff-chars',
      read('max-diff-chars'),
      DEFAULTS.maxDiffChars,
      1_000,
      2_000_000,
    ),
    maxChunks: parseInteger('max-chunks', read('max-chunks'), DEFAULTS.maxChunks, 1, 50),
    exclude: excludeRaw.trim() === '' ? [...DEFAULT_EXCLUDE] : parseList(excludeRaw),
    language: read('language').trim() || DEFAULTS.language,
    systemPromptExtra: read('system-prompt-extra').trim(),
    githubToken: read('github-token').trim(),
    failOn: parseFailOn(read('fail-on')),
    skipDraft: parseBoolean('skip-draft', read('skip-draft'), true),
    skipBots: parseBoolean('skip-bots', read('skip-bots'), true),
    timeoutMs:
      parseInteger('timeout-seconds', read('timeout-seconds'), DEFAULTS.timeoutSeconds, 5, 900) *
      1000,
  };
}
