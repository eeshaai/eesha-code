import { describe, expect, it } from 'vitest';
import { filePath, isWebLink, linkedFile } from '../fileLink';

describe('filePath', () => {
    it('takes paths with a folder and a file extension', () => {
        expect(filePath('src/web/App.tsx')).toBe('src/web/App.tsx');
        expect(filePath('./src/a.ts')).toBe('./src/a.ts');
        expect(filePath('src\\web\\App.tsx')).toBe('src\\web\\App.tsx');
        expect(filePath('C:\\Work\\repo\\a.json')).toBe('C:\\Work\\repo\\a.json');
        expect(filePath('.claude/launch.json')).toBe('.claude/launch.json');
        expect(filePath('src/.eslintrc.json')).toBe('src/.eslintrc.json');
    });

    it('takes drive and home paths with no extension, and known names anywhere', () => {
        expect(filePath('C:\\Windows\\System32\\drivers\\etc\\hosts')).toBe('C:\\Windows\\System32\\drivers\\etc\\hosts');
        expect(filePath('D:/Work/notes')).toBe('D:/Work/notes');
        expect(filePath('~/.ssh/config')).toBe('~/.ssh/config');
        expect(filePath('/etc/hosts')).toBe('/etc/hosts');
        expect(filePath('docker/Dockerfile')).toBe('docker/Dockerfile');
        expect(filePath('repo/.gitignore')).toBe('repo/.gitignore');
    });

    it('does not take a web route that starts with /', () => {
        expect(filePath('/api/chats')).toBeUndefined();
        expect(filePath('/api/chats/delete')).toBeUndefined();
        expect(filePath('C:\\')).toBeUndefined();
    });

    it('drops a line number after the path', () => {
        expect(filePath('src/App.tsx:42')).toBe('src/App.tsx');
        expect(filePath('src/App.tsx:42:7')).toBe('src/App.tsx');
        expect(filePath('src/App.tsx#L42')).toBe('src/App.tsx');
        expect(filePath('src/App.tsx#L42-L50')).toBe('src/App.tsx');
    });

    it('does not take words that only look a little like paths', () => {
        for (const text of ['e.g.', 'v3.2', 'App.tsx', 'react-dom/client', '@types/node', 'text/html', 'src/web', 'npm run build', 'a / b.c d', ''])
            expect(filePath(text), text).toBeUndefined();
        expect(filePath(undefined)).toBeUndefined();
    });

    it('does not take web or other addresses', () => {
        expect(filePath('https://example.com/a.js')).toBeUndefined();
        expect(filePath('file:///C:/a/b.ts')).toBeUndefined();
        expect(filePath('mailto:a@b.co/x.y')).toBeUndefined();
    });
});

describe('isWebLink', () => {
    it('is true only for http and https', () => {
        expect(isWebLink('https://example.com')).toBe(true);
        expect(isWebLink('HTTP://example.com')).toBe(true);
        expect(isWebLink('mailto:a@b.co')).toBe(false);
        expect(isWebLink('src/a.ts')).toBe(false);
        expect(isWebLink(undefined)).toBe(false);
    });
});

describe('linkedFile', () => {
    it('takes a link to a path, a top-level file, and an encoded path', () => {
        expect(linkedFile('src/web/App.tsx')).toBe('src/web/App.tsx');
        expect(linkedFile('./src/web/App.tsx:12')).toBe('src/web/App.tsx');
        expect(linkedFile('README.md')).toBe('README.md');
        expect(linkedFile('LICENSE')).toBe('LICENSE');
        expect(linkedFile('docs/My%20Notes.md')).toBeUndefined();
        expect(linkedFile('src/My%C3%A9.md')).toBe('src/Myé.md');
    });

    it('leaves web links, page anchors and folders alone', () => {
        expect(linkedFile('https://example.com/a.ts')).toBeUndefined();
        expect(linkedFile('#steps')).toBeUndefined();
        expect(linkedFile('src/web')).toBeUndefined();
        expect(linkedFile(undefined)).toBeUndefined();
    });
});
