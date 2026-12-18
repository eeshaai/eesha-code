// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import { afterEach, describe, expect, it, vi } from "vitest";

import { folderKey } from "../protocol";
import { chatAddress, columnAddress, columnOfAddress, EVAL_PATH, evalAddress, evalOfAddress, evalShownOfAddress, goTo, NEW_PATH, newSessionAddress, newSessionOfAddress, onPageMove, onSettingsMove, PAGE_PATHS, pageOfPath, routeOf, SDD_PATH, sddAddress, sddOfAddress, setAddressBook, sideAddress, SETTINGS_PATHS, SETTINGS_SECTIONS, settingsAddress, showsFeatures, WORKSPACE_PATH, workspaceAddress, workspaceOfAddress } from "../../web/pageRoute";

describe("the Settings addresses", () => {

    it("names the section from the path", () => {

        expect(pageOfPath("/settings/runtimes")).toBe("runtimes");
        expect(pageOfPath("/settings/connectors")).toBe("connectors");
        expect(pageOfPath("/settings/storage/")).toBe("storage");

        for (const section of SETTINGS_SECTIONS)
            expect(pageOfPath(`/settings/${section}`)).toBe(section);
    });

    it("opens General for plain /settings", () => {

        expect(pageOfPath("/settings")).toBe("general");
        expect(pageOfPath("/settings/")).toBe("general");
    });

    it("names no section for the chat or any other path", () => {

        expect(pageOfPath("/")).toBeUndefined();
        expect(pageOfPath("")).toBeUndefined();
        expect(pageOfPath("/connectors")).toBeUndefined();
        expect(pageOfPath("/connectors/ado")).toBeUndefined();
        expect(pageOfPath("/settings/nope")).toBeUndefined();
        expect(pageOfPath("/settings/runtimes/x")).toBeUndefined();
        expect(pageOfPath("/Settings")).toBeUndefined();
    });

    it("gives each section its own address, with no chat in it", () => {

        expect(settingsAddress("connectors")).toBe("/settings/connectors");
        expect(settingsAddress()).toBe("/settings/general");
    });

    it("shows Features only when the query has showFF, with any value", () => {

        expect(showsFeatures("?showFF")).toBe(true);
        expect(showsFeatures("?showFF=1")).toBe(true);
        expect(showsFeatures("?a=b&showFF")).toBe(true);

        expect(showsFeatures("")).toBe(false);
        expect(showsFeatures("?showff")).toBe(false);
        expect(showsFeatures("?other=showFF")).toBe(false);
    });


    it("lists every path that shows Settings, and each one names a section", () => {

        for (const path of SETTINGS_PATHS)
            expect(pageOfPath(path)).toBeDefined();

        expect(SETTINGS_PATHS).toContain("/settings/features");
    });
});

describe("the session addresses", () => {

    it("puts only the session in its address", () => {

        expect(chatAddress("abc")).toBe("/?chat=abc");
        expect(chatAddress("a b&c")).toBe("/?chat=a+b%26c");
    });

    it("gives the start page the plain address", () => {

        expect(chatAddress(undefined)).toBe("/");
        expect(chatAddress("")).toBe("/");
    });

    it("gets the page for each path once", () => {

        expect(PAGE_PATHS).toEqual(expect.arrayContaining(["/", "/settings/runtimes", SDD_PATH]));
        expect(new Set(PAGE_PATHS).size).toBe(PAGE_PATHS.length);
    });
});

