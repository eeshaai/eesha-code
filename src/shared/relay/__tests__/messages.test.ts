import { describe, expect, it } from "vitest";

import { randomBytes, randomId, toBase64Url } from "../crypto";
import { pairingLink, readEnvelope, readPairingLink } from "../messages";

describe("relay messages", () => {

    it("reads the three kinds of envelope", () => {

        const s = randomId();

        expect(readEnvelope(JSON.stringify({ v: 1, s, h: "abc" }))).toEqual({ v: 1, s, h: "abc" });
        expect(readEnvelope(JSON.stringify({ v: 1, s, n: 3, d: "xyz" }))).toEqual({ v: 1, s, n: 3, d: "xyz" });
        expect(readEnvelope(JSON.stringify({ v: 1, s, x: "unknown-phone" }))).toEqual({ v: 1, s, x: "unknown-phone" });
    });

    it("ignores anything else", () => {

        expect(readEnvelope("not json")).toBeUndefined();
        expect(readEnvelope("null")).toBeUndefined();
        expect(readEnvelope(JSON.stringify({ v: 2, s: randomId(), h: "a" }))).toBeUndefined();
        expect(readEnvelope(JSON.stringify({ v: 1, s: "short", h: "a" }))).toBeUndefined();
        expect(readEnvelope(JSON.stringify({ v: 1, s: randomId(), x: "other" }))).toBeUndefined();
    });

    it("puts the pairing offer after #pair= and reads it back", () => {

        const offer = { pcId: "pc-1", pcKey: toBase64Url(randomBytes(32)), secret: toBase64Url(randomBytes(32)), name: "SJ-DESKTOP", until: 1_800_000_000_000 };
        const link = pairingLink("https://relay.example.com/", offer);

        expect(link.startsWith("https://relay.example.com/#pair=")).toBe(true);
        expect(readPairingLink(link)).toEqual(offer);
        expect(readPairingLink(link.split("#pair=")[1])).toEqual(offer);
    });

    it("refuses a pairing link with a bad key or a short secret", () => {

        const good = { pcId: "pc-1", pcKey: toBase64Url(randomBytes(32)), secret: toBase64Url(randomBytes(32)), name: "pc", until: 1 };

        expect(readPairingLink(pairingLink("https://r", { ...good, pcKey: toBase64Url(randomBytes(31)) }))).toBeUndefined();
        expect(readPairingLink(pairingLink("https://r", { ...good, secret: toBase64Url(randomBytes(8)) }))).toBeUndefined();
        expect(readPairingLink("https://r/#pair=garbage")).toBeUndefined();
    });
});
