import { describe, expect, it } from 'vitest';
import { parseConflicts, resolveConflicts } from '../conflicts';

const TWO = [
  'top',
  '<<<<<<< HEAD',
  'ours',
  '=======',
  'theirs',
  '>>>>>>> feature',
  'middle',
  '<<<<<<< HEAD',
  'A',
  '=======',
  'B',
  'B2',
  '>>>>>>> feature',
  'end',
  '',
].join('\n');

describe('parseConflicts', () => {
  it('splits a file with two conflicts into its plain lines and its conflicts', () => {
    const file = parseConflicts(TWO);

    expect(file).toMatchObject({ count: 2, eol: '\n', endsWithEol: true });
    expect(file?.parts.map((part) => part.kind)).toEqual(['text', 'conflict', 'text', 'conflict', 'text']);
    expect(file?.parts[1]).toMatchObject({
      kind: 'conflict',
      index: 0,
      current: ['ours'],
      incoming: ['theirs'],
      currentLabel: 'HEAD',
      incomingLabel: 'feature',
    });
    expect(file?.parts[3]).toMatchObject({ index: 1, current: ['A'], incoming: ['B', 'B2'] });
    expect(file?.parts[1]).not.toHaveProperty('base');
  });

  it('reads the base of the diff3 style', () => {
    const file = parseConflicts('<<<<<<< ours\na1\n||||||| base\na0\n=======\na2\n>>>>>>> theirs\n');

    expect(file?.parts).toEqual([
      expect.objectContaining({ kind: 'conflict', current: ['a1'], base: ['a0'], incoming: ['a2'] }),
    ]);
  });

  it('reads "\\r\\n" line ends and marks with no label', () => {
    const file = parseConflicts('x\r\n<<<<<<<\r\ny\r\n=======\r\nz\r\n>>>>>>>\r\n');

    expect(file).toMatchObject({ eol: '\r\n', count: 1 });
    expect(file?.parts[1]).toMatchObject({ current: ['y'], incoming: ['z'], currentLabel: '', incomingLabel: '' });
  });

  it('gives nothing for a file with no marks or with broken ones', () => {
    expect(parseConflicts('')).toBeUndefined();
    expect(parseConflicts('a\nb\n')).toBeUndefined();

    // A start with no end, a start inside a conflict, an end before the split.
    expect(parseConflicts('<<<<<<< HEAD\na\n=======\nb\n')).toBeUndefined();
    expect(parseConflicts('<<<<<<< HEAD\na\n<<<<<<< HEAD\n=======\nb\n>>>>>>> x\n')).toBeUndefined();
    expect(parseConflicts('<<<<<<< HEAD\na\n>>>>>>> x\n')).toBeUndefined();
  });

  it('keeps a line of = signs outside a conflict as text', () => {
    const file = parseConflicts('Title\n=======\n<<<<<<< HEAD\na\n=======\nb\n>>>>>>> x\n');

    expect(file?.parts[0]).toEqual({ kind: 'text', lines: ['Title', '======='] });
    expect(file?.count).toBe(1);
  });
});

describe('resolveConflicts', () => {
  const file = parseConflicts(TWO)!;

  it('settles each conflict by its pick: current, incoming, or both with current first', () => {
    expect(resolveConflicts(file, ['current', 'current'])).toBe('top\nours\nmiddle\nA\nend\n');
    expect(resolveConflicts(file, ['incoming', 'incoming'])).toBe('top\ntheirs\nmiddle\nB\nB2\nend\n');
    expect(resolveConflicts(file, ['both', 'incoming'])).toBe('top\nours\ntheirs\nmiddle\nB\nB2\nend\n');
  });

  it('keeps the marks of a conflict with no pick', () => {
    expect(resolveConflicts(file, ['current', null])).toBe(
      'top\nours\nmiddle\n<<<<<<< HEAD\nA\n=======\nB\nB2\n>>>>>>> feature\nend\n'
    );
  });

  it('with no picks gives back the text it was parsed from, byte for byte', () => {
    const texts = [
      TWO,
      TWO.replace(/\n/g, '\r\n'),
      TWO.slice(0, -1),
      '<<<<<<< ours\na1\n||||||| merged common ancestors\na0\n=======\na2\n>>>>>>> theirs',
      'x\r\n<<<<<<<\ny\r\n=======\nz\n>>>>>>> b\r\nlast',
    ];

    for (const text of texts) expect(resolveConflicts(parseConflicts(text)!, [])).toBe(text);
  });

  it('writes the file with its own "\\r\\n" line ends, and none after the last line when it had none', () => {
    const crlf = parseConflicts('a\r\n<<<<<<< HEAD\r\nb\r\n=======\r\nc\r\n>>>>>>> x')!;

    expect(resolveConflicts(crlf, ['incoming'])).toBe('a\r\nc');
  });

  it('gives an empty text when nothing is left', () => {
    expect(resolveConflicts(parseConflicts('<<<<<<< HEAD\n=======\n>>>>>>> x\n')!, ['both'])).toBe('');
  });
});