describe("the /new address", () => {

    it("starts in No workspace with no query, and in a workspace by its key", () => {

        expect(newSessionAddress()).toBe("/new");
        expect(newSessionAddress("d:/app::b")).toBe("/new?workspace=d%3A%2Fapp%3A%3Ab");
    });

    it("reads back what it wrote", () => {

        const written = new URL(newSessionAddress("d:/app::b"), "http://127.0.0.1");

        expect(newSessionOfAddress(written.pathname, written.search)).toEqual({ workspace: "d:/app::b" });
        expect(newSessionOfAddress("/new", "")).toEqual({});
        expect(newSessionOfAddress("/new/", "?workspace=")).toEqual({});
    });

    it("is not /new on any other path", () => {

        expect(newSessionOfAddress("/", "?workspace=k")).toBeUndefined();
        expect(newSessionOfAddress("/new/x", "")).toBeUndefined();
        expect(newSessionOfAddress("/news", "")).toBeUndefined();
    });

    it("gets the page from the server, and always loads it", () => {

        expect(PAGE_PATHS).toContain(NEW_PATH);
        expect(routeOf("/new", "http://127.0.0.1/")).toBeUndefined();
    });
});

describe("the SDD addresses", () => {

    it("names a workspace's spec, or with no spec the workspace's list only", () => {

        expect(sddAddress("c:/work/billing", "mask-secrets")).toBe("/sdd?workspace=c%3A%2Fwork%2Fbilling&spec=mask-secrets");
        expect(sddAddress("c:/work/billing")).toBe("/sdd?workspace=c%3A%2Fwork%2Fbilling");
    });

    it("has no spec without a workspace", () => {

        expect(sddAddress(undefined, "mask-secrets")).toBe("/sdd");
        expect(sddAddress(undefined)).toBe("/sdd");
    });

    it("reads back what it wrote", () => {

        const written = new URL(sddAddress("c:/work/a b&c", "spec.one"), "http://127.0.0.1");

        expect(sddOfAddress(written.pathname, written.search)).toEqual({ workspace: "c:/work/a b&c", spec: "spec.one" });
    });

    it("reads the plain path, a trailing slash, and drops a spec named with no workspace", () => {

        expect(sddOfAddress("/sdd", "")).toEqual({});
        expect(sddOfAddress("/sdd/", "?workspace=k")).toEqual({ workspace: "k" });
        expect(sddOfAddress("/sdd", "?spec=lost")).toEqual({});
        expect(sddOfAddress("/sdd", "?workspace=&spec=lost")).toEqual({});
    });

    it("is not the SDD module on any other path", () => {

        expect(sddOfAddress("/", "?workspace=k&spec=s")).toBeUndefined();
        expect(sddOfAddress("/settings", "")).toBeUndefined();
        expect(sddOfAddress("/sdd/x", "")).toBeUndefined();
    });

    it("is one of the paths the server sends the page for", () => {

        expect(PAGE_PATHS).toContain(SDD_PATH);
    });

    it("names a spec in another folder, and a phase or a session to show first - the Spec explorer's clicks", () => {

        const more = { folder: "d:/code/ui lib", phase: "design", session: { ownerId: "implement@wave:2", iteration: 3 } };
        const written = new URL(sddAddress("k", "login", more), "http://127.0.0.1");

        expect(sddOfAddress(written.pathname, written.search)).toEqual({ workspace: "k", spec: "login", ...more });

        // The session still open has no number.
        const open = new URL(sddAddress("k", "login", { session: { ownerId: "design" } }), "http://127.0.0.1");

        expect(sddOfAddress(open.pathname, open.search)).toEqual({ workspace: "k", spec: "login", session: { ownerId: "design" } });
    });

    it("drops the folder, phase and session with no spec, and a session number that is not one", () => {

        expect(sddAddress("k", undefined, { folder: "d:/x", phase: "design" })).toBe("/sdd?workspace=k");
        expect(sddOfAddress("/sdd", "?workspace=k&folder=d%3A%2Fx&phase=design")).toEqual({ workspace: "k" });
        expect(sddOfAddress("/sdd", "?workspace=k&spec=s&session=design&n=abc")).toEqual({ workspace: "k", spec: "s", session: { ownerId: "design" } });
    });
});

