import { spawn } from "child_process";
import * as path from "path";

/*
 * Hands a file or folder on this computer to the system, which opens it
 * in its own app: a text file in its editor, a picture in its viewer, a
 * folder in Explorer or Finder. Used for a file a chat reply names that
 * is outside the chat's folders, after the person clicks it.
 *
 * Programs and scripts are never handed over. The path is in text the
 * AI wrote, and text the AI read can fool it into writing one. The
 * system would run such a file on one click.
 */

/**
 * Extensions the system runs rather than shows, on Windows, macOS or
 * Linux. `.js`, `.vbs` and `.wsf` run under Windows Script Host; `.py`
 * runs where Python is set up to open it.
 */
const RUNS = new Set([
    "exe", "com", "bat", "cmd", "ps1", "psm1", "psd1", "vbs", "vbe", "js", "jse", "wsf", "wsh", "msi", "msp", "mst",
    "scr", "hta", "cpl", "msc", "lnk", "url", "pif", "reg", "inf", "scf", "jar", "appref-ms", "application", "gadget",
    "sh", "bash", "zsh", "command", "app", "pkg", "dmg", "py", "pyw", "pl", "rb", "run", "bin", "appimage", "deb", "rpm"
]);

/** Whether the system would run this file rather than show it. */
export function runsWhenOpened(file: string): boolean {

    const extension = path.extname(file).slice(1).toLowerCase();

    return RUNS.has(extension);
}

/**
 * Opens `file` (a full path) in the system's own app for it. Refuses a
 * program or script (see {@link runsWhenOpened}).
 *
 * No shell, so nothing in the path can be read as a second command.
 *
 * @param onFail Told when the system's opener could not be started.
 * @returns false when refused or nothing could be started at once.
 */
export function openWithSystem(file: string, onFail?: (error: Error) => void): boolean {

    if (runsWhenOpened(file))
        return false;

    // Windows: Explorer opens a file with its app (or asks which one,
    // for a file it has none for) and a folder as a window.
    const [command, args] = process.platform === "win32"
        ? ["explorer.exe", [file]]
        : process.platform === "darwin"
            ? ["open", [file]]
            : ["xdg-open", [file]];

    return start(command, args, onFail);
}

/**
 * Opens a folder (a full path) as a window in Explorer or Finder. On macOS
 * a folder named like a program (`Some.app`) is one: it is only selected
 * in its parent folder, not started.
 */
export function openFolder(folder: string, onFail?: (error: Error) => void): boolean {

    if (process.platform === "darwin" && runsWhenOpened(folder))
        return showInFolder(folder, onFail);

    return process.platform === "win32"
        ? start("explorer.exe", [folder], onFail)
        : start(process.platform === "darwin" ? "open" : "xdg-open", [folder], onFail);
}

/**
 * Shows a file in its folder, selected. It is never started, so this is
 * safe for a program too. Linux has no common way to select a file: there
 * only the folder opens.
 */
export function showInFolder(file: string, onFail?: (error: Error) => void): boolean {

    // Explorer wants the quotes around the path only, not around the whole
    // argument as Node would put them. A Windows path never holds a quote.
    return process.platform === "win32"
        ? start("explorer.exe", [`/select,"${file}"`], onFail, true)
        : process.platform === "darwin"
            ? start("open", ["-R", file], onFail)
            : start("xdg-open", [path.dirname(file)], onFail);
}

/** Starts the system's opener. `verbatim`: Windows gets the arguments as they are written. */
function start(command: string, args: string[], onFail?: (error: Error) => void, verbatim = false): boolean {

    try {

        // No windowsHide: with it, Explorer opens its window hidden.
        const child = spawn(command, args, { detached: true, stdio: "ignore", windowsVerbatimArguments: verbatim });

        // A missing program comes as an event, not a throw - and an
        // `error` event nobody listens to would stop the whole server.
        child.once("error", error => onFail?.(error));
        child.unref();

        return true;

    } catch (error) {

        onFail?.(error instanceof Error ? error : new Error(String(error)));

        return false;
    }
}
