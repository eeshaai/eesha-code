import * as os from "os";

import { eeshaPath, readJson, writeAtomic } from "../paths";

/*
 * ~/.eesha/relay.json: how this PC reaches its relay, and which phones
 * it trusts. Readable by this user only, since it holds the PC's
 * private key and its relay token.
 *
 * There is no relay.json until `eesha relay setup` makes one, and the
 * relay stays off until then: Eesha Code works as before, on this PC only.
 */

/** One paired phone. */
export interface PairedPhone {

    /** The relay's id for it: from its public key - see phoneIdOf. */
    id: string;

    /** The name the phone gave when it paired: "Pixel 9". */
    name: string;

    /** Its long-lived public key, base64url. Only a phone that holds the matching private key gets in. */
    key: string;

    /** When it paired, epoch ms. */
    pairedAt: number;
}

export interface RelayFile {

    /** The relay's address: "https://relay.example.com". */
    url: string;

    /** On: `eesha start` connects to the relay. Off: it does not, and nothing else changes. */
    on: boolean;

    /** This PC's id and token on the relay, from registering. */
    pcId: string;

    pcToken: string;

    /** This PC's long-lived X25519 key pair: the private half as PKCS#8, the public half raw, both base64url. */
    privateKey: string;

    publicKey: string;

    /** The name phones see. The computer's name, unless changed here. */
    name: string;

    phones: PairedPhone[];
}

/** Where the file is. */
export function relayFilePath(): string {

    return eeshaPath("relay.json");
}

/** The file, or nothing when there is none or it is not a relay file. */
export function readRelayFile(file: string = relayFilePath()): RelayFile | undefined {

    const value = readJson(file);

    if (!value || typeof value !== "object")
        return undefined;

    const one = value as Record<string, unknown>;

    if (typeof one.url !== "string" || typeof one.pcId !== "string" || typeof one.pcToken !== "string"
        || typeof one.privateKey !== "string" || typeof one.publicKey !== "string")
        return undefined;

    const phones = Array.isArray(one.phones)
        ? one.phones.filter((phone): phone is PairedPhone => !!phone && typeof phone === "object"
            && typeof phone.id === "string" && typeof phone.name === "string" && typeof phone.key === "string" && typeof phone.pairedAt === "number")
        : [];

    return {
        url: one.url,
        on: one.on !== false,
        pcId: one.pcId,
        pcToken: one.pcToken,
        privateKey: one.privateKey,
        publicKey: one.publicKey,
        name: typeof one.name === "string" && one.name.trim() ? one.name.trim() : os.hostname(),
        phones
    };
}

/** Writes the file, for this user only. */
export function writeRelayFile(relay: RelayFile, file: string = relayFilePath()): void {

    writeAtomic(file, JSON.stringify(relay, null, 4) + "\n", true);
}

/** The relay's address as written to the file: https, or http only for this machine (for trying it out). */
export function relayUrlOf(text: string): string | { problem: string } {

    let url: URL;

    try {

        url = new URL(text.trim());

    } catch {

        return { problem: `Not an address: ${text}` };
    }

    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);

    if (url.protocol !== "https:" && !(url.protocol === "http:" && local))
        return { problem: "The relay's address must start with https:// - plain http only works for a relay on this machine." };

    if (url.search || url.hash || url.username || url.password)
        return { problem: "Give the relay's address alone, with nothing after it: https://relay.example.com" };

    return url.origin + url.pathname.replace(/\/+$/, "");
}