describe("the workspace page addresses", () => {

    it("names the workspace by its key, and reads it back", () => {

        const written = new URL(workspaceAddress("c:/work/a b&c"), "http://x");

        expect(written.pathname).toBe(WORKSPACE_PATH);
        expect(workspaceOfAddress(written.pathname, written.search)).toBe("c:/work/a b&c");
    });

    it("is a workspace page with no workspace when the key is missing or empty", () => {

        expect(workspaceOfAddress("/workspace", "")).toBe("");
        expect(workspaceOfAddress("/workspace/", "?workspace=")).toBe("");
    });

    it("is not a workspace page on any other path", () => {

        expect(workspaceOfAddress("/", "?workspace=k")).toBeUndefined();
        expect(workspaceOfAddress("/sdd", "?workspace=k")).toBeUndefined();
        expect(workspaceOfAddress("/workspace/x", "?workspace=k")).toBeUndefined();
    });

    it("gets the page from the server, so a reload shows it again", () => {

        expect(PAGE_PATHS).toContain(WORKSPACE_PATH);
    });
});

describe("the Evaluator addresses", () => {

    it("names one evaluation in the path, and the list with none", () => {

        expect(evalAddress()).toBe(EVAL_PATH);
        expect(evalAddress("login-refactor")).toBe("/eval/login-refactor");

        expect(evalOfAddress("/eval")).toEqual({});
        expect(evalOfAddress("/eval/")).toEqual({});
        expect(evalOfAddress("/eval/login-refactor")).toEqual({ name: "login-refactor" });
    });

    it("says in the query what an evaluation's page shows: the report, or one variant alone", () => {

        expect(evalAddress("one", { report: true })).toBe("/eval/one?view=report");
        expect(evalAddress("one", { variant: "one-2" })).toBe("/eval/one?variant=one-2");
        expect(evalAddress("one", {})).toBe("/eval/one");

        // The list has nothing to show apart from itself.
        expect(evalAddress(undefined, { report: true })).toBe(EVAL_PATH);

        expect(evalShownOfAddress("")).toEqual({});
        expect(evalShownOfAddress("?view=report")).toEqual({ report: true });
        expect(evalShownOfAddress("?variant=one-2")).toEqual({ variant: "one-2" });
        expect(evalShownOfAddress("?view=report&variant=one-2")).toEqual({ report: true });
        expect(evalShownOfAddress("?view=other")).toEqual({});
    });

    it("is not the Evaluator on any other path", () => {

        expect(evalOfAddress("/")).toBeUndefined();
        expect(evalOfAddress("/evaluate")).toBeUndefined();
        expect(evalOfAddress("/eval/a/b")).toBeUndefined();
    });

    it("gives a variant's chat its own address, with nothing around it", () => {

        const written = new URL(columnAddress("2026-11-24T10-00-00-abc"), "http://x");

        expect(written.pathname).toBe("/");
        expect(columnOfAddress(written.search)).toBe(true);
        expect(written.searchParams.get("chat")).toBe("2026-11-24T10-00-00-abc");

        // A side chat's frame is one too.
        expect(columnOfAddress(new URL(sideAddress("abc"), "http://x").search)).toBe(true);

        // A session's own address is never a column, and a column needs a chat.
        expect(columnOfAddress("?chat=abc")).toBe(false);
        expect(columnOfAddress("?column=1")).toBe(false);
    });

    it("gets the page from the server", () => {

        expect(PAGE_PATHS).toContain(EVAL_PATH);
    });
});

/*
 * Which addresses the page shows with no page load (`goTo`, Back and
 * Forward, a click on a link) - read with the lists it has.
 */
