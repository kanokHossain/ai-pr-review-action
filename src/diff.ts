export type DiffLineKind = 'add' | 'del' | 'context';

export interface DiffLine {
  kind: DiffLineKind;
  content: string;
  /** Line number in the old file (deleted and context lines). */
  oldLine?: number;
  /** Line number in the new file (added and context lines). */
  newLine?: number;
  /** GitHub "position": lines below the first hunk header, counting later headers. */
  position: number;
}

export interface Hunk {
  header: string;
  lines: DiffLine[];
}

export interface ParsedPatch {
  hunks: Hunk[];
  /** New-file line number -> diff position, for every line that can take a RIGHT-side comment. */
  rightLines: Map<number, number>;
  /** Subset of `rightLines` that were added in this change. */
  addedLines: Set<number>;
}

const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/** Parses the `patch` field GitHub returns for a pull request file. */
export function parsePatch(patch: string): ParsedPatch {
  const hunks: Hunk[] = [];
  const rightLines = new Map<number, number>();
  const addedLines = new Set<number>();

  let current: Hunk | undefined;
  let oldLine = 0;
  let newLine = 0;
  let position = 0;
  let seenFirstHeader = false;

  const rows = patch.split('\n');
  // A trailing newline produces an empty final row that is not part of the diff.
  if (rows.length > 0 && rows[rows.length - 1] === '') rows.pop();

  for (const row of rows) {
    const header = HUNK_HEADER.exec(row);
    if (header) {
      if (seenFirstHeader) position += 1;
      seenFirstHeader = true;
      oldLine = Number(header[1]);
      newLine = Number(header[2]);
      current = { header: row, lines: [] };
      hunks.push(current);
      continue;
    }
    if (!current) continue;
    position += 1;

    const marker = row.charAt(0);
    const content = row.slice(1);
    if (marker === '+') {
      current.lines.push({ kind: 'add', content, newLine, position });
      rightLines.set(newLine, position);
      addedLines.add(newLine);
      newLine += 1;
    } else if (marker === '-') {
      current.lines.push({ kind: 'del', content, oldLine, position });
      oldLine += 1;
    } else if (marker === '\\') {
      // "\ No newline at end of file" occupies a position but no file line.
    } else {
      current.lines.push({ kind: 'context', content, oldLine, newLine, position });
      rightLines.set(newLine, position);
      oldLine += 1;
      newLine += 1;
    }
  }

  return { hunks, rightLines, addedLines };
}

export interface PromptFile {
  path: string;
  header: string;
  hunks: string[];
}

const NUMBER_WIDTH = 6;

function renderLine(line: DiffLine): string {
  const number =
    line.newLine === undefined
      ? ' '.repeat(NUMBER_WIDTH)
      : String(line.newLine).padStart(NUMBER_WIDTH);
  const marker = line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' ';
  return `${number} ${marker} ${line.content}`;
}

export function renderHunk(hunk: Hunk): string {
  return [hunk.header, ...hunk.lines.map(renderLine)].join('\n');
}

export interface FileMeta {
  path: string;
  status: string;
  additions: number;
  deletions: number;
  previousPath?: string | undefined;
}

export function fileHeader(meta: FileMeta, continued = false): string {
  const change = continued
    ? 'continued from the previous part'
    : `${meta.status} (+${meta.additions} -${meta.deletions})` +
      (meta.previousPath ? `, renamed from ${meta.previousPath}` : '');
  return `File: ${meta.path}\nChange: ${change}`;
}

/** Renders a parsed patch with new-file line numbers so the model can cite exact lines. */
export function toPromptFile(meta: FileMeta, parsed: ParsedPatch): PromptFile {
  return {
    path: meta.path,
    header: fileHeader(meta),
    hunks: parsed.hunks.map(renderHunk),
  };
}

export interface Chunk {
  text: string;
  files: string[];
}

const TRUNCATION_RESERVE = 80;
const FILE_SEPARATOR = '\n\n';

export function truncateText(text: string, budget: number): string {
  if (text.length <= budget) return text;
  const lines = text.split('\n');
  const kept: string[] = [];
  let used = 0;
  const limit = Math.max(0, budget - TRUNCATION_RESERVE);
  for (const line of lines) {
    if (used + line.length + 1 > limit) break;
    kept.push(line);
    used += line.length + 1;
  }
  const omitted = lines.length - kept.length;
  kept.push(`... (truncated: ${omitted} more line${omitted === 1 ? '' : 's'} not shown)`);
  return kept.join('\n');
}

interface Piece {
  path: string;
  text: string;
}

function splitFile(file: PromptFile, maxChars: number): Piece[] {
  const full = [file.header, ...file.hunks].join('\n');
  if (full.length <= maxChars) return [{ path: file.path, text: full }];

  const continuedHeader = `File: ${file.path}\nChange: continued from the previous part`;
  const pieces: Piece[] = [];
  let current = file.header;
  let currentHasHunk = false;
  // Every piece starts with one of the two headers, so budget for the longer one.
  const budget = maxChars - Math.max(file.header.length, continuedHeader.length) - 1;

  for (const hunk of file.hunks) {
    const body = truncateText(hunk, budget);
    if (currentHasHunk && current.length + 1 + body.length > maxChars) {
      pieces.push({ path: file.path, text: current });
      current = continuedHeader;
    }
    current = `${current}\n${body}`;
    currentHasHunk = true;
  }
  if (currentHasHunk) pieces.push({ path: file.path, text: current });
  return pieces;
}

/**
 * Packs rendered files into chunks of at most `maxChars` characters each.
 * Files that do not fit on their own are split at hunk boundaries, and a single
 * hunk that is still too large is truncated with a visible marker.
 */
export function chunkFiles(files: readonly PromptFile[], maxChars: number): Chunk[] {
  const chunks: Chunk[] = [];
  let text = '';
  let paths: string[] = [];

  const flush = (): void => {
    if (text !== '') chunks.push({ text, files: paths });
    text = '';
    paths = [];
  };

  for (const file of files) {
    for (const piece of splitFile(file, maxChars)) {
      const addition = text === '' ? piece.text : FILE_SEPARATOR + piece.text;
      if (text !== '' && text.length + addition.length > maxChars) {
        flush();
        text = piece.text;
      } else {
        text += addition;
      }
      if (!paths.includes(piece.path)) paths.push(piece.path);
    }
  }
  flush();
  return chunks;
}
