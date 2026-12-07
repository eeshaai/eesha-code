import { describe, expect, it } from "vitest";
import { openWithSystem, runsWhenOpened } from "../openWithSystem";

describe("runsWhenOpened", () => {

    it("is true for programs and scripts, whatever the case", () => {

        for (const file of ["C:\\a\\setup.EXE", "run.ps1", "go.bat", "go.cmd", "tool.js", "x.vbs", "link.lnk", "page.url", "fix.reg", "app.msi", "a.jar", "install.sh", "tool.py"])
            expect(runsWhenOpened(file), file).toBe(true);
    });

    it("is false for files the system only shows, and for no extension", () => {

        for (const file of ["notes.txt", "a.json", "pic.png", "doc.pdf", "page.html", "C:\\Windows\\System32\\drivers\\etc\\hosts", "C:\\Work"])
            expect(runsWhenOpened(file), file).toBe(false);
    });
});

describe("openWithSystem", () => {

    it("refuses a program without starting anything", () => {

        expect(openWithSystem("C:\\a\\setup.exe")).toBe(false);
    });
});