describe("moving with no page load", () => {

    const BASE = "http://127.0.0.1:4000/login-bug";
    const WORKSPACE = { name: "Login bug", folders: ["D:\app"] };
    const KEY = folderKey("D:\app");
    const CHAT = { chatId: "2026-11-26T10-00-00-k3x9q2", title: "Fix the token", at: 1, folders: [], working: false, workspace: KEY };

    it("reads a session and a workspace page by name, the start page, and the older addresses by their query", () => {

        setAddressBook([CHAT], [WORKSPACE]);

        expect(chatAddress(CHAT.chatId)).toBe("/login-bug/fix-the-token-k3x9q2");
        expect(workspaceAddress(KEY, { spec: "login" })).toBe("/login-bug?spec=login");

        expect(routeOf("/login-bug/fix-the-token-k3x9q2", BASE)).toEqual({ route: { chat: CHAT.chatId }, address: "/login-bug/fix-the-token-k3x9q2" });
        expect(routeOf("/login-bug/login/old-name-k3x9q2", BASE)).toEqual({ route: { chat: CHAT.chatId, spec: { spec: "login" } }, address: "/login-bug/login/fix-the-token-k3x9q2" });
        expect(routeOf("/login-bug", BASE)).toEqual({ route: { workspace: KEY }, address: "/login-bug" });
        expect(routeOf("/", BASE)).toEqual({ address: "/" });
        expect(routeOf("/?chat=new-one", BASE)).toEqual({ address: "/?chat=new-one" });
        expect(routeOf(`/workspace?workspace=${encodeURIComponent(KEY)}`, BASE)).toEqual({ address: `/workspace?workspace=${encodeURIComponent(KEY)}` });

        setAddressBook([], []);
    });

    it("reads a Settings section from its path, the hidden Features query kept", () => {

        expect(routeOf("/settings/runtimes", BASE)).toEqual({ address: "/settings/runtimes" });
        expect(routeOf("/settings", BASE)).toEqual({ address: "/settings" });
        expect(routeOf("/settings/features?showFF", BASE)).toEqual({ address: "/settings/features?showFF" });
    });

    it("leaves to a real page load: the Evaluator, /sdd, a column, another site, a Settings section that is not one, and a name it has not heard of", () => {

        for (const address of ["/eval", "/eval/one", "/sdd?workspace=x&spec=y", "/?chat=a&column=1", "https://example.com/settings/general", "/settings/nope", "/someone-else", "/?key=abc"])
            expect(routeOf(address, BASE)).toBeUndefined();
    });
});


/** A stand-in for the browser's address bar: where it is, and each address added to Back. */
function fakeAddressBar(start: string): string[] {

    let url = new URL(start, "http://127.0.0.1:4000");
    const added: string[] = [];

    vi.stubGlobal("location", {
        get pathname() { return url.pathname; },
        get search() { return url.search; },
        get href() { return url.href; },
        assign: vi.fn(),
        replace: vi.fn(),
        reload: vi.fn()
    });

    vi.stubGlobal("history", {
        pushState: (_state: unknown, _title: string, address: string) => { url = new URL(address, url); added.push(address); },
        replaceState: (_state: unknown, _title: string, address: string) => { url = new URL(address, url); }
    });

    return added;
}

describe("moving between Settings sections", () => {

    afterEach(() => vi.unstubAllGlobals());

    it("changes only the section, does nothing for the section on screen, and draws the page afresh on leaving", () => {

        const added = fakeAddressBar("/");
        const page = vi.fn();
        const section = vi.fn();
        const offPage = onPageMove(page);

        // From the start page: the page is drawn afresh.
        goTo("/settings/general");
        expect(page).toHaveBeenCalledTimes(1);

        const offSection = onSettingsMove(section);

        goTo("/settings/runtimes");
        expect(section).toHaveBeenCalledTimes(1);
        expect(page).toHaveBeenCalledTimes(1);

        // The section already on screen: no move, no Back entry.
        goTo("/settings/runtimes");
        expect(section).toHaveBeenCalledTimes(1);
        expect(added).toEqual(["/settings/general", "/settings/runtimes"]);

        goTo("/");
        expect(page).toHaveBeenCalledTimes(2);
        expect(section).toHaveBeenCalledTimes(1);

        offPage();
        offSection();
    });
});
