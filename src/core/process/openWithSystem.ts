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

    try {

        const child = spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true });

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
