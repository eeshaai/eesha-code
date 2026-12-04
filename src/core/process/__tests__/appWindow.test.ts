import { describe, expect, it } from "vitest";

import { appWindowBrowser, openAppWindow } from "../appWindow";

/* Eesha Code's page opens in Chrome or Edge with no address bar; with neither, in the default browser. */
describe("appWindowBrowser", () => {

    const windowsFolders = {
        "ProgramFiles": "C:\\Program Files",
        "ProgramFiles(x86)": "C:\\Program Files (x86)",
        "LOCALAPPDATA": "C:\\Users\\me\\AppData\\Local"
    };

    const chrome = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
    const chromeForOneUser = "C:\\Users\\me\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe";
    const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";

    const only = (...files: string[]) => (file: string) => files.includes(file);

    it("takes Chrome before Edge on Windows", () => {

        expect(appWindowBrowser("win32", windowsFolders, only(chrome, edge))).toBe(chrome);
    });

    it("takes Edge when Chrome is not installed", () => {

        expect(appWindowBrowser("win32", windowsFolders, only(edge))).toBe(edge);
    });

    it("finds Chrome installed for one user only", () => {

        expect(appWindowBrowser("win32", windowsFolders, only(chromeForOneUser, edge))).toBe(chromeForOneUser);
    });

    it("skips a folder whose environment name is not set", () => {

        const seen: string[] = [];

        appWindowBrowser("win32", { "ProgramFiles(x86)": "C:\\Program Files (x86)" }, file => { seen.push(file); return false; });

        expect(seen).toEqual([
            "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
            edge
        ]);
    });

    it("finds nothing when neither is installed", () => {

        expect(appWindowBrowser("win32", windowsFolders, only())).toBeUndefined();
    });

    it("looks in the usual places on macOS and Linux", () => {

        expect(appWindowBrowser("darwin", {}, only("/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge")))
            .toBe("/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge");

        expect(appWindowBrowser("linux", {}, only("/usr/bin/chromium", "/usr/bin/microsoft-edge"))).toBe("/usr/bin/chromium");
    });
});

describe("openAppWindow", () => {

    it("refuses anything but a web address without starting a program", () => {

        expect(openAppWindow("file:///C:/Windows/notepad.exe")).toBe(false);
        expect(openAppWindow("javascript:alert(1)")).toBe(false);
    });
});
