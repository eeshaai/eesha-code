import { afterEach, describe, expect, it } from "vitest";

import { makeKeyPair, phoneIdOf, toBase64Url, type KeyPair } from "../../../shared/relay/crypto";
import type { PcSays, PhoneSays } from "../../../shared/relay/messages";
import { PhoneEnd } from "../../../shared/relay/phoneEnd";
import { PhoneSessions, SESSION_IDLE_MS, type RelayHost } from "../phoneSessions";
import type { PairedPhone } from "../relayFile";

/** A server that records what the phone asked of it, with views the test drives. */
function fakeHost() {

    const calls: { path: string; body: Record<string, unknown> }[] = [];
    const views = new Map<string, { chat?: string; send: (data: unknown) => void; ended: () => void; closed: boolean }>();

    const host: RelayHost = {
        name: () => "SJ-DESKTOP",
        version: "4.0.0",
        async call(path, body) {

            calls.push({ path, body });

            return { status: 200, body: { ok: true, path } };
        },
        openView(view, chat, send, ended) {

            const entry = { chat, send, ended, closed: false };

            views.set(view, entry);

            return () => {

                entry.closed = true;
            };
        }
    };

    return { host, calls, views };
}

/** The PC's side, the relay between, and a phone that paired - all in memory. */
async function setUp(options: { paired?: boolean; now?: () => number } = {}) {

    const pcKeys: KeyPair = await makeKeyPair(true);
    const phoneKeys = await makeKeyPair(false);
    const phoneId = await phoneIdOf(phoneKeys.publicKey);
    const phones: PairedPhone[] = options.paired === false ? [] : [{ id: phoneId, name: "Pixel", key: toBase64Url(phoneKeys.publicKey), pairedAt: 1 }];
    const { host, calls, views } = fakeHost();

    const received: PcSays[] = [];
    const failures: string[] = [];
    const wire: string[] = [];

    let phone: PhoneEnd | undefined = undefined;

    const sessions = new PhoneSessions(pcKeys, "pc-1", () => phones, host, async (toPhone, payload) => {

        wire.push(payload);

        if (toPhone === phoneId)
            await phone!.fromPc(payload);

    }, options.now);

    const makePhone = (keys = phoneKeys, id = phoneId) => new PhoneEnd({
        ownKey: keys.privateKey,
        pcKey: pcKeys.publicKey,
        pcId: "pc-1",
        phoneId: id,
        deliver: payload => {

            wire.push(payload);

            return sessions.fromPhone(id, payload);
        },
        receive: message => received.push(message),
        failed: why => failures.push(why)
    });

    phone = makePhone();

    return { sessions, phone, phones, phoneId, calls, views, received, failures, wire, makePhone, setPhone: (one: PhoneEnd) => { phone = one; } };
}

/** Waits for the PC's queued messages to go out. */
const settle = () => new Promise(resolve => setTimeout(resolve, 20));

