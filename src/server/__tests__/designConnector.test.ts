// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import * as fs from "fs";
import * as path from "path";

import { beforeEach, describe, expect, it } from "vitest";

import { artifactsDir } from "../artifacts";
import { Connectors } from "../connectors/base/Connectors";
import type { Session } from "../connectors/base/connector";
import { designConnector } from "../design/connector";
import { eeshaPath } from "../paths";
import { writeSession } from "../sessions";

/** Designs as a connector: the guide, and which designs a session may see. */

const TITLES = new Map([["2026-12-05T05-30-00-aaa111", "Own chat"], ["2026-12-05T06-30-00-bbb222", "Shop pages"], ["2026-12-06T05-30-00-ccc333", "Secret work"], ["2026-12-07T05-30-00-ddd444", "Loose chat"]]);

const connectors = new Connectors({ list: [designConnector({ titles: () => TITLES })], folders: () => [], onSignIn: () => undefined, cacheFile: false });

function design(chatId: string, name: string, text: string, workspace?: string): string {

    const file = path.join(artifactsDir(chatId), name);

    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    writeSession(chatId, { folders: [], scratch: false, ...(workspace ? { workspace } : {}) });

    return file;
}

const session = (chatId: string, workspace?: string): Session => ({
    chatId,
    place: { folders: [], ...(workspace ? { workspace: { key: workspace, name: workspace } } : {}) },
    artifacts: artifactsDir(chatId)
});

const call = async (name: string, args: unknown, from: Session | undefined) => {

    const answer = await connectors.call(name, args, { ...(from ? { session: from } : {}), ask: async () => { throw new Error("asked"); }, note: () => undefined });

    return { ...answer, isError: !!answer.isError };
};

let own: string;
let same: string;
let other: string;
let loose: string;

beforeEach(() => {

    fs.rmSync(eeshaPath("sessions"), { recursive: true, force: true });
    fs.rmSync(eeshaPath("settings.json"), { force: true });

    own = design("2026-12-05T05-30-00-aaa111", "login-page.html", "<p>own</p>", "ws");
    same = design("2026-12-05T06-30-00-bbb222", "cart.html", "<p>cart</p>", "ws");
    other = design("2026-12-06T05-30-00-ccc333", "plans.html", "<p>secret</p>", "elsewhere");
    loose = design("2026-12-07T05-30-00-ddd444", "idea.html", "<p>idea</p>");
});

const mine = () => session("2026-12-05T05-30-00-aaa111", "ws");

describe("the design tools", () => {

    it("are the guide, the list and the read, and none of them writes", () => {

        expect(connectors.tools(mine()).map(tool => tool.name)).toEqual(["design_guide", "design_list", "design_read"]);
    });

    it("leave only two lines in the session's instructions, which send the AI to the guide", async () => {

        const { first, last } = connectors.instructions(mine());

        expect(last).toEqual([]);
        expect(first).toHaveLength(1);
        expect(first[0].split("\n")).toHaveLength(2);
        expect(first[0]).toContain(artifactsDir("2026-12-05T05-30-00-aaa111"));
        expect(first[0]).toContain("design_guide");

        const guide = await call("design_guide", {}, mine());

        expect(guide.isError).toBe(false);
        expect(guide.text).toContain("design-system.html");
        expect(guide.text).toContain("look in their project for its look");
        expect(guide.text.length).toBeGreaterThan(first[0].length * 5);
    });

    it("say it is the only place for files in a session with no folder", async () => {

        const from = { ...mine(), noFolder: true };

        expect(connectors.instructions(from).first[0]).toContain("the one place where you may save files");
        expect((await call("design_guide", {}, from)).text).not.toContain("look in their project");
    });

    it("list this session's designs and its workspace's, with no other workspace's", async () => {

        expect(JSON.parse((await call("design_list", {}, mine())).text)).toEqual([
            { name: "Login page", file: own, session: "this session" },
            { name: "Cart", file: same, session: "Shop pages" }
        ]);

        // In no workspace: only its own.
        expect(JSON.parse((await call("design_list", {}, session("2026-12-07T05-30-00-ddd444"))).text)).toEqual([{ name: "Idea", file: loose, session: "this session" }]);
    });

    it("read only a design on that list", async () => {

        expect(await call("design_read", { file: same }, mine())).toEqual({ text: "<p>cart</p>", isError: false });

        const key = eeshaPath("sessions", "key.html");

        fs.writeFileSync(key, "key");

        for (const file of [other, loose, key, path.join(artifactsDir("2026-12-05T05-30-00-aaa111"), "..", "2026-12-06T05-30-00-ccc333-artifacts", "plans.html"), "login-page.html"])
            expect(await call("design_read", { file }, mine()), file).toMatchObject({ isError: true });

        expect(await call("design_read", { file: own }, undefined)).toMatchObject({ isError: true });
    });

    it("are not for a side chat, or a session that makes no designs", async () => {

        for (const from of [{ ...mine(), readOnly: true }, { chatId: "x", place: { folders: [] } }]) {

            expect(connectors.tools(from)).toEqual([]);
            expect(connectors.instructions(from).first).toEqual([]);
            expect(await call("design_guide", {}, from)).toMatchObject({ isError: true });
        }
    });

    it("are refused in a running session once designs are off", async () => {

        await connectors.turn("design", false);

        expect(connectors.tools(mine())).toEqual([]);
        expect(await call("design_guide", {}, mine())).toMatchObject({ isError: true });
    });
});

