import { afterEach, describe, it, expect, vi } from 'vitest';
import { downloadResponse, downloadTextFile, saveTextFile } from '../download';

/** A stand-in page whose anchors record what was downloaded. */
function fakePage() {
    const clicks: { href: string; download: string }[] = [];
    vi.stubGlobal('document', {
        createElement: () => {
            const anchor = { href: '', download: '', click: () => clicks.push({ href: anchor.href, download: anchor.download }) };
            return anchor;
        },
    });
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    return { clicks, revoke };
}

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('downloadTextFile', () => {
    it('clicks an anchor with the file name and a blob URL, then revokes the URL', () => {
        const { clicks, revoke } = fakePage();

        downloadTextFile('response.md', 'hello world');

        expect(clicks).toHaveLength(1);
        expect(clicks[0].download).toBe('response.md');
        expect(clicks[0].href).toMatch(/^blob:/);
        expect(revoke).toHaveBeenCalledTimes(1);
    });
});

describe('downloadResponse', () => {
    it('names the file response-<time>.md', () => {
        const { clicks } = fakePage();

        downloadResponse('hello');

        expect(clicks).toHaveLength(1);
        expect(clicks[0].download).toMatch(/^response-.+\.md$/);
        expect(clicks[0].download).not.toContain(':');
    });
});

describe('saveTextFile', () => {
    it('saves through a link when the browser has no Save-as window', async () => {
        const { clicks } = fakePage();

        await saveTextFile('slug.ts', 'code');

        expect(clicks).toEqual([expect.objectContaining({ download: 'slug.ts' })]);
    });

    it('writes the text through the Save-as window, with the name filled in', async () => {
        const { clicks } = fakePage();
        const written: string[] = [];
        const picker = vi.fn(async () => ({
            createWritable: async () => ({
                write: async (data: string) => { written.push(data); },
                close: async () => {},
            }),
        }));
        vi.stubGlobal('showSaveFilePicker', picker);

        await saveTextFile('slug.ts', 'code');

        expect(picker).toHaveBeenCalledWith({ suggestedName: 'slug.ts' });
        expect(written).toEqual(['code']);
        expect(clicks).toHaveLength(0);
    });

    it('saves nothing when the person closes the window', async () => {
        const { clicks } = fakePage();
        vi.stubGlobal('showSaveFilePicker', async () => { throw Object.assign(new Error('closed'), { name: 'AbortError' }); });

        await saveTextFile('slug.ts', 'code');

        expect(clicks).toHaveLength(0);
    });

    it('saves through a link when the window cannot open', async () => {
        const { clicks } = fakePage();
        vi.stubGlobal('showSaveFilePicker', async () => { throw Object.assign(new Error('blocked'), { name: 'SecurityError' }); });

        await saveTextFile('slug.ts', 'code');

        expect(clicks).toEqual([expect.objectContaining({ download: 'slug.ts' })]);
    });
});
