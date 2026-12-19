// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import * as fs from "fs";
import * as path from "path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Connector, Session } from "../connectors/base/connector";
import { Connectors } from "../connectors/base/Connectors";
import { choicesFrom } from "../connectors/base/settings";
import { schema } from "../connectors/base/toolInput";
import { SIGN_IN_CONNECTORS } from "../connectors/list";
import { eeshaPath } from "../paths";
import { changeSettings } from "../settingsPage";
import { accessAllowed, ADO_SOURCES, connector, GITHUB_SOURCES } from "./connectorKit";

/*
 * The connector base with made-up connectors: what a description gives,
 * the on/off switch, and that one that is off gives a session nothing.
 * Last: Azure DevOps and GitHub ask before every change.
 */

const settings = () => eeshaPath("settings.json");

const write = (json: unknown) => {

    fs.mkdirSync(path.dirname(settings()), { recursive: true });
    fs.writeFileSync(settings(), JSON.stringify(json));
};

const saved = () => JSON.parse(fs.readFileSync(settings(), "utf8"));

const session: Session = { chatId: "chat-1", place: { folders: [] } };

/** The least a connector can be, with one reading and one changing tool. */
const notes = (more: Partial<Connector> = {}): Connector => ({
    id: "notes",
    title: "Notes",
    about: "Notes kept somewhere.",
    onFromStart: true,
    note: () => "How to use the notes.",
    list: () => "The notes there are.",
    tools: [
        { name: "notes_list", description: "Lists.", inputSchema: schema({}), write: false, run: async () => ["one"] },
        { name: "notes_add", description: "Adds.", inputSchema: schema({}), write: true, describe: () => "Add a note.", run: async () => ({ done: true }) }
    ],
    paths: { rows: () => [{ name: "one", detail: "One", leaf: true }], item: () => ({ line: "Note one." }) },
    ...more
});

const service = (...list: Connector[]) => new Connectors({ list, folders: () => [], onSignIn: () => undefined, cacheFile: false });

beforeEach(() => fs.rmSync(settings(), { force: true }));

describe("a connector with no sign-in", () => {

    it("is on from the start, and its card has no sign-in, reach, sources or choices", async () => {

        expect(await service(notes()).cards()).toEqual([{ id: "notes", title: "Notes", about: "Notes kept somewhere.", on: true }]);
        expect(await service(notes({ onFromStart: undefined })).cards()).toEqual([expect.objectContaining({ on: false })]);
    });

    it("gives a session its text, its tools and its paths", async () => {

        const connectors = service(notes());

        expect(connectors.instructions(session)).toEqual({ first: ["How to use the notes."], last: ["The notes there are."] });
        expect(connectors.tools(session).map(tool => tool.name)).toEqual(["notes_list", "notes_add"]);
        expect(await connectors.search([], "", { session })).toEqual([{ name: "notes", detail: "Notes" }]);
        expect(await connectors.references("see >notes>one", session)).toEqual({ lines: ["Note one."] });
    });

    it("adds no text, tool or path once it is off, and its tools are refused at once", async () => {

        const connectors = service(notes());

        expect(await connectors.turn("notes", false)).toEqual({ ok: true });

        expect(connectors.instructions(session)).toEqual({ first: [], last: [] });
        expect(connectors.tools(session)).toEqual([]);
        expect(connectors.serves(session)).toBe(false);
        expect((await connectors.search([], "", { session })).some(row => row.name === "notes")).toBe(false);
        expect(await connectors.call("notes_list", {}, async () => true)).toMatchObject({ isError: true });
        expect(await connectors.references("see >notes>one", session)).toEqual({ lines: [], note: "Sent as plain text - >notes>one: Notes is off." });
    });

    it("writes only `enabled: false`, and nothing once it is on again", async () => {

        const connectors = service(notes());

        write({ debug: true });

        expect(await connectors.turn("notes", false)).toEqual({ ok: true });
        expect(saved()).toEqual({ debug: true, eesha: { connectors: { notes: { enabled: false } } } });

        await connectors.turn("notes", true);
        expect(saved().eesha?.connectors?.notes).toBeUndefined();
        expect(connectors.isOn("notes")).toBe(true);
    });

    it("cannot be connected or disconnected, and an unknown one cannot be turned on", async () => {

        const connectors = service(notes());

        expect(await connectors.save("notes", { reach: [], sources: {} })).toHaveProperty("problem");
        expect(await connectors.remove("notes")).toHaveProperty("problem");
        expect(await connectors.turn("nope", true)).toEqual({ problem: "There is no connector called nope." });
    });

    it("is left out of a session it does not fit, or that goes without it, and a call from there is refused", async () => {

        const connectors = service(notes({ fits: one => !one.readOnly }));

        for (const other of [{ ...session, readOnly: true }, { ...session, without: ["notes"] }]) {

            expect(connectors.tools(other)).toEqual([]);
            expect(connectors.instructions(other)).toEqual({ first: [], last: [] });
            expect(await connectors.call("notes_list", {}, { session: other, ask: async () => true, note: () => undefined })).toMatchObject({ isError: true });
        }
    });
});