describe("`>design>`", () => {

    const rows = async (levels: string[], query = "", from = mine()) => (await connectors.search(["design", ...levels], query, { session: from })).map(row => row.name);

    it("shows this session's designs, then the other sessions of the workspace", async () => {

        expect(await rows([])).toEqual(["login-page", "bbb222"]);
        expect(await rows([], "shop")).toEqual(["bbb222"]);
        expect(await rows(["bbb222"])).toEqual(["cart"]);
    });

    it("shows and sends nothing of another workspace, also when its path is typed", async () => {

        expect(await rows(["ccc333"])).toEqual([]);
        expect(await rows([], "", session("2026-12-07T05-30-00-ddd444"))).toEqual(["idea"]);

        expect(await connectors.references("like >design>ccc333>plans", mine())).toEqual({
            lines: [],
            note: "Sent as plain text - >design>ccc333>plans: no such design in this session or its workspace."
        });
    });

    it("sends the file and the session it is from", async () => {

        expect(await connectors.references("like >design>bbb222>cart and >design>login-page", mine())).toEqual({
            lines: [
                `Design "Cart" from the session "Shop pages" - ${same} - read it with design_read.`,
                `Design "Login page" of this session - ${own} - read it with design_read.`
            ]
        });
    });

    it("tells apart two other sessions of the same month, also when their ids end the same", async () => {

        const later = design("2026-12-08T05-30-00-eee555", "cart.html", "<p>later</p>", "ws");

        TITLES.set("2026-12-08T05-30-00-eee555", "Later chat");

        expect((await rows([])).sort()).toEqual(["bbb222", "eee555", "login-page"]);
        expect((await connectors.references(">design>bbb222>cart", mine())).lines[0]).toContain(same);
        expect((await connectors.references(">design>eee555>cart", mine())).lines[0]).toContain(later);

        const twin = design("2026-12-09T05-30-00-bbb222", "cart.html", "<p>twin</p>", "ws");

        expect(await rows([])).toEqual(expect.arrayContaining(["2026-12-05t06-30-00-bbb222", "2026-12-09t05-30-00-bbb222"]));
        expect((await connectors.references(">design>2026-12-09t05-30-00-bbb222>cart", mine())).lines[0]).toContain(twin);
        expect((await connectors.references(">design>bbb222>cart", mine())).lines).toEqual([]);
    });

    it("is not offered or sent in a side chat, which has no design tools", async () => {

        const side = { ...mine(), readOnly: true };

        expect(await rows([], "", side)).toEqual([]);
        expect((await connectors.search([], "", { session: side })).map(row => row.name)).not.toContain("design");
        expect(await connectors.references(">design>login-page", side)).toEqual({ lines: [], note: "Sent as plain text - >design>login-page: Designs cannot be used in this session." });
    });

    it("is only in a session's message box", async () => {

        expect(await connectors.search(["design"], "")).toEqual([]);
        expect(await connectors.search([], "")).not.toContainEqual(expect.objectContaining({ name: "design" }));
    });
});
