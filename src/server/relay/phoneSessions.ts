import * as crypto from "crypto";

import { makeKeyPair, phoneIdOf, publicKeyBytes, SecureSession, toBase64Url, type KeyPair } from "../../shared/relay/crypto";
import { MAX_RELAY_MESSAGE, PHONE_API, PHONE_CHAT_MESSAGES, readEnvelope, type Envelope, type PcSays, type PhoneSays } from "../../shared/relay/messages";
import type { PairedPhone } from "./relayFile";

/*
 * The PC's side of every phone session: the handshake, the encryption,
 * and what a phone may ask for.
 *
 * A phone is let in only when its public key is one this PC paired
 * (relay.json), and only with a key exchange that proves it holds the
 * matching private key. What a phone may then do is narrow:
 *
 *   1. Call only the API paths in PHONE_API, and on /api/chat send only
 *      the chat messages in PHONE_CHAT_MESSAGES, with no files.
 *   2. Act only on the views it opened itself. A phone cannot name a
 *      browser tab on the PC and send into its chat.
 *
 * The relay is never trusted: everything here comes through it, so
 * everything is checked.
 */

/** What the server gives the phone sessions: its API, and live views like a browser tab's. */
export interface RelayHost {

    /** The PC's name, as phones show it. */
    name(): string;

    version: string;

    /** One request to the page's API, as the page would make it. Answers the HTTP status and the JSON. */
    call(path: string, body: Record<string, unknown>): Promise<{ status: number; body: unknown }>;

    /**
     * Opens a live view, like a browser tab: `send` gets each event the tab
     * would get, `ended` is called when the server ends it. Answers the
     * function that closes it.
     */
    openView(view: string, chat: string | undefined, send: (data: unknown) => void, ended: () => void): () => void;
}

/** How the PC sends one envelope to one phone, through the relay. */
export type SendToPhone = (phoneId: string, payload: string) => Promise<void>;

/** A session with no message for this long is closed, with its views. The phone pings every 25 seconds. */
export const SESSION_IDLE_MS = 90_000;

/** At most this many sessions per phone (one per open phone tab); the oldest goes when another comes. */
export const SESSIONS_PER_PHONE = 4;

/** At most this many live views per session. */
export const VIEWS_PER_SESSION = 8;

/** A view name the phone picks. */
const PHONE_VIEW = /^[A-Za-z0-9_-]{1,40}$/;

interface Session {

    id: string;

    phoneId: string;

    secure: SecureSession;

    /** The phone's view names, and the server's own view id and close function for each. */
    views: Map<string, { serverView: string; close: () => void }>;

    lastHeard: number;

    /** Messages in and out each go one at a time, in order: the counters must match. */
    incoming: Promise<void>;

    outgoing: Promise<void>;

    closed: boolean;
}

export class PhoneSessions {

    private readonly sessions = new Map<string, Session>();

    private readonly sweep: NodeJS.Timeout;

    constructor(
        private readonly keys: KeyPair,
        private readonly pcId: string,
        private readonly phones: () => PairedPhone[],
        private readonly host: RelayHost,
        private readonly send: SendToPhone,
        private readonly now: () => number = Date.now) {

        this.sweep = setInterval(() => this.closeIdle(), 30_000);
        this.sweep.unref();
    }

    /** How many sessions are open now, for `eesha relay status`. */
    get open(): number {

        return this.sessions.size;
    }

    /** One message from a phone, as the relay handed it over. Never throws. */
    async fromPhone(phoneId: string, payload: string): Promise<void> {

        const envelope = readEnvelope(payload);

        if (!envelope)
            return;

        if ("h" in envelope)
            return this.handshake(phoneId, envelope);

        if ("n" in envelope) {

            const session = this.sessions.get(envelope.s);

            // A session of another phone: the relay mixed it up, or someone tries. Ignored.
            if (!session || session.phoneId !== phoneId)
                return;

            session.incoming = session.incoming.then(() => this.receive(session, envelope));

            return session.incoming;
        }
    }

    /** Closes every session of this phone - it was removed. */
    dropPhone(phoneId: string): void {

        for (const session of [...this.sessions.values()])
            if (session.phoneId === phoneId)
                this.end(session, "unknown-phone");
    }

