import { describe, expect, it } from 'vitest';
import { codeDiffSections, diffLineCounts, editorDiffText } from '../editorDiff';

describe('codeDiffSections', () => {
  it('marks the changed words and draws no "@@" line', () => {
    const sections = codeDiffSections('x = 1\n', 'x = 2\n');

    expect(sections).toEqual([
      {
        kind: 'lines',
        lines: [
          { kind: 'removed', text: 'x = 1', before: 1, marks: [[4, 5]] },
          { kind: 'added', text: 'x = 2', after: 1, marks: [[4, 5]] },
        ],
      },
    ]);
  });

  it('with ignoreSpace keeps a line whose spaces changed, and the counts still see it', () => {
    const sections = codeDiffSections('  a\n', 'a\n', { ignoreSpace: true });

    expect(sections.flatMap((section) => section.lines.map((line) => line.kind))).toEqual(['same']);
    expect(editorDiffText({ before: '  a\n', after: 'a\n' }, { ignoreSpace: true }).sections).toEqual(sections);
    expect(diffLineCounts('  a\n', 'a\n')).toEqual({ added: 1, removed: 1 });
  });
});
