import { fromBase64Url, publicKeyBytes, toBase64Url } from "./crypto";

/*
 * What the PC and a paired phone say to each other through the relay.
 *
 * Two layers:
 *
 *   1. The envelope (`Envelope`): plain JSON the relay can see. It holds
 *      only a session id, the fresh public keys of the handshake, and
 *      encrypted bytes. Nothing about the chats.
 *   2. Inside the encrypted bytes (`PhoneSays`, `PcSays`): the requests
 *      and the live events, the same JSON the Eesha Code page uses.
 *
 * No Node imports here: the phone's web app is built from this file too.
 */

/** The envelope version. Anything else is ignored. */
export const ENVELOPE_VERSION = 1;

export type Envelope =

    /** The handshake: each side's fresh public key for this session. The phone sends first. */
    | { v: 1; s: string; h: string }

    /** One encrypted message: its counter and its bytes - see SecureSession. */
    | { v: 1; s: string; n: number; d: string }

    /**
     * The PC refuses the session, in plain words. `unknown-phone`: this
     * phone is not paired (it was removed). `bad-session`: the handshake
     * or a message did not check out.
     */
    | { v: 1; s: string; x: "unknown-phone" | "bad-session" };

/** A session id: the phone makes it, 16 random bytes as base64url. */
export const SESSION_ID = /^[A-Za-z0-9_-]{16,64}$/;

/** Reads an envelope from the relay. Undefined for anything that is not one. */
export function readEnvelope(text: string): Envelope | undefined {

    let value: unknown;

    try {

        value = JSON.parse(text);

    } catch {

        return undefined;
    }

    if (!value || typeof value !== "object")
        return undefined;

    const one = value as Record<string, unknown>;

    if (one.v !== ENVELOPE_VERSION || typeof one.s !== "string" || !SESSION_ID.test(one.s))
        return undefined;

    if (typeof one.h === "string")
        return { v: 1, s: one.s, h: one.h };

    if (typeof one.n === "number" && typeof one.d === "string")
        return { v: 1, s: one.s, n: one.n, d: one.d };

    if (one.x === "unknown-phone" || one.x === "bad-session")
        return { v: 1, s: one.s, x: one.x };

    return undefined;
}

// ---------------------------------------------------------------
// Inside the encryption
// ---------------------------------------------------------------

/** From the phone to the PC, once the session is open. */
export type PhoneSays =

    /** A request to one of the page's API paths (`PHONE_API`). Answered by `answer` with the same id. */
    | { op: "call"; id: number; path: string; body: Record<string, unknown> }

    /** Opens a live view: like a browser tab showing a chat. Its events come as `event`. */
    | { op: "open"; view: string; chat?: string }

    /** Closes a live view. */
    | { op: "close"; view: string }

    /** Nothing to say: keeps the session alive. */
    | { op: "ping" };

/** From the PC to the phone, once the session is open. */
export type PcSays =

    /** The session is open: the first message. `name`: the PC's name. */
    | { op: "ready"; name: string; version: string }

    /** The answer to a `call`: the HTTP status and the JSON the server answered. */
    | { op: "answer"; id: number; status: number; body: unknown }

    /** One live event for a view: what the page gets on its WebSocket. */
    | { op: "event"; view: string; data: unknown }

    /** A view ended on the PC's side. */
    | { op: "closed"; view: string }

    | { op: "pong" };

/**
 * The page's API paths a phone may call - only what a chat on a phone
 * needs. Everything else (settings, files, the shell, git, connectors...)
 * is refused, so a phone cannot change the PC's setup.
 */
export const PHONE_API: readonly string[] = [
    "/api/chats",
    "/api/chat",
    "/api/reply",
    "/api/session"
];

/** The chat messages a phone may send on `/api/chat`. A message with files is refused: those are paths on the PC. */
export const PHONE_CHAT_MESSAGES: readonly string[] = ["ready", "send", "answer", "cancel"];

/** The largest message, encrypted, that goes on the relay. The relay itself takes up to 1 MB. */
export const MAX_RELAY_MESSAGE = 900 * 1024;

// ---------------------------------------------------------------
// The pairing link in the QR code
// ---------------------------------------------------------------

/** What the QR code holds, after `#pair=` in the relay's address. The fragment never reaches the relay. */
export interface PairingOffer {

    /** The PC's id on the relay. */
    pcId: string;

    /** The PC's long-lived public key, base64url. */
    pcKey: string;

    /** The one-use secret, base64url. */
    secret: string;

    /** The PC's name, as the phone shows it. */
    name: string;

    /** When the offer ends, epoch ms. */
    until: number;
}

/** How long a pairing QR code works. */
export const PAIRING_MS = 10 * 60 * 1000;

/** The link the QR code holds: the relay's own address, with the offer after `#pair=`. */
export function pairingLink(relayUrl: string, offer: PairingOffer): string {

    const json = JSON.stringify({ p: offer.pcId, k: offer.pcKey, s: offer.secret, n: offer.name, u: offer.until });

    return `${relayUrl.replace(/\/+$/, "")}/#pair=${toBase64Url(new TextEncoder().encode(json))}`;
}

/** The offer in a `#pair=` fragment (or the whole link). Undefined when it is not one. */
export function readPairingLink(text: string): PairingOffer | undefined {

    const at = text.indexOf("#pair=");
    const part = at >= 0 ? text.slice(at + "#pair=".length) : text;

    try {

        const json = JSON.parse(new TextDecoder().decode(fromBase64Url(part.trim()))) as Record<string, unknown>;

        if (typeof json.p !== "string" || typeof json.k !== "string" || typeof json.s !== "string" || typeof json.n !== "string" || typeof json.u !== "number")
            return undefined;

        publicKeyBytes(json.k);

        if (fromBase64Url(json.s).length < 16)
            return undefined;

        return { pcId: json.p, pcKey: json.k, secret: json.s, name: json.n.slice(0, 80), until: json.u };

    } catch {

        return undefined;
    }
}
