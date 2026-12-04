import { describe, expect, it } from "vitest";

import { explorerAddress, explorerOfAddress } from "../explorerAddress";
import { workspaceParts } from "../pageAddress";

/*
 * File explorer's address: /explorer, and /explorer?path=<folder>.
 */

describe("File explorer's address", () => {

    it("is /explorer, with the folder in `path` when there is one", () => {

        expect(explorerAddress()).toBe("/explorer");
        expect(explorerAddress("D:\\Work\\eesha code")).toBe("/explorer?path=D%3A%5CWork%5Ceesha+code");
    });

    it("reads back the folder it was made with", () => {

        const address = new URL(explorerAddress("D:\\Work\\eesha code"), "http://127.0.0.1");

        expect(explorerOfAddress(address.pathname, address.search)).toEqual({ folder: "D:\\Work\\eesha code" });
        expect(explorerOfAddress("/explorer", "")).toEqual({});
        expect(explorerOfAddress("/explorer", "?path=")).toEqual({});
    });

    it("is not any other address", () => {

        expect(explorerOfAddress("/", "?path=D%3A%5C")).toBeUndefined();
        expect(explorerOfAddress("/explorer/more", "")).toBeUndefined();
        expect(explorerOfAddress("/explorers", "")).toBeUndefined();
    });

    it("is never a workspace's: a workspace named explorer gets explorer-2", () => {

        const parts = workspaceParts([{ name: "Explorer", folders: ["D:\\x"], created: 1 }]);

        expect([...parts.values()]).toEqual(["explorer-2"]);
    });
});
