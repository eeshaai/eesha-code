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

    it('takes a folder that ends in a slash', () => {
        expect(filePath('src/web/')).toBe('src/web/');
        expect(filePath('docs\\')).toBe('docs\\');
        expect(filePath('D:\\Work\\eesha\\')).toBe('D:\\Work\\eesha\\');
        expect(filePath('/api/')).toBeUndefined();
        expect(filePath('</div>/')).toBeUndefined();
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
        expect(linkedFile('docs/My%20Notes.md')).toBe('docs/My Notes.md');
        expect(linkedFile('src/My%C3%A9.md')).toBe('src/Myé.md');
    });

    it('takes a full path, a file:/// link and a link to a heading', () => {
        expect(linkedFile('D:/Work/a.md')).toBe('D:/Work/a.md');
        expect(linkedFile('D:%5CWork%5Ca.md:12')).toBe('D:\\Work\\a.md');
        expect(linkedFile('file:///D:/Work/a.md')).toBe('D:/Work/a.md');
        expect(linkedFile('file:///home/me/a.md')).toBe('/home/me/a.md');
        expect(linkedFile('README.md:12')).toBe('README.md');
        expect(linkedFile('docs/a.md#setup')).toBe('docs/a.md');
    });

    it('takes a folder', () => {
        expect(linkedFile('src/web')).toBe('src/web');
        expect(linkedFile('src/web/')).toBe('src/web/');
        expect(linkedFile('docs')).toBe('docs');
        expect(linkedFile('D:/Work/eesha')).toBe('D:/Work/eesha');
        expect(linkedFile('/home/me/')).toBe('/home/me/');
    });

    it('leaves web links, page anchors, web routes and other addresses alone', () => {
        for (const href of ['mailto:a@b.co', 'javascript:alert(1)', 'javascript:alert(1)//a.ts', 'java%0Ascript:alert(1)', 'vscode://file/a.ts', '//example.com/a.ts', '/api/chats', '/explorer?path=D%3A%5Ca.ts'])
            expect(linkedFile(href), href).toBeUndefined();
        expect(linkedFile('https://example.com/a.ts')).toBeUndefined();
        expect(linkedFile('#steps')).toBeUndefined();
        expect(linkedFile(undefined)).toBeUndefined();
    });
});
