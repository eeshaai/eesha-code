import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import Markdown from '../../Markdown';
import { OpenFileContext } from '../FileLinks';

/** What a click on each file link in the text opens, as its tooltip says it. */
function opens(text: string): string[] {

    const html = renderToStaticMarkup(
        <OpenFileContext.Provider value={{ open: () => undefined }}>
            <Markdown>{text}</Markdown>
        </OpenFileContext.Provider>
    );

    return [...html.matchAll(/title="Open ([^"]*)"/g)].map(match => match[1]);
}

describe('file links in a reply', () => {
    it('opens a link with a full path, with either slash', () => {
        expect(opens('[a](D:/Work/a.md)')).toEqual(['D:/Work/a.md']);
        expect(opens('[a](file:///D:/Work/a.md)')).toEqual(['D:/Work/a.md']);
        expect(opens('[a](README.md:12)')).toEqual(['README.md']);
    });

    it('keeps the backslash before a dot, a dash or an underscore', () => {
        expect(opens('See [a](C:\\Users\\me\\.eesha\\_x\\-y\\a.md) now')).toEqual(['C:\\Users\\me\\.eesha\\_x\\-y\\a.md']);
        expect(opens('[a](<C:\\My Files\\.eesha\\a.md>)')).toEqual(['C:\\My Files\\.eesha\\a.md']);
        expect(opens('[a](src/a\\_b.ts)')).toEqual(['src/a_b.ts']);
    });

    it('opens a folder from a link and from inline code', () => {
        expect(opens('[web](src/web) and `src/view/`')).toEqual(['src/web', 'src/view/']);
    });

    it('still empties a script link', () => {
        const html = renderToStaticMarkup(<Markdown>{'[x](javascript:alert(1))'}</Markdown>);

        expect(html).not.toContain('javascript');
    });
});
