import { afterEach, describe, expect, it, vi } from "vitest";

import { type Workspace, workspaceKey } from "../../server/protocol";
import { startFromNewAddress } from "../app/newAddress";

/*
 * What /new does: a new session in No workspace with no folder, or in the
 * workspace it names, taking the place of /new in the tab's history.
 */

const API: Workspace = { name: "api", folders: ["D:/work/api", "D:/work/lib"] };
const OLD: Workspace = { name: "old", folders: ["D:/work/old"], archived: true };

afterEach(() => vi.unstubAllGlobals());

describe("/new", () => {

    it("starts a session in No workspace, with no folder, and leaves no Back entry to /new", () => {

        const newChat = vi.fn(async () => undefined);

        startFromNewAddress({}, [API], newChat, () => undefined);

        expect(newChat).toHaveBeenCalledWith(undefined, "", undefined, undefined, false, undefined, true);
    });

    it("starts a session in the workspace it names, in its main folder", () => {

        const newChat = vi.fn(async () => undefined);

        startFromNewAddress({ workspace: workspaceKey(API) }, [API], newChat, () => undefined);

        expect(newChat).toHaveBeenCalledWith("D:/work/api", "", undefined, workspaceKey(API), false, undefined, true);
    });

    it("starts nothing in a workspace that is gone or archived, says so, and goes to the start page", () => {

        const replace = vi.fn();

        vi.stubGlobal("location", { replace, assign: vi.fn(), href: "http://127.0.0.1/new", pathname: "/new", search: "" });

        for (const asked of ["gone", workspaceKey(OLD)]) {

            const newChat = vi.fn(async () => undefined);
            const toasts: string[] = [];

            startFromNewAddress({ workspace: asked }, [API, OLD], newChat, text => toasts.push(text));

            expect(newChat).not.toHaveBeenCalled();
            expect(toasts).toHaveLength(1);
        }

        expect(replace).toHaveBeenCalledWith("/");
    });
});