    /** Closes every session: the relay link is going. */
    closeAll(): void {

        clearInterval(this.sweep);

        for (const session of [...this.sessions.values()])
            this.close(session);
    }

    private async handshake(phoneId: string, envelope: Extract<Envelope, { h: string }>): Promise<void> {

        // The same session started twice is the relay sending it again: ignored.
        if (this.sessions.has(envelope.s))
            return;

        const phone = this.phones().find(one => one.id === phoneId);

        let phoneEphemeral: Uint8Array;

        try {

            phoneEphemeral = publicKeyBytes(envelope.h);

        } catch {

            return;
        }

        if (!phone)
            return this.sendEnvelope(phoneId, { v: 1, s: envelope.s, x: "unknown-phone" });

        const phoneKey = publicKeyBytes(phone.key);

        // The saved key must be the one the relay routes by: a mismatch means relay.json was edited by hand.
        if (await phoneIdOf(phoneKey) !== phoneId)
            return this.sendEnvelope(phoneId, { v: 1, s: envelope.s, x: "unknown-phone" });

        const fresh = await makeKeyPair(false);

        const secure = await SecureSession.open("pc", {
            ownKey: this.keys.privateKey,
            otherKey: phoneKey,
            ownEphemeral: fresh.privateKey,
            otherEphemeral: phoneEphemeral,
            phoneEphemeral,
            pcEphemeral: fresh.publicKey,
            pcId: this.pcId,
            phoneId,
            sessionId: envelope.s
        });

        const ofPhone = [...this.sessions.values()].filter(one => one.phoneId === phoneId).sort((a, b) => a.lastHeard - b.lastHeard);

        while (ofPhone.length >= SESSIONS_PER_PHONE)
            this.close(ofPhone.shift()!);

        const session: Session = {
            id: envelope.s,
            phoneId,
            secure,
            views: new Map(),
            lastHeard: this.now(),
            incoming: Promise.resolve(),
            outgoing: Promise.resolve(),
            closed: false
        };

        this.sessions.set(session.id, session);

        await this.sendEnvelope(phoneId, { v: 1, s: session.id, h: toBase64Url(fresh.publicKey) });

        this.say(session, { op: "ready", name: this.host.name(), version: this.host.version });

        await session.outgoing;
    }

    private async receive(session: Session, envelope: Extract<Envelope, { n: number }>): Promise<void> {

        if (session.closed)
            return;

        let said: PhoneSays;

        try {

            said = JSON.parse(await session.secure.open(envelope.n, envelope.d)) as PhoneSays;

        } catch {

            // Changed, replayed, out of order, or sealed with another key: the session is over.
            return this.end(session, "bad-session");
        }

        session.lastHeard = this.now();

        if (!said || typeof said !== "object")
            return;

        switch (said.op) {

            case "ping":
                return this.say(session, { op: "pong" });

            case "call":
                return this.call(session, said);

            case "open":
                return this.openView(session, said.view, said.chat);

            case "close": {

                const view = typeof said.view === "string" ? session.views.get(said.view) : undefined;

                if (view) {

                    session.views.delete(said.view);
                    view.close();
                }

                return;
            }
        }
    }

    private async call(session: Session, said: Extract<PhoneSays, { op: "call" }>): Promise<void> {

        const id = said.id;

        if (typeof id !== "number")
            return;

        const answer = (status: number, body: unknown) => this.say(session, { op: "answer", id, status, body });

        const refused = this.refusal(session, said);

        if (refused)
            return answer(refused.status, { problem: refused.problem });

        // The phone names its own view; the server knows it by its own id.
        const body = { ...said.body };

        if (typeof body.view === "string")
            body.view = session.views.get(body.view)!.serverView;

        try {

            const result = await this.host.call(said.path, body);

            answer(result.status, result.body);

        } catch (error) {

            answer(502, { problem: `The PC could not answer: ${(error as Error).message}` });
        }
    }

