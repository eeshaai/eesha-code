import { describe, it, expect } from 'vitest';
import { fenceFileName, fenceMeta } from '../fenceFile';

describe('fenceFileName', () => {
    it('uses the file the fence line names, without its folders', () => {
        expect(fenceFileName('ts', 'src/utils/slug.ts')).toBe('slug.ts');
        expect(fenceFileName('ps1', 'scripts\\setup.ps1')).toBe('setup.ps1');
    });

    it('reads title=, with or without quotes', () => {
        expect(fenceFileName('py', 'title="tools/run me.py"')).toBe('run me.py');
        expect(fenceFileName('py', "title='a.py' showLineNumbers")).toBe('a.py');
        expect(fenceFileName('json', 'file=config.json')).toBe('config.json');
    });

    it('ignores a first word that is not a file name', () => {
        expect(fenceFileName('ts', '{1,3}')).toBe('snippet.ts');
        expect(fenceFileName('ts', 'showLineNumbers')).toBe('snippet.ts');
        expect(fenceFileName('ts', 'a=b.c')).toBe('snippet.ts');
    });

    it('replaces characters Windows does not allow', () => {
        expect(fenceFileName('txt', 'title="a<b>?.txt"')).toBe('a_b__.txt');
    });

    it('falls back to snippet plus the language ending, or .txt', () => {
        expect(fenceFileName('TypeScript', undefined)).toBe('snippet.ts');
        expect(fenceFileName('python', undefined)).toBe('snippet.py');
        expect(fenceFileName('mermaidish', undefined)).toBe('snippet.txt');
        expect(fenceFileName(undefined, undefined)).toBe('snippet.txt');
    });
});

describe('fenceMeta', () => {
    it('reads the meta off the code element inside the pre', () => {
        expect(fenceMeta({ children: [{ data: { meta: '  src/a.ts ' } }] })).toBe('src/a.ts');
    });

    it('gives undefined when there is none', () => {
        expect(fenceMeta(undefined)).toBeUndefined();
        expect(fenceMeta({ children: [{}] })).toBeUndefined();
        expect(fenceMeta({ children: [{ data: { meta: '   ' } }] })).toBeUndefined();
    });
});
