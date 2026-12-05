/*
 * Part of a diff applied to one side: the lines picked in the page, or one
 * whole block. Stage block writes the old side with the picked changes
 * made; Revert block and Unstage block write the new side with them
 * undone. Used by the server (git actions, the chat's undo) and the page
 * (the fingerprint it sends with the pick).
 */

import { type DiffOptions, diffLines, splitLines } from './lineDiff';

/** Lines picked in a diff: removed lines by their old line number, added lines by their new one. */
export interface PickedLines {
  removed: number[];
  added: number[];
}

/** The most line numbers one pick may hold, both lists together. */
const MAX_PICKED = 100_000;

/** Whether a value from the page is a pick: two lists of whole numbers from 1, at least one number, at most 100 000 together. */
export function isPickedLines(value: unknown): value is PickedLines {
  if (typeof value !== 'object' || value === null) return false;

  const { removed, added } = value as { removed?: unknown; added?: unknown };
  if (!Array.isArray(removed) || !Array.isArray(added)) return false;
  if (!removed.length && !added.length) return false;
  if (removed.length + added.length > MAX_PICKED) return false;

  const whole = (one: unknown) => typeof one === 'number' && Number.isInteger(one) && one >= 1;
  return removed.every(whole) && added.every(whole);
}

/** The line end a text uses: "\r\n" when it has one, else "\n". */
const eolOf = (text: string) => (text.includes('\r\n') ? '\r\n' : '\n');

/**
 * Part of a diff applied. `forward`: the old text with the picked changes
 * made (stage a block). `back`: the new text with the picked changes
 * undone (revert a block, unstage a block). Lines not picked stay as they
 * are on the side written. The diff is worked out again here, with the
 * same options the page used, so both sides agree on the line numbers.
 *
 * Throws when nothing is picked, or when a picked number is not a removed
 * or added line of this diff.
 */
export function applyPicked(
  before: string,
  after: string,
  picked: PickedLines,
  way: 'forward' | 'back',
  options: DiffOptions = {}
): string {
  if (!picked.removed.length && !picked.added.length) throw new Error('Pick the lines to change.');

  const lines = diffLines(before, after, options);
  const removed = new Set(picked.removed);
  const added = new Set(picked.added);

  const removedThere = new Set(lines.filter((line) => line.kind === 'removed').map((line) => line.before));
  const addedThere = new Set(lines.filter((line) => line.kind === 'added').map((line) => line.after));
  if ([...removed].some((one) => !removedThere.has(one)) || [...added].some((one) => !addedThere.has(one)))
    throw new Error('The picked lines are not in this diff.');

  // Whether a line had a line end after it in the text it came from.
  const oldCount = splitLines(before).length;
  const newCount = splitLines(after).length;
  const endedOld = (line: number) => line < oldCount || before.endsWith('\n');
  const endedNew = (line: number) => line < newCount || after.endsWith('\n');

  const out: { text: string; ended: boolean }[] = [];
  const fromOld = (text: string, line: number) => out.push({ text, ended: endedOld(line) });
  const fromNew = (text: string, line: number) => out.push({ text, ended: endedNew(line) });

  for (const line of lines) {
    if (line.kind === 'same') {
      if (way === 'forward') fromOld(line.beforeText ?? line.text, line.before as number);
      else fromNew(line.text, line.after as number);
    } else if (line.kind === 'removed') {
      // Forward: a picked removal is made. Back: a picked removal is put back.
      const take = way === 'forward' ? !removed.has(line.before as number) : removed.has(line.before as number);
      if (take) fromOld(line.text, line.before as number);
    } else {
      // Forward: a picked addition goes in. Back: a picked addition is taken out.
      const take = way === 'forward' ? added.has(line.after as number) : !added.has(line.after as number);
      if (take) fromNew(line.text, line.after as number);
    }
  }

  if (!out.length) return '';

  // The side written gives the line end; an empty side takes the other's.
  const [own, other] = way === 'forward' ? [before, after] : [after, before];
  const eol = eolOf(own === '' ? other : own);
  const last = out[out.length - 1];

  return out.map((line) => line.text).join(eol) + (last.ended ? eol : '');
}

/** A short fingerprint of a diff's two texts, so the server can tell the page drew the diff it is changing now. */
export function diffStamp(before: string | undefined, after: string): string {
  const text = `${before ?? '\u0001'}\u0000${after}`;

  // FNV-1a, 32 bit, over the text's UTF-16 units.
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }

  return `${hash.toString(16).padStart(8, '0')}-${before?.length ?? 0}-${after.length}`;
}
