/*
 * The end-to-end encryption between Eesha Code on the PC and a paired
 * phone. The relay in the middle only passes the bytes on: it never has
 * a key, so it cannot read or change what is said by passing them on.
 * It also serves the phone app's code, though, so a taken-over relay
 * could serve changed code. See relay/README.md, part 1.
 *
 * Used by both sides: the PC (Node) and the phone's web app (a browser).
 * Only the Web Crypto API is used, which both have built in, so no
 * crypto package is needed.
 *
 * Keys
 *
 *   1. The PC has one long-lived X25519 key pair, made once by
 *      `eesha relay setup`.
 *   2. Each phone makes its own X25519 key pair when it is paired. The
 *      private half never leaves the phone's browser storage.
 *   3. Pairing (QR code) swaps the two public keys. From then on the PC
 *      answers only phones whose public key it saved.
 *
 * Each connection (a session)
 *
 *   1. The phone sends a fresh, one-use public key (an ephemeral key).
 *   2. The PC answers with its own fresh one.
 *   3. Both sides work out the same two AES-256-GCM keys, one for each
 *      direction, from two X25519 results: long-lived PC key with
 *      long-lived phone key (proves who both sides are), and fresh key
 *      with fresh key (new keys every session, so recorded traffic stays
 *      unreadable even if a long-lived key leaks later).
 *   4. Every message carries a counter that must go up by exactly one.
 *      A message the relay sends twice, drops or reorders is refused, and
 *      the session is dropped.
 */

/** Written into every key and every message, so this version's data is never read as another's. */
export const RELAY_PROTOCOL = "eesha-relay/1";

/** Which way a message goes: phone to PC, or PC to phone. Each way has its own key. */
export type Direction = "toPc" | "toPhone";

/** The Web Crypto API: global in browsers and in Node 20 and later. */
function subtle(): SubtleCrypto {

    const api = globalThis.crypto?.subtle;

    if (!api)
        throw new Error("This browser has no Web Crypto. Open the page over https.");

    return api;
}

// ---------------------------------------------------------------
// Bytes and text
// ---------------------------------------------------------------

/** Bytes as base64url text with no padding: safe in a URL and in JSON. */
export function toBase64Url(bytes: Uint8Array): string {

    let binary = "";

    for (const byte of bytes)
        binary += String.fromCharCode(byte);

    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The bytes of base64url text. Throws on text that is not base64url. */
export function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {

    if (!/^[A-Za-z0-9_-]*$/.test(text))
        throw new Error("Not base64url text.");

    const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);

    for (let i = 0; i < binary.length; i++)
        bytes[i] = binary.charCodeAt(i);

    return bytes;
}

/** `count` random bytes. */
export function randomBytes(count: number): Uint8Array<ArrayBuffer> {

    const bytes = new Uint8Array(count);

    globalThis.crypto.getRandomValues(bytes);

    return bytes;
}

