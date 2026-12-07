/*
 * The file name a code block is saved under when the person clicks its
 * Download button.
 *
 * The AI can name the file on the fence line, after the language:
 * ```ts src/utils/slug.ts   or   ```ts title="slug.ts"
 * When it names none, the name is "snippet" plus the language's usual
 * file ending.
 */

/** The usual file ending for each fence language. Anything else saves as .txt. */
const EXTENSIONS: Record<string, string> = {
    ts: "ts", typescript: "ts", tsx: "tsx",
    js: "js", javascript: "js", jsx: "jsx", mjs: "mjs", cjs: "cjs",
    json: "json", jsonc: "jsonc",
    md: "md", markdown: "md",
    html: "html", xml: "xml", svg: "svg",
    css: "css", scss: "scss", less: "less",
    py: "py", python: "py",
    cs: "cs", csharp: "cs", fs: "fs", fsharp: "fs", vb: "vb",
    java: "java", kt: "kt", kotlin: "kt", swift: "swift",
    go: "go", rs: "rs", rust: "rs", rb: "rb", ruby: "rb", php: "php",
    c: "c", h: "h", cpp: "cpp", "c++": "cpp", hpp: "hpp",
    sql: "sql", graphql: "graphql",
    yaml: "yml", yml: "yml", toml: "toml", ini: "ini",
    sh: "sh", bash: "sh", zsh: "sh", shell: "sh", fish: "fish",
    powershell: "ps1", pwsh: "ps1", ps1: "ps1", ps: "ps1",
    cmd: "cmd", bat: "bat", batch: "bat",
    csv: "csv", diff: "diff", patch: "patch",
    text: "txt", txt: "txt", plaintext: "txt",
};

/** Characters Windows does not allow in a file name, and control characters. */
// eslint-disable-next-line no-control-regex
const BAD_CHARACTERS = /[<>:"/\\|?*\u0000-\u001f]/g;

/**
 * The text after the language on the fence line, from the `pre` element
 * react-markdown hands a renderer. The markdown parser keeps it on the
 * inner `code` element as `data.meta`.
 */
export function fenceMeta(pre: unknown): string | undefined {

    const code = (pre as { children?: unknown[] } | undefined)?.children?.[0] as
        { data?: { meta?: unknown } } | undefined;

    const meta = code?.data?.meta;

    return typeof meta === "string" && meta.trim() ? meta.trim() : undefined;
}

/** The file name the fence line gives, if it gives one: `title="..."`, or a first word that looks like a file. */
function namedFile(meta: string | undefined): string | undefined {

    if (!meta)
        return undefined;

    const titled = /\b(?:title|file|filename)=(?:"([^"]+)"|'([^']+)'|(\S+))/i.exec(meta);
    const candidate = titled ? (titled[1] ?? titled[2] ?? titled[3]) : meta.split(/\s+/)[0];

    // A word with no dot is not a file name ("{1,3}", "showLineNumbers").
    if (!candidate || !candidate.includes(".") || candidate.includes("="))
        return undefined;

    // Only the last part of a path: a download cannot pick the folder.
    const base = candidate.split(/[\\/]/).pop() ?? "";
    const clean = base.replace(BAD_CHARACTERS, "_").replace(/^\.+$/, "").trim();

    return clean || undefined;
}

/** The name a code block is saved under. */
export function fenceFileName(language: string | undefined, meta: string | undefined): string {

    const named = namedFile(meta);

    if (named)
        return named;

    const extension = (language && EXTENSIONS[language.toLowerCase()]) || "txt";

    return `snippet.${extension}`;
}
