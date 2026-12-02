import { describe, expect, it } from "vitest";

import type { Workspace } from "../../server/protocol";
import { workspaceAddress } from "../pageRoute";
import { placeLink } from "../WorkspacePicker";

/*
 * The header's workspace menu: a workspace's row is a link, so a
 * middle-click opens its page in a new tab.
 */

const API: Workspace = { name: "api", folders: ["D:/work/api"] };

describe("the link of a row in the workspace menu", () => {

    it("is the workspace's page, the same page a left click goes to", () => {

        expect(placeLink({ key: "api-key", workspace: API })).toBe(workspaceAddress("api-key"));
    });

    it("is there for an archived workspace too", () => {

        expect(placeLink({ key: "old-key", workspace: { ...API, archived: true } })).toBe(workspaceAddress("old-key"));
    });

    it("is not there for No workspace, so a middle-click does nothing on it", () => {

        expect(placeLink({ key: "" })).toBeUndefined();
    });
});
