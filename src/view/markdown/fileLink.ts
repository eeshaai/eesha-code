/*
 * Which text in an AI reply is a file you can open, and which link is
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

/**
 * The file a piece of text names, without any line number after it -
 * or nothing when the text is not a path. A path has a `/` or `\`, and
 * either starts at a drive or the home folder, or ends in a file
 * name with an extension or a known name (`Dockerfile`). So `e.g.`,
 * `v3.2` and `react-dom/client` are not paths. Web addresses are not paths.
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

    const name = candidate.split(/[\\/]/).pop() ?? "";

    return name && (ABSOLUTE.test(candidate) || FILE_NAME.test(name) || NAMED_FILES.has(name.toLowerCase())) ? candidate : undefined;
}

/** The file a markdown link points at - `[App.tsx](src/web/App.tsx)` - or nothing when it points elsewhere. */
export function linkedFile(href: string | undefined): string | undefined {

    if (!href || isWebLink(href) || href.startsWith("#"))
        return undefined;

    let decoded: string;

    try {

        decoded = decodeURI(href);

    } catch {

        decoded = href;
    }

    // A link may name a single file at the top of the folder: `[README](README.md)`.
    const bare = decoded.replace(LINE_AFTER, "");
    const path = filePath(decoded) ?? (FILE_NAME.test(bare) || NAMED_FILES.has(bare.toLowerCase()) ? bare : undefined);

    return path?.replace(/^\.[\\/]/, "");
}
