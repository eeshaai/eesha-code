import { describe, expect, it } from 'vitest';
import { applyPicked, diffStamp, isPickedLines } from '../partApply';

describe('applyPicked', () => {
  // Two blocks: line 2 and line 5 changed.
  const before = 'a\nb\nc\nd\ne\n';
  const after = 'a\nB\nc\nd\nE\n';

  it('forward: stages one block of two and leaves the other as it was', () => {
    expect(applyPicked(before, after, { removed: [2], added: [2] }, 'forward')).toBe('a\nB\nc\nd\ne\n');
  });

  it('back: reverts one block of two and keeps the other', () => {
    expect(applyPicked(before, after, { removed: [5], added: [5] }, 'back')).toBe('a\nB\nc\nd\ne\n');
  });

  it('back: unstages an added line', () => {
    expect(applyPicked('a\nb\n', 'a\nb\nc\n', { removed: [], added: [3] }, 'back')).toBe('a\nb\n');
  });

  it('works on some lines of a block only', () => {
    const old = 'top\nold1\nold2\nend\n';
    const now = 'top\nnew1\nnew2\nend\n';

    expect(applyPicked(old, now, { removed: [2], added: [2] }, 'forward')).toBe('top\nold2\nnew1\nend\n');
    expect(applyPicked(old, now, { removed: [3], added: [] }, 'back')).toBe('top\nold2\nnew1\nnew2\nend\n');
  });

  it('stages part of a new file', () => {
    expect(applyPicked('', 'a\nb\n', { removed: [], added: [1] }, 'forward')).toBe('a\n');
  });

  it("forward writes the old text's line ends, back the new text's", () => {
    const old = 'a\r\nb\r\n';
    const now = 'a\nB\nc\n';

    expect(applyPicked(old, now, { removed: [], added: [3] }, 'forward')).toBe('a\r\nb\r\nc\r\n');
    expect(applyPicked(old, now, { removed: [2], added: [2] }, 'back')).toBe('a\nb\nc\n');
  });

  it('gives the last line a line end only when the text it came from had one after it', () => {
    expect(applyPicked('a\nb', 'a\nb\nc', { removed: [], added: [3] }, 'forward')).toBe('a\nb\nc');
    expect(applyPicked('a\nb\n', 'a\nb\nc', { removed: [], added: [3] }, 'forward')).toBe('a\nb\nc');
    expect(applyPicked('a\nb\n', 'a\nb\nc', { removed: [], added: [3] }, 'back')).toBe('a\nb\n');
    // Line b had one after it in the old text.
    expect(applyPicked('a\nb\nc\n', 'a\nb', { removed: [3], added: [] }, 'forward')).toBe('a\nb\n');
  });

  it('gives an empty text when no line is left', () => {
    expect(applyPicked('', 'a\n', { removed: [], added: [1] }, 'back')).toBe('');
  });

  it('keeps each side as it is on a line that differs only in spaces, with ignoreSpace', () => {
    const old = 'a\n  b\nc\n';
    const now = 'a\nb\nC\n';

    expect(applyPicked(old, now, { removed: [3], added: [3] }, 'forward', { ignoreSpace: true })).toBe('a\n  b\nC\n');
    expect(applyPicked(old, now, { removed: [3], added: [3] }, 'back', { ignoreSpace: true })).toBe('a\nb\nc\n');

    // Without it, line 2 is a change of its own and can be picked too.
    expect(applyPicked(old, now, { removed: [2], added: [2] }, 'back')).toBe('a\n  b\nC\n');
  });

  it('refuses numbers that are not removed or added lines of the diff, and an empty pick', () => {
    expect(() => applyPicked(before, after, { removed: [9], added: [] }, 'forward')).toThrow('The picked lines are not in this diff.');
    expect(() => applyPicked(before, after, { removed: [], added: [1] }, 'forward')).toThrow('The picked lines are not in this diff.');
    expect(() => applyPicked(before, after, { removed: [1.5], added: [] }, 'back')).toThrow('The picked lines are not in this diff.');
    expect(() => applyPicked(before, after, { removed: [], added: [] }, 'back')).toThrow('Pick the lines to change.');
  });
});

describe('diffStamp', () => {
  it('is 8 hex digits and the two lengths', () => {
    expect(diffStamp('ab', 'abc')).toMatch(/^[0-9a-f]{8}-2-3$/);
    expect(diffStamp(undefined, 'abc')).toMatch(/^[0-9a-f]{8}-0-3$/);
  });

  it('is the same for the same texts and differs when either changes', () => {
    expect(diffStamp('a\n', 'b\n')).toBe(diffStamp('a\n', 'b\n'));
    expect(diffStamp('a\n', 'b\n')).not.toBe(diffStamp('a\n', 'c\n'));
    expect(diffStamp('a\n', 'b\n')).not.toBe(diffStamp('c\n', 'b\n'));
    expect(diffStamp(undefined, 'b\n')).not.toBe(diffStamp('', 'b\n'));
  });
});

describe('isPickedLines', () => {
  it('takes two lists of whole numbers from 1 with at least one number', () => {
    expect(isPickedLines({ removed: [1, 2], added: [] })).toBe(true);
    expect(isPickedLines({ removed: [], added: [3] })).toBe(true);
  });

  it('refuses anything else', () => {
    for (const bad of [
      null,
      'x',
      { removed: [], added: [] },
      { removed: [0], added: [] },
      { removed: [1.5], added: [] },
      { removed: ['1'], added: [] },
      { removed: [1] },
      { removed: Array.from({ length: 100_001 }, (_, index) => index + 1), added: [] },
    ])
      expect(isPickedLines(bad)).toBe(false);
  });
});
