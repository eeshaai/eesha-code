import { spawn } from "child_process";
import * as fs from "fs";
import * as path from "path";

import { EnvService } from "../env/envService";
import { isWebAddress, openInBrowser } from "./openInBrowser";

/*
 * Opens Eesha Code's own page in an app window: Chrome or Edge started
 * with `--app`, which shows the page with no address bar, no tabs and no
 * browser toolbar. Only `eesha start`, `eesha restart --open` and
 * `eesha open` use this. Every other link, such as an MCP server's
 * sign-in page, still opens in the default browser (openInBrowser.ts).
 *
 * Chrome is tried first, then Edge (on Linux, Chromium too). When none is
 * found, or the one found cannot be started, the page opens in the
 * default browser, as it did before.
 *
 * The window uses the browser's normal profile. So a link the page opens
 * in a new tab (Ctrl+click, a pull request, the repository) opens in a
 * normal window of that browser, with its address bar.
 */

/** The environment names the Windows install folders are read from. */
const WINDOWS_FOLDERS = ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"] as const;

/** Where Chrome and Edge are installed, Chrome first. */
function candidates(platform: NodeJS.Platform, env: Readonly<Record<string, string>>): string[] {

    if (platform === "win32") {

        const under = (folder: string, ...rest: string[]) => env[folder] ? [path.win32.join(env[folder], ...rest)] : [];

        return [
            ...under("ProgramFiles", "Google", "Chrome", "Application", "chrome.exe"),
            ...under("ProgramFiles(x86)", "Google", "Chrome", "Application", "chrome.exe"),
            ...under("LOCALAPPDATA", "Google", "Chrome", "Application", "chrome.exe"),
            ...under("ProgramFiles(x86)", "Microsoft", "Edge", "Application", "msedge.exe"),
            ...under("ProgramFiles", "Microsoft", "Edge", "Application", "msedge.exe")
        ];
    }

    if (platform === "darwin")
        return [
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"
        ];

    return [
        "/usr/bin/google-chrome",
        "/usr/bin/google-chrome-stable",
        "/usr/bin/chromium",
        "/usr/bin/chromium-browser",
        "/snap/bin/chromium",
        "/usr/bin/microsoft-edge",
        "/usr/bin/microsoft-edge-stable"
    ];
}

/**
 * The browser program that can open an app window on this machine, or
 * undefined when there is none. The arguments are for tests.
 */
export function appWindowBrowser(
    platform: NodeJS.Platform = process.platform,
    env: Readonly<Record<string, string>> = EnvService.pick(WINDOWS_FOLDERS),
    exists: (file: string) => boolean = fs.existsSync): string | undefined {

    return candidates(platform, env).find(file => exists(file));
}

/**
 * Opens `url` in an app window, or in the default browser when no app
 * window can be opened.
 *
 * @param onFail Told when no browser could be started at all.
 * @returns false when the address was refused or nothing could be
 *          started at once; true when a browser was asked.
 */
export function openAppWindow(url: string, onFail?: (error: Error) => void): boolean {

    if (!isWebAddress(url))
        return false;

    const browser = appWindowBrowser();

    if (!browser)
        return openInBrowser(url, onFail);

    try {

        // No shell: the address is one argument, so nothing in it can run as a command.
        const child = spawn(browser, [`--app=${url}`], { detached: true, stdio: "ignore" });

        // The browser could not start after all: the default browser
        // instead. An `error` event nobody listens to would also stop
        // the whole process.
        child.once("error", () => openInBrowser(url, onFail));
        child.unref();

        return true;

    } catch {

        return openInBrowser(url, onFail);
    }
}
