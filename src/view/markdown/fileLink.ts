/*
 * Which text in an AI reply is a file or folder you can open, and which link is
 * a web page. Used by the chat's markdown (Markdown.tsx) on inline code
 * and on links. Plain sentences are never searched: too many words
 * there look like paths.
 */

/** A link to a web page: opens in a new browser tab. */
export function isWebLink(href: string | undefined): boolean {

    return !!href && /^https?:\/\//i.test(href);
}

/** The last part of a path: a name with an extension, like `App.tsx` or `.eslintrc.json`. */
const FILE_NAME = /^\.?[\p{L}\p{N}_@+-]+(?:\.[\p{L}\p{N}_@+-]+)*\.[A-Za-z0-9]{1,10}$/u;

/** A line (and column) after the path: `:42`, `:42:7`, `#L42`. */
const LINE_AFTER = /(?::\d+(?::\d+)?|#L\d+(?:-L?\d+)?)$/;

/**
 * A path that starts at a drive or the home folder: `C:\`, `D:/`, `~/`.
 * One that starts with a bare `/` still needs an extension or a known
 * name - `/api/chats` is a web route far more often than a file.
 */
const ABSOLUTE = /^(?:[A-Za-z]:[\\/]|~[\\/])/;

/** Files known by name, with no extension. */
const NAMED_FILES = new Set([
    "dockerfile", "containerfile", "makefile", "gemfile", "rakefile", "procfile", "vagrantfile", "jenkinsfile", "brewfile",
    "license", "licence", "readme", "changelog", "authors", "contributing", "notice", "codeowners",
    "hosts", ".gitignore", ".gitattributes", ".gitmodules", ".dockerignore", ".npmignore", ".npmrc", ".nvmrc",
    ".editorconfig", ".env", ".prettierrc", ".eslintrc", ".babelrc", ".bashrc", ".zshrc", ".profile"
]);

/** A folder, by the `/` or `\` at its end: `src/web/`. Not one that starts with a bare `/`, which is more often a web route. */
const FOLDER = /^(?:[A-Za-z]:[\\/]|~[\\/])?(?:[\p{L}\p{N}_@.+-]+[\\/])+$/u;

/**
 * The file or folder a piece of text names, without any line number after it -
 * or nothing when the text is not a path. A path has a `/` or `\`, and
 * either starts at a drive or the home folder, or ends in a file
 * name with an extension or a known name (`Dockerfile`), or ends in a
 * `/` itself, which makes it a folder. So `e.g.`, `v3.2` and
 * `react-dom/client` are not paths. Web addresses are not paths.
 */
export function filePath(text: string | undefined): string | undefined {

    if (!text)
        return undefined;

    let candidate = text.trim();

    if (!candidate || /\s/.test(candidate) || /^[a-z][a-z0-9+.-]*:\/\//i.test(candidate) || candidate.startsWith("mailto:"))
        return undefined;

    candidate = candidate.replace(LINE_AFTER, "");

    if (!/[\\/]/.test(candidate))
        return undefined;

    if (FOLDER.test(candidate))
        return candidate;

    const name = candidate.split(/[\\/]/).pop() ?? "";

    return name && (ABSOLUTE.test(candidate) || FILE_NAME.test(name) || NAMED_FILES.has(name.toLowerCase())) ? candidate : undefined;
}

/** What a link to a file may have after the file's ending: a line (`#L42`) or a heading (`#setup`). */
const ANCHOR_AFTER = /(\.[A-Za-z0-9]{1,10})#[^\\/]*$/;

/**
 * The file or folder a markdown link points at - `[App.tsx](src/web/App.tsx)`,
 * `[web](src/web)`, `[notes](D:/Work/My%20Notes.md)`, `file:///D:/a.md` - or
 * nothing when it points elsewhere. The AI made it a link on purpose, so
 * unlike inline code it needs no extension. One that starts with a bare
 * `/` does, or a `/` at its end: `/api/chats` is a web route.
 */
export function linkedFile(href: string | undefined): string | undefined {

    if (!href || isWebLink(href) || /^(?:#|\/\/)/.test(href) || href.includes("?"))
        return undefined;

    const bare = href
        .replace(/^file:\/\/(?:\/(?=[A-Za-z]:)|(?=\/))/i, "")
        .replace(LINE_AFTER, "")
        .replace(ANCHOR_AFTER, "$1");

    let path: string;

    try {

        path = decodeURIComponent(bare);

    } catch {

        path = bare;
    }

    // Only a drive may have a colon. Any other is an address of some kind: `mailto:`, `javascript:`.
    if (!path || /[:\u0000-\u001f]/.test(path.replace(/^[A-Za-z]:(?=[\\/])/, "")))
        return undefined;

    if (path.startsWith("/") && !/(?:\/|\.[A-Za-z0-9]{1,10})$/.test(path) && !filePath(path))
        return undefined;

    return path.replace(/^\.[\\/](?=.)/, "");
}

/** The parts of a parsed markdown document that {@link keepBackslashes} reads. */
interface MarkdownNode {

    type: string;
    url?: string;
    children?: MarkdownNode[];
    position?: { start: { offset?: number }; end: { offset?: number } };
}

/**
 * A remark plugin: a link to a Windows path keeps all its backslashes.
 * Markdown drops one that stands before a dot, a dash or an underscore,
 * so `C:\Users\me\.eesha\a.md` came out as `C:\Users\me.eesha\a.md`. The
 * path is read again from the text as written. One with a `/` in it is
 * left alone: there a backslash is markdown's own.
 */
export function keepBackslashes() {

    return (tree: unknown, file: { value: unknown }): void => {

        const text = String(file.value);

        const look = (node: MarkdownNode): void => {

            const [start, end] = [node.position?.start.offset, node.position?.end.offset];

            if (node.type === "link" && start !== undefined && end !== undefined) {

                const source = text.slice(start, end);
                const target = source.slice(source.lastIndexOf("](") + 2, -1).trim();
                const written = target.startsWith("<") ? target.slice(1).split(">")[0] : target.split(/\s/)[0];

                if (source.endsWith(")") && source.includes("](") && written.includes("\\") && !written.includes("/") && linkedFile(written))
                    node.url = written;
            }

            node.children?.forEach(look);
        };

        look(tree as MarkdownNode);
    };
}