describe("a change", () => {

    it("asks first when the connector says nothing about it, and no answer is a no", async () => {

        const ask = vi.fn(async () => false);

        expect(await service(notes()).call("notes_add", {}, ask)).toEqual({ text: "The person said no. Nothing was changed.", isError: true });
        expect(ask).toHaveBeenCalledWith({ connector: "notes", title: "Notes", tool: "notes_add", text: "Add a note." });
    });

    it("does not ask when the connector says so, but is still refused where nobody could answer", async () => {

        const connectors = service(notes({ asks: () => false }));
        const ask = vi.fn(async () => false);

        expect((await connectors.call("notes_add", {}, ask)).isError).toBeUndefined();
        expect(await connectors.call("notes_add", {}, { session: { ...session, unattended: true }, ask, note: () => undefined })).toMatchObject({ isError: true });
        expect(ask).not.toHaveBeenCalled();
    });
});

describe("Azure DevOps and GitHub", () => {

    const before = {
        ado: { reach: [{ org: "contoso", project: "Web" }], sources: { workitems: "write" } },
        github: { reach: ["octocat/hello"], sources: { issues: "read" } }
    };

    it("saved before the switch are on, and not connected is off", () => {

        const connectors = service(...SIGN_IN_CONNECTORS);

        expect(["ado", "github"].map(id => connectors.isOn(id))).toEqual([false, false]);

        write({ eesha: { connectors: before } });

        expect(["ado", "github"].map(id => connectors.isOn(id))).toEqual([true, true]);
        expect(choicesFrom(saved(), SIGN_IN_CONNECTORS).github?.reach).toEqual(["octocat/hello"]);
    });

    it("keep their choices when turned off, also through a save", async () => {

        const connectors = service(...SIGN_IN_CONNECTORS);

        write({ eesha: { connectors: before } });

        await connectors.turn("github", false);

        expect(saved().eesha.connectors).toEqual({ ...before, github: { ...before.github, enabled: false } });
        expect(connectors.tools(session).some(tool => tool.name.startsWith("gh_"))).toBe(false);

        await connectors.save("github", { reach: ["octocat/other"], sources: { issues: "write" } });

        expect(connectors.isOn("github")).toBe(false);

        await connectors.turn("github", true);

        expect(saved().eesha.connectors.github).toMatchObject({ reach: ["octocat/other"], sources: { issues: "write" } });
        expect(connectors.isOn("github")).toBe(true);

        await connectors.remove("github");

        // Disconnected, and still turned on: the card offers Connect again.
        expect(saved().eesha.connectors).toEqual({ ado: before.ado, github: { enabled: true } });
        expect(connectors.isOn("github")).toBe(false);
    });

    it("can be turned on before they are connected, and give a session nothing until they are", async () => {

        const connectors = service(...SIGN_IN_CONNECTORS);
        const card = async () => (await connectors.cards({ quick: true })).find(one => one.id === "github")!;

        expect((await card()).on).toBe(false);
        expect(await connectors.turn("github", true)).toEqual({ ok: true });

        expect(saved().eesha.connectors).toEqual({ github: { enabled: true } });
        expect(await card()).toMatchObject({ on: true });
        expect((await card()).config).toBeUndefined();
        expect(connectors.isOn("github")).toBe(false);
        expect(connectors.tools(session)).toEqual([]);
        expect(connectors.instructions(session)).toEqual({ first: [], last: [] });

        await connectors.save("github", { reach: ["octocat/hello"], sources: { issues: "read" } });

        expect(connectors.isOn("github")).toBe(true);

        await connectors.remove("github");
        await connectors.turn("github", false);

        expect(saved().eesha).toBeUndefined();
        expect((await card()).on).toBe(false);

        // Saved from a window that was still open when it was turned off: the choices are kept, and it stays off.
        await connectors.save("github", { reach: ["octocat/hello"], sources: { issues: "read" } });

        expect(await card()).toMatchObject({ on: false, config: { reach: ["octocat/hello"] } });
    });

    it("lose nothing when several are changed at once", async () => {

        const connectors = service(...SIGN_IN_CONNECTORS, notes());

        await Promise.all([
            connectors.turn("notes", false),
            connectors.turn("ado", true),
            changeSettings({ theme: "light" }),
            connectors.turn("github", true)
        ]);

        expect(saved().eesha).toEqual({ theme: "light", connectors: { notes: { enabled: false }, ado: { enabled: true }, github: { enabled: true } } });
    });

    it("never say that a change need not ask", () => {

        for (const id of ["ado", "github"] as const)
            expect(connector(id).asks, id).toBeUndefined();
    });

    it("send nothing for any changing tool when the answer is no", async () => {

        const fetcher = vi.fn();
        const sources = (id: "ado" | "github") => Object.fromEntries((id === "ado" ? ADO_SOURCES : GITHUB_SOURCES).map(one => [one, accessAllowed(id, one, "write") ? "write" as const : "read" as const]));

        const connectors = new Connectors({
            list: SIGN_IN_CONNECTORS,
            folders: () => [],
            onSignIn: () => undefined,
            readConfig: () => ({ ado: { reach: before.ado.reach, sources: sources("ado") }, github: { reach: before.github.reach, sources: sources("github") } }),
            fetcher: fetcher as unknown as typeof fetch,
            tokens: { get: async () => "token", forget: () => undefined },
            cacheFile: false
        });

        const writes = SIGN_IN_CONNECTORS.flatMap(one => [...one.tools ?? []]).filter(tool => tool.write);

        expect(writes.length).toBeGreaterThan(15);

        for (const tool of writes)
            expect((await connectors.call(tool.name, {}, async () => false)).isError, tool.name).toBe(true);

        expect(fetcher).not.toHaveBeenCalled();
    });
});
