import { describe, expect, it } from "vitest";

import { folderIn, folderKey, foldersDownTo, treeRows } from "../explorerTree";

/*
 * File explorer's tree: the rows it shows, and the folders it opens to
 * reach the folder in the address.
 */

const folder = (path: string) => ({ name: path.split(/[\\/]/).filter(Boolean).pop() ?? path, relativePath: path, isDirectory: true });
const file = (path: string) => ({ name: path.split(/[\\/]/).pop() ?? path, relativePath: path, isDirectory: false });

describe("folder keys", () => {

    it("compare a Windows path in lower case, with / and no / at the end", () => {

        expect(folderKey("D:\\")).toBe("d:");
        expect(folderKey("D:\\Work\\Eesha\\")).toBe("d:/work/eesha");
        expect(folderKey("d:/work/eesha")).toBe("d:/work/eesha");
    });

    it("keep the case of a path off Windows, and / alone", () => {

        expect(folderKey("/")).toBe("/");
        expect(folderKey("/home/Me/")).toBe("/home/Me");
    });
});

describe("the folders down to a folder", () => {

    it("start at the drive on Windows", () => {

        expect(foldersDownTo("D:\\Work\\eesha\\eesha-code")).toEqual(["d:", "d:/work", "d:/work/eesha", "d:/work/eesha/eesha-code"]);
        expect(foldersDownTo("D:\\")).toEqual(["d:"]);
    });

    it("start at / off Windows", () => {

        expect(foldersDownTo("/home/me")).toEqual(["/", "/home", "/home/me"]);
        expect(foldersDownTo("/")).toEqual(["/"]);
    });

    it("are found among the entries the server listed, whatever their case", () => {

        const drives = [folder("C:\\"), folder("D:\\")];
        const inside = [folder("D:\\Work"), file("D:\\work.txt")];

        expect(folderIn(drives, "d:")).toBe(drives[1]);
        expect(folderIn(inside, "d:/work")).toBe(inside[0]);
        expect(folderIn(inside, "d:/work.txt")).toBeUndefined();
    });
});

describe("the rows", () => {

    it("show each open folder's entries right after it, one level deeper", () => {

        const rows = treeRows({
            top: [folder("C:\\"), folder("D:\\")],
            loaded: { "D:\\": [folder("D:\\Work"), file("D:\\a.txt")], "D:\\Work": [] },
            expanded: { "D:\\": true, "D:\\Work": true },
            reading: {}
        });

        expect(rows.map(row => [row.entry.relativePath, row.level, row.parent ?? "", row.open ?? "file"])).toEqual([
            ["C:\\", 1, "", false],
            ["D:\\", 1, "", true],
            ["D:\\Work", 2, "D:\\", true],
            ["D:\\a.txt", 2, "D:\\", "file"]
        ]);

        expect(rows[2]?.empty).toBe(true);
        expect(rows[1]?.setSize).toBe(2);
        expect(rows[1]?.posInSet).toBe(2);
    });

    it("leave out the entries of a closed folder, and mark one being read", () => {

        const rows = treeRows({
            top: [folder("D:\\")],
            loaded: { "D:\\": [file("D:\\a.txt")] },
            expanded: {},
            reading: { "D:\\": true }
        });

        expect(rows).toHaveLength(1);
        expect(rows[0]?.reading).toBe(true);
    });
});
