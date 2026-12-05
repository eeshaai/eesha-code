import { describe, expect, it } from 'vitest';
import {
  changedLineMarks,
  deletedAfter,
  diffLines,
  diffSections,
  hunkHeader,
  lineCounts,
  markWords,
  spaceOnlyLines,
  splitLines,
} from '../lineDiff';

const kinds = (before: string, after: string) => diffLines(before, after).map((line) => `${line.kind[0]}:${line.text}`);

describe('splitLines', () => {
  it('reads CRLF as LF and does not count the last line break as a line', () => {
    expect(splitLines('a\r\nb\r\n')).toEqual(['a', 'b']);
    expect(splitLines('')).toEqual([]);
    expect(splitLines('a\n\n')).toEqual(['a', '']);
  });
});

describe('diffLines', () => {
  it('keeps what stayed and lists removed lines before added ones in a changed run', () => {
    expect(kinds('a\nb\nc\nd', 'a\nB\nc\nd\ne')).toEqual(['s:a', 'r:b', 'a:B', 's:c', 's:d', 'a:e']);
  });

  it('numbers each side', () => {
    expect(diffLines('a\nb\nc', 'a\nc')).toEqual([
      { kind: 'same', text: 'a', before: 1, after: 1 },
      { kind: 'removed', text: 'b', before: 2 },
      { kind: 'same', text: 'c', before: 3, after: 2 },
    ]);
  });

  it('finds a short diff in the middle of a file', () => {
    const before = Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\n');
    const after = before.replace('line 100', 'line 100 changed').replace('line 150\n', '');
    expect(lineCounts(diffLines(before, after))).toEqual({ added: 1, removed: 2 });
  });

  it('finds the changes between edits spread through a file', () => {
    const before = 'a\nb\nc\nd\ne\nf\ng';
    const after = 'a\nx\nc\nd\ny\nf\ng\nz';
    expect(kinds(before, after)).toEqual(['s:a', 'r:b', 'a:x', 's:c', 's:d', 'r:e', 'a:y', 's:f', 's:g', 'a:z']);
  });

  it('handles a new file and an emptied one', () => {
    expect(kinds('', 'x\ny')).toEqual(['a:x', 'a:y']);
    expect(kinds('x\ny', '')).toEqual(['r:x', 'r:y']);
  });
});

describe('diffSections and hunkHeader', () => {
  it('folds kept runs away from the changes and keeps 3 lines around each', () => {
    const before = Array.from({ length: 30 }, (_, i) => `l${i + 1}`).join('\n');
    const after = before.replace('l15', 'L15');
    const sections = diffSections(diffLines(before, after));

    expect(sections.map((one) => `${one.kind}:${one.lines.length}`)).toEqual(['gap:11', 'lines:8', 'gap:12']);
    expect(hunkHeader(sections[1].lines)).toBe('@@ -12,7 +12,7 @@');
  });

  it('shows a short kept run instead of folding it', () => {
    const sections = diffSections(diffLines('a\nb\nc\nd\ne', 'A\nb\nc\nd\nE'), 1);
    expect(sections.map((one) => one.kind)).toEqual(['lines']);
  });
});

describe('changedLineMarks', () => {
  it('marks new lines as added and replacing lines as changed, by new line number', () => {
    expect([...changedLineMarks('a\nb\nc', 'a\nB\nc\nd')]).toEqual([
      [2, 'changed'],
      [4, 'added'],
    ]);
  });
});

describe('diffLines with ignoreSpace', () => {
  const before = 'a\n  b\nc\t\nd';
  const after = 'a\nb\nc\nD';

  it('off: a line whose spaces changed is removed and added, as before', () => {
    expect(kinds(before, after)).toEqual(['s:a', 'r:  b', 'r:c\t', 'r:d', 'a:b', 'a:c', 'a:D']);
    expect(diffLines('a', 'a').every((line) => line.beforeText === undefined)).toBe(true);
  });

  it('on: such a line is kept, with the new text and the old one beside it', () => {
    expect(diffLines(before, after, { ignoreSpace: true })).toEqual([
      { kind: 'same', text: 'a', before: 1, after: 1 },
      { kind: 'same', text: 'b', before: 2, after: 2, beforeText: '  b' },
      { kind: 'same', text: 'c', before: 3, after: 3, beforeText: 'c\t' },
      { kind: 'removed', text: 'd', before: 4 },
      { kind: 'added', text: 'D', after: 4 },
    ]);
  });

  it('on: spaces inside a line still count', () => {
    expect(diffLines('a b', 'a  b', { ignoreSpace: true }).map((line) => line.kind)).toEqual(['removed', 'added']);
  });
});

describe('spaceOnlyLines', () => {
  it('counts the lines that differ only in leading or trailing spaces', () => {
    expect(spaceOnlyLines('a \n b\nc\nd', 'a\nb\nC\nd')).toBe(2);
    expect(spaceOnlyLines('a\nb', 'a\nb')).toBe(0);
  });
});

describe('markWords', () => {
  const marked = (before: string, after: string) => markWords(diffLines(before, after));

  it('marks only the renamed word, on both lines', () => {
    const lines = marked('x\nconst total = price * count;\ny', 'x\nconst sum = price * count;\ny');

    expect(lines[1]).toMatchObject({ kind: 'removed', marks: [[6, 11]] });
    expect(lines[2]).toMatchObject({ kind: 'added', marks: [[6, 9]] });
    expect(lines[0].marks).toBeUndefined();
  });

  it('gives a rewritten line no marks', () => {
    const lines = marked('alpha beta gamma', 'one two three four');

    expect(lines.map((line) => line.marks)).toEqual([undefined, undefined]);
  });

  it('joins touching ranges into one', () => {
    const lines = marked('value = old_name + 1', 'value = new.name + 1');

    expect(lines[0].marks).toEqual([[8, 16]]);
    expect(lines[1].marks).toEqual([[8, 16]]);
  });

  it('pairs the first removed line with the first added one; a line with no pair gets no marks', () => {
    const lines = marked('let a = 1;', 'let a = 2;\nlet b = 3;');

    expect(lines[0].marks).toEqual([[8, 9]]);
    expect(lines[1].marks).toEqual([[8, 9]]);
    expect(lines[2].marks).toBeUndefined();
  });

  it('leaves the lines it is given as they were', () => {
    const lines = diffLines('a = 1', 'a = 2');

    markWords(lines);

    expect(lines.every((line) => line.marks === undefined)).toBe(true);
  });

  it('gives a line over 2000 characters no marks', () => {
    const long = 'x '.repeat(1001);

    expect(marked(`${long}1`, `${long}2`).map((line) => line.marks)).toEqual([undefined, undefined]);
  });
});

describe('deletedAfter', () => {
  it('gives the kept line above each run that only removes lines: at the top, in the middle, at the end', () => {
    expect([...deletedAfter('a\nb\nc', 'b\nc')]).toEqual([0]);
    expect([...deletedAfter('a\nb\nc', 'a\nc')]).toEqual([1]);
    expect([...deletedAfter('a\nb\nc', 'a\nb')]).toEqual([2]);
    expect([...deletedAfter('a\nb\nc\nd\ne', 'b\nd')]).toEqual([0, 1, 2]);
  });

  it('marks nothing where lines were replaced or only added', () => {
    expect([...deletedAfter('a\nb\nc', 'a\nB\nc')]).toEqual([]);
    expect([...deletedAfter('a', 'a\nb')]).toEqual([]);
  });
});