/** Random text for an id: `count` random bytes as base64url. */
export function randomId(count = 16): string {

    return toBase64Url(randomBytes(count));
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function joined(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {

    const all = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let at = 0;

    for (const part of parts) {

        all.set(part, at);
        at += part.length;
    }

    return all;
}

/** Whether two byte arrays are the same, taking the same time whatever they hold. */
export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {

    if (a.length !== b.length)
        return false;

    let difference = 0;

    for (let i = 0; i < a.length; i++)
        difference |= a[i] ^ b[i];

    return difference === 0;
}

// ---------------------------------------------------------------
// Key pairs
// ---------------------------------------------------------------

/** An X25519 key pair, and its public half as the 32 bytes that go on the wire. */
export interface KeyPair {

    privateKey: CryptoKey;

    publicKey: Uint8Array;
}

/**
 * A new X25519 key pair. `extractable`: whether the private half can be
 * written out - true on the PC, which saves it to a file; false on the
 * phone, which keeps the key object itself in IndexedDB.
 */
export async function makeKeyPair(extractable: boolean): Promise<KeyPair> {

    const pair = await subtle().generateKey({ name: "X25519" }, extractable, ["deriveBits"]) as CryptoKeyPair;
    const publicKey = new Uint8Array(await subtle().exportKey("raw", pair.publicKey));

    return { privateKey: pair.privateKey, publicKey };
}

/** A private key written out, for the PC's key file. */
export async function exportPrivateKey(key: CryptoKey): Promise<string> {

    return toBase64Url(new Uint8Array(await subtle().exportKey("pkcs8", key)));
}

/** The PC's key pair back from its key file. */
export async function importKeyPair(privateKey: string, publicKey: string): Promise<KeyPair> {

    const key = await subtle().importKey("pkcs8", fromBase64Url(privateKey), { name: "X25519" }, false, ["deriveBits"]);

    return { privateKey: key, publicKey: publicKeyBytes(publicKey) };
}

/** A public key from the wire: exactly 32 bytes. Throws otherwise. */
export function publicKeyBytes(text: string): Uint8Array<ArrayBuffer> {

    const bytes = fromBase64Url(text);

    if (bytes.length !== 32)
        throw new Error("A public key must be 32 bytes.");

    return bytes;
}

async function agree(privateKey: CryptoKey, publicKey: Uint8Array): Promise<Uint8Array> {

    const other = await subtle().importKey("raw", publicKeyBytes(toBase64Url(publicKey)), { name: "X25519" }, false, []);

    return new Uint8Array(await subtle().deriveBits({ name: "X25519", public: other }, privateKey, 256));
}

async function sha256(bytes: Uint8Array): Promise<Uint8Array> {

    return new Uint8Array(await subtle().digest("SHA-256", joined(bytes)));
}

/**
 * A phone's id: the first 16 bytes of the SHA-256 of its public key.
 * The relay routes by it; it proves nothing alone.
 */
export async function phoneIdOf(phoneKey: Uint8Array): Promise<string> {

    return toBase64Url((await sha256(phoneKey)).subarray(0, 16));
}

// ---------------------------------------------------------------
// Pairing proof
// ---------------------------------------------------------------

async function hmac(secret: Uint8Array, data: Uint8Array): Promise<Uint8Array> {

    const key = await subtle().importKey("raw", joined(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);

    return new Uint8Array(await subtle().sign("HMAC", key, joined(data)));
}

/**
 * What the phone sends with its public key when it pairs: proof that it
 * read the one-use secret in the QR code. The relay passes the request
 * on but never saw the QR code, so it cannot make this proof, and so
 * cannot pair a key of its own - unless it changes the phone app it
 * serves, which can read the QR code's link.
 */
export async function pairingProof(secret: Uint8Array, pcId: string, phoneKey: Uint8Array): Promise<string> {

    return toBase64Url(await hmac(secret, joined(encoder.encode(`${RELAY_PROTOCOL}|pair|${pcId}|`), phoneKey)));
}

/** Whether `proof` is right for this secret and phone key. */
export async function checkPairingProof(secret: Uint8Array, pcId: string, phoneKey: Uint8Array, proof: string): Promise<boolean> {

    let given: Uint8Array;

    try {

        given = fromBase64Url(proof);

    } catch {

        return false;
    }

    return sameBytes(given, fromBase64Url(await pairingProof(secret, pcId, phoneKey)));
}

// ---------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------

/** What both sides need to work out a session's keys. */
export interface SessionKeys {

    /** This side's long-lived private key. */
    ownKey: CryptoKey;

    /** The other side's long-lived public key, saved at pairing. */
    otherKey: Uint8Array;

    /** This side's fresh private key for this session. */
    ownEphemeral: CryptoKey;

    /** The other side's fresh public key for this session. */
    otherEphemeral: Uint8Array;

    /** The phone's fresh public key and the PC's, in that order, whichever side this is. */
    phoneEphemeral: Uint8Array;

    pcEphemeral: Uint8Array;

    pcId: string;

    phoneId: string;

    /** The session's id, which the phone picks. */
    sessionId: string;
}

/**
 * One session's encryption, on one side. Messages each way must come in
 * order: the counter of each new message must be one more than the last.
 */
export class SecureSession {

    private sent = 0n;

    private received = 0n;

    private constructor(
        readonly sessionId: string,
        private readonly side: "pc" | "phone",
        private readonly toPc: CryptoKey,
        private readonly toPhone: CryptoKey) {}

    /** The session's keys, worked out from the four X25519 keys. Both sides get the same two keys. */
    static async open(side: "pc" | "phone", keys: SessionKeys): Promise<SecureSession> {

        const longLived = await agree(keys.ownKey, keys.otherKey);
        const fresh = await agree(keys.ownEphemeral, keys.otherEphemeral);

        const material = await subtle().importKey("raw", joined(longLived, fresh), "HKDF", false, ["deriveBits"]);

        const bits = new Uint8Array(await subtle().deriveBits({
            name: "HKDF",
            hash: "SHA-256",
            salt: joined(keys.phoneEphemeral, keys.pcEphemeral),
            info: encoder.encode(`${RELAY_PROTOCOL}|session|${keys.pcId}|${keys.phoneId}|${keys.sessionId}`)
        }, material, 512));

        const aes = (bytes: Uint8Array) => subtle().importKey("raw", joined(bytes), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);

        return new SecureSession(keys.sessionId, side, await aes(bits.subarray(0, 32)), await aes(bits.subarray(32, 64)));
    }

    /** Encrypts one message to the other side. Answers the counter and the encrypted bytes. */
    async seal(text: string): Promise<{ n: number; d: string }> {

        const direction: Direction = this.side === "phone" ? "toPc" : "toPhone";
        const counter = ++this.sent;

        const sealed = await subtle().encrypt(
            { name: "AES-GCM", iv: nonce(direction, counter), additionalData: header(this.sessionId, direction, counter) },
            direction === "toPc" ? this.toPc : this.toPhone,
            encoder.encode(text));

        return { n: Number(counter), d: toBase64Url(new Uint8Array(sealed)) };
    }

    /**
     * Decrypts one message from the other side. Throws when it was changed,
     * sealed with another key, or its counter is not the next one: the
     * session must then be dropped.
     */
    async open(n: number, data: string): Promise<string> {

        const direction: Direction = this.side === "phone" ? "toPhone" : "toPc";

        if (!Number.isSafeInteger(n) || BigInt(n) !== this.received + 1n)
            throw new Error("A message came out of order, twice, or a message is missing.");

        const opened = await subtle().decrypt(
            { name: "AES-GCM", iv: nonce(direction, BigInt(n)), additionalData: header(this.sessionId, direction, BigInt(n)) },
            direction === "toPc" ? this.toPc : this.toPhone,
            fromBase64Url(data));

        this.received = BigInt(n);

        return decoder.decode(opened);
    }
}

/** 12 bytes: the direction, three zero bytes, then the counter. Never used twice with one key. */
function nonce(direction: Direction, counter: bigint): Uint8Array<ArrayBuffer> {

    const bytes = new Uint8Array(12);

    bytes[0] = direction === "toPc" ? 0 : 1;
    new DataView(bytes.buffer).setBigUint64(4, counter);

    return bytes;
}

/** Signed with each message but not sent: ties it to its session, direction and place in line. */
function header(sessionId: string, direction: Direction, counter: bigint): Uint8Array<ArrayBuffer> {

    return encoder.encode(`${RELAY_PROTOCOL}|${sessionId}|${direction}|${counter}`);
}