describe("phone sessions on the PC", () => {

    let close: (() => void) | undefined;

    afterEach(() => close?.());

    it("opens a session with a paired phone and says it is ready", async () => {

        const { sessions, phone, received } = await setUp();

        close = () => sessions.closeAll();

        await phone.begin();
        await settle();

        expect(phone.open).toBe(true);
        expect(received).toEqual([{ op: "ready", name: "SJ-DESKTOP", version: "4.0.0" }]);
    });

    it("tells a phone that is not paired, and opens nothing", async () => {

        const { sessions, phone, failures, received } = await setUp({ paired: false });

        close = () => sessions.closeAll();

        await phone.begin();
        await settle();

        expect(failures).toEqual(["unknown-phone"]);
        expect(received).toEqual([]);
        expect(sessions.open).toBe(0);
    });

    it("lets in only the phone that holds the paired key", async () => {

        const { sessions, phoneId, makePhone, setPhone, failures, received } = await setUp();

        close = () => sessions.closeAll();

        // Someone who knows the phone's id, but not its private key.
        const impostor = makePhone(await makeKeyPair(false), phoneId);

        setPhone(impostor);

        await impostor.begin();
        await settle();

        // The PC answers the handshake, but the impostor cannot open what it seals.
        expect(received).toEqual([]);
        expect(failures).toEqual(["bad-session"]);
    });

    it("passes a chat request to the server, with the phone's view turned into the server's own", async () => {

        const { sessions, phone, calls, views, received } = await setUp();

        close = () => sessions.closeAll();

        await phone.begin();
        await settle();

        await phone.say({ op: "open", view: "chat-1", chat: "c-1" });
        await settle();

        const [serverView] = [...views.keys()];

        expect(serverView).toMatch(/^relay-[0-9a-f]{24}$/);
        expect(views.get(serverView)!.chat).toBe("c-1");

        await phone.say({ op: "call", id: 7, path: "/api/chat", body: { view: "chat-1", message: { type: "send", text: "run the tests" } } });
        await settle();

        expect(calls).toEqual([{ path: "/api/chat", body: { view: serverView, message: { type: "send", text: "run the tests" } } }]);
        expect(received.at(-1)).toEqual({ op: "answer", id: 7, status: 200, body: { ok: true, path: "/api/chat" } });
    });

    it("sends a view's live events to the phone, under the phone's own view name", async () => {

        const { sessions, phone, views, received } = await setUp();

        close = () => sessions.closeAll();

        await phone.begin();
        await settle();
        await phone.say({ op: "open", view: "chat-1" });
        await settle();

        const view = [...views.values()][0];

        view.send({ type: "log", text: "Hello" });
        await settle();

        expect(received.at(-1)).toEqual({ op: "event", view: "chat-1", data: { type: "log", text: "Hello" } });

        view.ended();
        await settle();

        expect(received.at(-1)).toEqual({ op: "closed", view: "chat-1" });
    });

    it.each<[string, PhoneSays & { op: "call" }]>([
        ["a path a phone may not use", { op: "call", id: 1, path: "/api/settings", body: {} }],
        ["the shell", { op: "call", id: 1, path: "/api/shell/open", body: {} }],
        ["a view it did not open (a PC tab's)", { op: "call", id: 1, path: "/api/chat", body: { view: "pc-tab-view", message: { type: "send", text: "x" } } }],
        ["a chat message it may not send", { op: "call", id: 1, path: "/api/chat", body: { view: "v", message: { type: "undoFiles" } } }],
        ["a message with files", { op: "call", id: 1, path: "/api/chat", body: { view: "v", message: { type: "send", text: "x", files: [{ path: "C:/secret" }] } } }],
        ["a reply naming no view", { op: "call", id: 1, path: "/api/reply", body: { id: 3, value: "yes" } }]
    ])("refuses %s", async (_, request) => {

        const { sessions, phone, calls, received } = await setUp();

        close = () => sessions.closeAll();

        await phone.begin();
        await settle();
        await phone.say({ op: "open", view: "v" });
        await phone.say(request);
        await settle();

        expect(calls).toEqual([]);
        expect(received.at(-1)).toMatchObject({ op: "answer", id: 1 });
        expect((received.at(-1) as { status: number }).status).toBeGreaterThanOrEqual(400);
    });

    it("ends the session when the relay sends a message twice", async () => {

        const { sessions, phone, phoneId, wire, calls, failures } = await setUp();

        close = () => sessions.closeAll();

        await phone.begin();
        await settle();
        await phone.say({ op: "call", id: 1, path: "/api/chats", body: {} });
        await settle();

        expect(calls).toHaveLength(1);

        // The relay replays the phone's last envelope.
        const replayed = wire.filter(one => one.includes("\"n\":")).find(one => JSON.parse(one).n === 1)!;

        await sessions.fromPhone(phoneId, replayed);
        await settle();

        expect(calls).toHaveLength(1);
        expect(failures).toEqual(["bad-session"]);
        expect(sessions.open).toBe(0);
    });

    it("closes a removed phone's sessions and views at once", async () => {

        const { sessions, phone, phoneId, views, failures } = await setUp();

        close = () => sessions.closeAll();

        await phone.begin();
        await settle();
        await phone.say({ op: "open", view: "v" });
        await settle();

        sessions.dropPhone(phoneId);
        await settle();

        expect([...views.values()][0].closed).toBe(true);
        expect(failures).toEqual(["unknown-phone"]);
        expect(sessions.open).toBe(0);
    });

    it("never lets the relay read a prompt", async () => {

        const { sessions, phone, wire } = await setUp();

        close = () => sessions.closeAll();

        await phone.begin();
        await settle();
        await phone.say({ op: "open", view: "v" });
        await phone.say({ op: "call", id: 1, path: "/api/chat", body: { view: "v", message: { type: "send", text: "deploy the secret project" } } });
        await settle();

        expect(wire.join("\n")).not.toContain("secret project");
        expect(wire.join("\n")).not.toContain("SJ-DESKTOP");
    });

    it("answers a ping", async () => {

        const { sessions, phone, received } = await setUp();

        close = () => sessions.closeAll();

        await phone.begin();
        await settle();
        await phone.say({ op: "ping" });
        await settle();

        expect(received.at(-1)).toEqual({ op: "pong" });
    });

    it("lets a quiet session go, with its views", async () => {

        let now = 1_000;
        const { sessions, phone, views } = await setUp({ now: () => now });

        close = () => sessions.closeAll();

        await phone.begin();
        await settle();
        await phone.say({ op: "open", view: "v" });
        await settle();

        now += SESSION_IDLE_MS + 1;
        (sessions as unknown as { closeIdle(): void }).closeIdle();

        expect(sessions.open).toBe(0);
        expect([...views.values()][0].closed).toBe(true);
    });
});
