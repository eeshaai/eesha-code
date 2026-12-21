import * as fs from "fs";
import * as http from "http";
import * as path from "path";

import { chatPath, type PageRoute, workspaceParts, workspacePath } from "../../shared/pageAddress";
import { DESIGN_POLICY, designPage } from "../artifacts";
import { versionPage } from "../designVersions";
import { readWorkspaces } from "../workspaces";
import type { EeshaServer } from "../EeshaServer";
import { addressedChats } from "./chatList";
import { sendText } from "./replies";

/*
 * Serving the page's HTML and its files.
 */

export const CONTENT_TYPES: Record<string, string> = {
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".map": "application/json; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".woff2": "font/woff2"
};

/**
 * The page's rules: only our own scripts run, and nothing loads from
 * anywhere else. The nonce is for a plugin's page in a spec: it sits in
 * an iframe that takes this policy, so its scripts carry the nonce.
 *
 * Frames: the Evaluator page shows each variant's chat in a frame, and
 * that frame is this same page. So the page may frame itself and be
 * framed by itself, and by nothing else.
 */
export const pagePolicy = (nonce: string) => [
    "default-src 'none'",
    `script-src 'self' 'nonce-${nonce}'`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "frame-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'self'"
].join("; ");

/**
 * The new address of an older one: `/?chat=<id>` (with `spec` and
 * `specFolder`) and `/workspace?workspace=<key>`. Nothing: not one, or
 * nothing is there - the page then says so as it did. A column's
 * frame (`column=1`) keeps its address.
 */
export function newAddressOf(server: EeshaServer, url: URL): string | undefined {

    const query = url.searchParams;
    const name = query.get("spec") || undefined;
    const folder = query.get("specFolder") || undefined;
    const spec = name ? { spec: name, ...(folder ? { folder } : {}) } : undefined;

    if (url.pathname === "/" && query.get("chat") && query.get("column") !== "1") {

        const chat = addressedChats(server).find(one => one.chatId === query.get("chat"));

        return chat ? chatPath(chat, workspaceParts(readWorkspaces(server.store)), spec) : undefined;
    }

    if (url.pathname.replace(/\/+$/, "") === "/workspace" && query.get("workspace"))
        return workspacePath(query.get("workspace")!, workspaceParts(readWorkspaces(server.store)), spec);

    return undefined;
}

/**
 * The page, with the theme set before anything draws, so it never
 * flashes light. `route`: what a workspace or session address found,
 * for the page to read (pageRoute.ts).
 */
export function page(server: EeshaServer, response: http.ServerResponse, route?: PageRoute): void {

    let html: string;

    try {

        html = fs.readFileSync(path.join(server.options.webRoot, "index.html"), "utf8");

    } catch {

        return sendText(response, 500, "The page is missing - build Eesha Code first (npm run build in Eesha Code).");
    }

    response.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": pagePolicy(server.pluginNonce),
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Cache-Control": "no-store"
    });

    const themed = html.replaceAll("__THEME__", server.theme).replaceAll("__FONT_SIZE__", String(server.fontSize)).replaceAll("__WINDOWS__", server.windows).replaceAll("__EDITOR_AREA__", server.editorArea);

    // In the head, before the scripts read it.
    const meta = route ? `<meta name="eesha-route" content="${attributeText(JSON.stringify(route))}">\n` : "";

    response.end(meta ? themed.replace(/<\/head>|<body/, found => `${meta}${found}`) : themed);
}

/** A file of the page: a script, its stylesheet, a chunk. Nothing outside dist/web. */
export function asset(server: EeshaServer, response: http.ServerResponse, relative: string): void {

    const root = path.resolve(server.options.webRoot);
    const file = path.resolve(root, relative);

    if (!file.startsWith(root + path.sep))
        return sendText(response, 404, "Not found.");

    let bytes: Buffer;

    try {

        bytes = fs.readFileSync(file);

    } catch {

        return sendText(response, 404, "Not found.");
    }

    response.writeHead(200, {
        "Content-Type": CONTENT_TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-cache"
    });

    response.end(bytes);
}

/** A design, for its frame. Its rules are its own, not the page's - see DESIGN_POLICY. */
export function design(response: http.ServerResponse, file: string | null, version: string | null): void {

    const html = version === null ? designPage(file) : versionPage(file, Number(version));

    if (html === undefined)
        return sendText(response, 404, "This design is not there any more, or is larger than 10 MB.");

    response.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": DESIGN_POLICY,
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Cache-Control": "no-store"
    });

    response.end(html);
}

/** Text safe inside an HTML attribute in double quotes. */
export function attributeText(text: string): string {

    return text.replaceAll("&", "&amp;").replaceAll("\"", "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

/** Whether the request is at `address` already - its path, and the spec it names. */
export function sameAddress(url: URL, address: string): boolean {

    const wanted = new URL(address, url);
    const decoded = (text: string) => { try { return decodeURIComponent(text); } catch { return text; } };
    const specOf = (query: URLSearchParams) => `${query.get("spec") ?? ""}\n${query.get("specFolder") ?? ""}`;

    return decoded(wanted.pathname) === decoded(url.pathname) && specOf(wanted.searchParams) === specOf(url.searchParams);
}

/**
 * What the page is told for a workspace or session address with nothing
 * there: one part is a workspace page with no workspace, more is a
 * session that is not there - the page says so for each.
 */
export function missingRoute(pathname: string): PageRoute {

    return pathname.split("/").filter(Boolean).length === 1 ? { workspace: "" } : { chat: "missing" };
}
