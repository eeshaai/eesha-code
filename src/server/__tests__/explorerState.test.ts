// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterAll, describe, expect, it } from "vitest";

import { checkExplorerState, explorerStateNow, FOLDERS_MAX, sessionTabsIn, SESSIONS_MAX, TABS_MAX, withSessionTabs } from "../explorerState";

/*
 * What File explorer keeps for its next visit: checked when a page sends
 * it, and cleaned of what is gone when it is read.
 */

const root = fs.mkdtempSync(path.join(os.tmpdir(), "eesha-explorer-state-"));
const here = path.join(root, "a.ts");
const folder = path.join(root, "src");
const MARK = String.fromCharCode(0x2060);

fs.writeFileSync(here, "a\n");
fs.mkdirSync(folder);

afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe("the state a page sends", () => {

    it("keeps full paths only, the preview flag, and the file in front when it is one of the tabs", () => {

        expect(checkExplorerState({
            tabs: [{ path: here, preview: true }, { path: "relative.ts" }, { nope: 1 }, null],
            active: here,
            folders: [folder, "relative", folder, MARK + folder]
        })).toEqual({ tabs: [{ path: here, preview: true }], active: here, folders: [folder, MARK + folder] });

        expect(checkExplorerState({ tabs: [{ path: here }], active: "C:\\other.ts", folders: [] })).toEqual({ tabs: [{ path: here }], folders: [] });
    });

    it("refuses what is not a state, and cuts a long one to size", () => {

        expect(checkExplorerState(undefined)).toBeUndefined();
        expect(checkExplorerState({ tabs: "x", folders: [] })).toBeUndefined();

        const many = checkExplorerState({
            tabs: Array.from({ length: TABS_MAX + 5 }, (_, at) => ({ path: path.join(root, `${at}.ts`) })),
            folders: Array.from({ length: FOLDERS_MAX + 5 }, (_, at) => path.join(root, `f${at}`))
        });

        expect(many?.tabs).toHaveLength(TABS_MAX);
        expect(many?.folders).toHaveLength(FOLDERS_MAX);
    });
});

describe("the state read back", () => {

    it("leaves out files and folders that are gone, says how many files, and puts the first tab in front when the front one is gone", () => {

        const gone = path.join(root, "gone.ts");

        expect(explorerStateNow({
            tabs: [{ path: gone }, { path: here }],
            active: gone,
            folders: [folder, MARK + folder, path.join(root, "nothing")]
        })).toEqual({ state: { tabs: [{ path: here }], active: here, folders: [folder, MARK + folder] }, gone: 1 });
    });

    it("is empty when nothing was kept", () => {

        expect(explorerStateNow(undefined)).toEqual({ state: { tabs: [], folders: [] }, gone: 0 });
    });
});

describe("a session's tabs", () => {

    const tabs = (file: string) => ({ tabs: [{ path: file }], folders: [folder] });

    it("keeps each session's own, newest last, with no folders, and finds them by the session's id - an id of digits too", () => {

        let kept = withSessionTabs(undefined, "123", tabs(here));
        kept = withSessionTabs(kept, "chat-b", tabs(here));
        kept = withSessionTabs(kept, "123", { tabs: [{ path: here, preview: true }], folders: [] });

        expect(kept.map(one => one.chatId)).toEqual(["chat-b", "123"]);
        expect(sessionTabsIn(kept, "chat-b")).toEqual({ tabs: [{ path: here }], folders: [] });
        expect(sessionTabsIn(kept, "123")).toEqual({ tabs: [{ path: here, preview: true }], folders: [] });
        expect(sessionTabsIn(kept, "other")).toBeUndefined();
    });

    it("forgets a session once it has no tabs, and keeps only the newest sessions", () => {

        expect(withSessionTabs(withSessionTabs(undefined, "a", tabs(here)), "a", { tabs: [], folders: [] })).toEqual([]);

        let kept = withSessionTabs(undefined, "first", tabs(here));

        for (let at = 0; at < SESSIONS_MAX; at++)
            kept = withSessionTabs(kept, `s${at}`, tabs(here));

        expect(kept).toHaveLength(SESSIONS_MAX);
        expect(sessionTabsIn(kept, "first")).toBeUndefined();
    });
});
