/*
 * A file with git's conflict marks, split into its plain lines and its
 * conflicts, and written back with each conflict settled. Used by the
 * merge editor in the page and by the server's resolveConflicts action.
 *
 * The marks, as git writes them:
 *
 *   <<<<<<< HEAD           start; after it the current side (ours)
 *   ||||||| base           only in diff3 style; after it the base
 *   =======                split; after it the incoming side (theirs)
 *   >>>>>>> feature        end
 */

/** Which side a conflict takes: current, incoming, or both (current first). */
export type ConflictPick = 'current' | 'incoming' | 'both';

/** A conflict's mark lines as they were written, so a conflict with no pick is written back the same. */
export interface ConflictMarks {
  start: string;
  base?: string;
  split: string;
  end: string;
}

export type ConflictPart =
  | { kind: 'text'; lines: string[] }
  | {
      kind: 'conflict';
      /** Counts from 0, in the file's order. */
      index: number;
      current: string[];
      incoming: string[];
      /** Only in diff3 style. */
      base?: string[];
      /** The words after the start mark ("HEAD") and after the end mark ("feature"). Empty when there are none. */
      currentLabel: string;
      incomingLabel: string;
      marks: ConflictMarks;
    };

export interface ConflictFile {
  parts: ConflictPart[];
  count: number;
  eol: '\n' | '\r\n';
  endsWithEol: boolean;
}

/** A mark line: its sign and the words after it. A trailing "\r" is not part of it. */
const MARK = /^(<{7}|\|{7}|={7}|>{7})(?: (.*))?$/;

function markOf(line: string): { sign: '<' | '|' | '=' | '>'; label?: string } | undefined {
  const match = MARK.exec(line.endsWith('\r') ? line.slice(0, -1) : line);
  if (!match) return undefined;
  return { sign: match[1][0] as '<' | '|' | '=' | '>', label: match[2] };
}

/** Puts every line of `from` at the end of `into` - no spread, so a long list cannot overflow the stack. */
function addAll(into: string[], from: readonly string[]): void {
  for (const line of from) into.push(line);
}

/**
 * The file split at git's conflict marks. Undefined when it has none, or
 * when the marks are broken (a start with no end, a start inside a
 * conflict, an end before the split).
 *
 * Line ends: when every line ends in "\r\n" the lines are kept without
 * the "\r" and `eol` is "\r\n". Otherwise `eol` is "\n" and any "\r"
 * stays in its line, so a file with mixed line ends is written back the
 * same.
 */
export function parseConflicts(text: string): ConflictFile | undefined {
  if (text === '') return undefined;

  const endsWithEol = text.endsWith('\n');
  const raw = text.split('\n');
  if (endsWithEol) raw.pop();

  // The lines with a line end after them: all but an unfinished last one.
  const ended = endsWithEol ? raw.length : raw.length - 1;
  const crlf = ended > 0 && raw.slice(0, ended).every((line) => line.endsWith('\r'));
  const lines = crlf ? raw.map((line, index) => (index < ended ? line.slice(0, -1) : line)) : raw;

  const parts: ConflictPart[] = [];
  let plain: string[] = [];
  let open: { current: string[]; base?: string[]; incoming: string[]; currentLabel: string; marks: Partial<ConflictMarks> } | undefined;
  let side: 'current' | 'base' | 'incoming' = 'current';
  let count = 0;

  for (const line of lines) {
    const mark = markOf(line);

    if (!open) {
      if (mark?.sign === '<') {
        if (plain.length) parts.push({ kind: 'text', lines: plain });
        plain = [];
        open = { current: [], incoming: [], currentLabel: mark.label ?? '', marks: { start: line } };
        side = 'current';
      } else plain.push(line);
      continue;
    }

    // A start inside a conflict: the marks are broken.
    if (mark?.sign === '<') return undefined;

    if (side === 'current' && mark?.sign === '|') {
      open.base = [];
      open.marks.base = line;
      side = 'base';
      continue;
    }

    if (side !== 'incoming' && mark?.sign === '=' && mark.label === undefined) {
      open.marks.split = line;
      side = 'incoming';
      continue;
    }

    if (mark?.sign === '>') {
      // An end before the split: broken.
      if (side !== 'incoming') return undefined;

      parts.push({
        kind: 'conflict',
        index: count++,
        current: open.current,
        incoming: open.incoming,
        ...(open.base ? { base: open.base } : {}),
        currentLabel: open.currentLabel,
        incomingLabel: mark.label ?? '',
        marks: { start: open.marks.start as string, ...(open.marks.base !== undefined ? { base: open.marks.base } : {}), split: open.marks.split as string, end: line }
      });
      open = undefined;
      continue;
    }

    if (side === 'current') open.current.push(line);
    else if (side === 'base') open.base?.push(line);
    else open.incoming.push(line);
  }

  // A start with no end.
  if (open) return undefined;
  if (plain.length) parts.push({ kind: 'text', lines: plain });
  if (!count) return undefined;

  return { parts, count, eol: crlf ? '\r\n' : '\n', endsWithEol };
}

/**
 * The file with each conflict settled by its pick: current, incoming, or
 * both (current first). A conflict with no pick keeps its marks as they
 * were. With no picks at all it gives back the text it was parsed from.
 */
export function resolveConflicts(file: ConflictFile, picks: readonly (ConflictPick | null | undefined)[]): string {
  const lines: string[] = [];

  for (const part of file.parts) {
    if (part.kind === 'text') {
      addAll(lines, part.lines);
      continue;
    }

    const pick = picks[part.index];

    if (pick === 'current' || pick === 'incoming' || pick === 'both') {
      if (pick !== 'incoming') addAll(lines, part.current);
      if (pick !== 'current') addAll(lines, part.incoming);
      continue;
    }

    lines.push(part.marks.start);
    addAll(lines, part.current);
    if (part.marks.base !== undefined) {
      lines.push(part.marks.base);
      addAll(lines, part.base ?? []);
    }
    lines.push(part.marks.split);
    addAll(lines, part.incoming);
    lines.push(part.marks.end);
  }

  if (!lines.length) return '';

  return lines.join(file.eol) + (file.endsWithEol ? file.eol : '');
}
