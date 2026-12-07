import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseSteps, stepsHash } from '../stepsFence';
import { dropStepsOfGoneChats, readSteps, stepsKey, writeSteps } from '../stepsSaved';

describe('parseSteps', () => {
    it('splits on ## lines and takes the title from the fence line', () => {
        const list = parseSteps('Before you start.\n## Install Vagrant\nGet it from the site.\n## Start the box\nRun it.', 'Set up the box');
        expect(list.title).toBe('Set up the box');
        expect(list.intro).toBe('Before you start.');
        expect(list.steps).toEqual([
            { title: 'Install Vagrant', body: 'Get it from the site.' },
            { title: 'Start the box', body: 'Run it.' }
        ]);
    });

    it('calls the card Steps when the fence line names nothing', () => {
        expect(parseSteps('## One').title).toBe('Steps');
        expect(parseSteps('## One', '   ').title).toBe('Steps');
    });

    it('keeps a ## line inside a code block as code', () => {
        const list = parseSteps('## Edit the file\n```bash\n## not a step\necho hi\n```\n## Next', undefined);
        expect(list.steps.map(step => step.title)).toEqual(['Edit the file', 'Next']);
        expect(list.steps[0].body).toBe('```bash\n## not a step\necho hi\n```');
    });

    it('closes a code block only with the same marker, at least as long', () => {
        const list = parseSteps('## A\n````md\n```\n## inside\n```\n````\n## B');
        expect(list.steps.map(step => step.title)).toEqual(['A', 'B']);
    });

    it('drops closing #s and spaces from a step title, and ignores # and ### lines', () => {
        const list = parseSteps('## Build ##  \n# not a step\n### not a step');
        expect(list.steps).toEqual([{ title: 'Build', body: '# not a step\n### not a step' }]);
    });

    it('has no steps when there is no ## line', () => {
        expect(parseSteps('just text').steps).toEqual([]);
    });
});

describe('stepsHash', () => {
    it('is the same for the same text and differs for other text', () => {
        expect(stepsHash('## A')).toBe(stepsHash('## A'));
        expect(stepsHash('## A')).not.toBe(stepsHash('## B'));
        expect(stepsHash('## A')).not.toContain('.');
    });
});

describe('saved ticks', () => {
    let store: Map<string, string>;

    beforeEach(() => {
        store = new Map();
        vi.stubGlobal('localStorage', {
            getItem: (key: string) => store.get(key) ?? null,
            setItem: (key: string, value: string) => void store.set(key, value),
            removeItem: (key: string) => void store.delete(key),
            key: (index: number) => [...store.keys()][index] ?? null,
            get length() { return store.size; }
        });
    });

    afterEach(() => vi.unstubAllGlobals());

    it('keys a chat card by chat and hash, and any other card by hash', () => {
        expect(stepsKey('abc', 'chat-1')).toBe('eesha.steps.chat.chat-1.abc');
        expect(stepsKey('abc')).toBe('eesha.steps.doc.abc');
    });

    it('reads back what was written', () => {
        writeSteps('k', { done: [0, 2], current: 3 });
        expect(readSteps('k', 5)).toEqual({ done: [0, 2], current: 3 });
    });

    it('drops step numbers outside the list', () => {
        store.set('k', JSON.stringify({ done: [0, 7, -1, 1.5], current: 9 }));
        expect(readSteps('k', 3)).toEqual({ done: [0], current: 0 });
    });

    it('reads nothing when nothing is saved or the text is broken', () => {
        expect(readSteps('none', 3)).toBeUndefined();
        store.set('bad', '{');
        expect(readSteps('bad', 3)).toBeUndefined();
    });

    it('removes the ticks of chats no longer in the list, and keeps the rest', () => {
        store.set('eesha.steps.chat.kept.a', '{}');
        store.set('eesha.steps.chat.gone.b', '{}');
        store.set('eesha.steps.chat.gone.c', '{}');
        store.set('eesha.steps.doc.d', '{}');
        store.set('eesha.wordWrap', 'off');
        dropStepsOfGoneChats(['kept']);
        expect([...store.keys()].sort()).toEqual(['eesha.steps.chat.kept.a', 'eesha.steps.doc.d', 'eesha.wordWrap']);
    });

    it('does not throw when the browser blocks storage', () => {
        vi.stubGlobal('localStorage', {
            getItem: () => { throw new Error('blocked'); },
            setItem: () => { throw new Error('blocked'); },
            get length(): number { throw new Error('blocked'); }
        });
        expect(readSteps('k', 3)).toBeUndefined();
        expect(() => writeSteps('k', { done: [], current: 0 })).not.toThrow();
        expect(() => dropStepsOfGoneChats([])).not.toThrow();
    });
});