    /** Why a phone's request is refused, or nothing when it may go. */
    private refusal(session: Session, said: Extract<PhoneSays, { op: "call" }>): { status: number; problem: string } | undefined {

        if (typeof said.path !== "string" || !PHONE_API.includes(said.path))
            return { status: 403, problem: "A phone cannot do that." };

        const body = said.body;

        if (!body || typeof body !== "object" || Array.isArray(body))
            return { status: 400, problem: "Send a JSON object." };

        if ("view" in body && (typeof body.view !== "string" || !session.views.has(body.view)))
            return { status: 409, problem: "That view is not open on this phone." };

        if ((said.path === "/api/chat" || said.path === "/api/reply") && !("view" in body))
            return { status: 400, problem: "Name the view." };

        if (said.path === "/api/chat") {

            const message = body.message as Record<string, unknown> | undefined;

            if (!message || typeof message !== "object" || typeof message.type !== "string" || !PHONE_CHAT_MESSAGES.includes(message.type))
                return { status: 403, problem: "A phone cannot send that to a chat." };

            if (message.type === "send" && (message.files !== undefined || message.tools !== undefined || typeof message.text !== "string"))
                return { status: 403, problem: "A phone sends text only." };
        }

        return undefined;
    }

    private openView(session: Session, view: unknown, chat: unknown): void {

        if (typeof view !== "string" || !PHONE_VIEW.test(view))
            return;

        if (chat !== undefined && typeof chat !== "string")
            return;

        // The same name again: the old one goes first, as a browser tab's reload does.
        session.views.get(view)?.close();
        session.views.delete(view);

        if (session.views.size >= VIEWS_PER_SESSION)
            return this.say(session, { op: "closed", view });

        // The server's own id for it: never one a browser tab or another phone uses.
        const serverView = `relay-${crypto.randomBytes(12).toString("hex")}`;

        let ended = false;

        const close = this.host.openView(serverView, chat, data => this.say(session, { op: "event", view, data }), () => {

            if (ended)
                return;

            ended = true;

            if (session.views.get(view)?.serverView === serverView)
                session.views.delete(view);

            this.say(session, { op: "closed", view });
        });

        session.views.set(view, {
            serverView,
            close: () => {

                ended = true;
                close();
            }
        });
    }

    /** Seals one message to the phone, in order after the ones before it. */
    private say(session: Session, message: PcSays): void {

        if (session.closed)
            return;

        session.outgoing = session.outgoing.then(async () => {

            if (session.closed)
                return;

            let sealed = await session.secure.seal(JSON.stringify(message));

            // Too big for the relay: the phone gets a short line in its place.
            if (sealed.d.length > MAX_RELAY_MESSAGE)
                sealed = await session.secure.seal(JSON.stringify(tooBig(message)));

            await this.sendEnvelope(session.phoneId, { v: 1, s: session.id, n: sealed.n, d: sealed.d });

        }).catch(() => {

            // The relay link dropped: the phone starts a new session when it is back.
        });
    }

    private async sendEnvelope(phoneId: string, envelope: Envelope): Promise<void> {

        try {

            await this.send(phoneId, JSON.stringify(envelope));

        } catch {

            // The relay link dropped.
        }
    }

    /** Tells the phone why, then closes. */
    private end(session: Session, why: "unknown-phone" | "bad-session"): void {

        this.close(session);
        void this.sendEnvelope(session.phoneId, { v: 1, s: session.id, x: why });
    }

    private close(session: Session): void {

        if (session.closed)
            return;

        session.closed = true;
        this.sessions.delete(session.id);

        for (const view of session.views.values())
            view.close();

        session.views.clear();
    }

    private closeIdle(): void {

        const now = this.now();

        for (const session of [...this.sessions.values()])
            if (now - session.lastHeard > SESSION_IDLE_MS)
                this.close(session);
    }
}

/** What goes in place of a message too big for the relay. */
function tooBig(message: PcSays): PcSays {

    if (message.op === "answer")
        return { op: "answer", id: message.id, status: 413, body: { problem: "The answer was too big to send to the phone." } };

    if (message.op === "event")
        return { op: "event", view: message.view, data: { type: "eesha.note", text: "A part of this chat was too big to send to the phone. Open it on the PC to see it." } };

    return message;
}
