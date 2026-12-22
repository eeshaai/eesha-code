import { describe, expect, it } from "vitest";

import {
    checkPairingProof, exportPrivateKey, fromBase64Url, importKeyPair, makeKeyPair, pairingProof,
    phoneIdOf, randomBytes, randomId, SecureSession, toBase64Url
} from "../crypto";

/** A PC and a phone, paired, each with a fresh key for one session - both sides of the handshake. */
async function pairOfSessions(sessionId = randomId()) {

    const pc = await makeKeyPair(true);
    const phone = await makeKeyPair(false);
    const pcFresh = await makeKeyPair(false);
    const phoneFresh = await makeKeyPair(false);
    const phoneId = await phoneIdOf(phone.publicKey);

    const common = { phoneEphemeral: phoneFresh.publicKey, pcEphemeral: pcFresh.publicKey, pcId: "pc-1", phoneId, sessionId };

    const onPc = await SecureSession.open("pc", { ...common, ownKey: pc.privateKey, otherKey: phone.publicKey, ownEphemeral: pcFresh.privateKey, otherEphemeral: phoneFresh.publicKey });
    const onPhone = await SecureSession.open("phone", { ...common, ownKey: phone.privateKey, otherKey: pc.publicKey, ownEphemeral: phoneFresh.privateKey, otherEphemeral: pcFresh.publicKey });

    return { pc, phone, onPc, onPhone };
}

describe("relay encryption", () => {

    it("base64url round-trips any bytes", () => {

        const bytes = randomBytes(257);

        expect(fromBase64Url(toBase64Url(bytes))).toEqual(bytes);
        expect(toBase64Url(bytes)).toMatch(/^[A-Za-z0-9_-]+$/);
        expect(() => fromBase64Url("not base64!")).toThrow();
    });

    it("lets each side read what the other sealed, both ways", async () => {

        const { onPc, onPhone } = await pairOfSessions();

        const up = await onPhone.seal("hello from the phone");
        expect(await onPc.open(up.n, up.d)).toBe("hello from the phone");

        const down = await onPc.seal("hello from the PC");
        expect(await onPhone.open(down.n, down.d)).toBe("hello from the PC");
    });

    it("hides the text: the sealed bytes do not hold it", async () => {

        const { onPhone } = await pairOfSessions();
        const sealed = await onPhone.seal("my secret prompt");

        expect(new TextDecoder().decode(fromBase64Url(sealed.d))).not.toContain("secret");
    });

    it("refuses a message sent twice, so the relay cannot replay a prompt", async () => {

        const { onPc, onPhone } = await pairOfSessions();
        const one = await onPhone.seal("run the tests");

        await onPc.open(one.n, one.d);

        await expect(onPc.open(one.n, one.d)).rejects.toThrow(/order|twice/);
    });

    it("refuses a message out of order", async () => {

        const { onPc, onPhone } = await pairOfSessions();

        await onPhone.seal("first");
        const second = await onPhone.seal("second");

        await expect(onPc.open(second.n, second.d)).rejects.toThrow();
    });

    it("refuses a changed message", async () => {

        const { onPc, onPhone } = await pairOfSessions();
        const sealed = await onPhone.seal("delete nothing");
        const bytes = fromBase64Url(sealed.d);

        bytes[0] ^= 1;

        await expect(onPc.open(sealed.n, toBase64Url(bytes))).rejects.toThrow();
    });

    it("refuses a message sealed in the other direction", async () => {

        const { onPhone } = await pairOfSessions();
        const sealed = await onPhone.seal("to the PC");

        // The phone itself cannot open its own message: it was sealed with the phone-to-PC key.
        await expect(onPhone.open(sealed.n, sealed.d)).rejects.toThrow();
    });

    it("gives a stranger without the phone's key a different session key", async () => {

        const pc = await makeKeyPair(true);
        const phone = await makeKeyPair(false);
        const stranger = await makeKeyPair(false);
        const pcFresh = await makeKeyPair(false);
        const strangerFresh = await makeKeyPair(false);
        const common = { phoneEphemeral: strangerFresh.publicKey, pcEphemeral: pcFresh.publicKey, pcId: "pc-1", phoneId: await phoneIdOf(phone.publicKey), sessionId: randomId() };

        // The PC thinks it talks to the paired phone; the stranger only has its own key.
        const onPc = await SecureSession.open("pc", { ...common, ownKey: pc.privateKey, otherKey: phone.publicKey, ownEphemeral: pcFresh.privateKey, otherEphemeral: strangerFresh.publicKey });
        const onStranger = await SecureSession.open("phone", { ...common, ownKey: stranger.privateKey, otherKey: pc.publicKey, ownEphemeral: strangerFresh.privateKey, otherEphemeral: pcFresh.publicKey });

        const sealed = await onStranger.seal("let me in");

        await expect(onPc.open(sealed.n, sealed.d)).rejects.toThrow();
    });

    it("keeps the PC's key pair through its key file", async () => {

        const pc = await makeKeyPair(true);
        const back = await importKeyPair(await exportPrivateKey(pc.privateKey), toBase64Url(pc.publicKey));
        const phone = await makeKeyPair(false);
        const pcFresh = await makeKeyPair(false);
        const phoneFresh = await makeKeyPair(false);
        const common = { phoneEphemeral: phoneFresh.publicKey, pcEphemeral: pcFresh.publicKey, pcId: "pc-1", phoneId: "p", sessionId: randomId() };

        const onPc = await SecureSession.open("pc", { ...common, ownKey: back.privateKey, otherKey: phone.publicKey, ownEphemeral: pcFresh.privateKey, otherEphemeral: phoneFresh.publicKey });
        const onPhone = await SecureSession.open("phone", { ...common, ownKey: phone.privateKey, otherKey: pc.publicKey, ownEphemeral: phoneFresh.privateKey, otherEphemeral: pcFresh.publicKey });

        const sealed = await onPhone.seal("same keys");

        expect(await onPc.open(sealed.n, sealed.d)).toBe("same keys");
    });

    it("checks the pairing proof against the QR code's secret", async () => {

        const secret = randomBytes(32);
        const phone = await makeKeyPair(false);
        const proof = await pairingProof(secret, "pc-1", phone.publicKey);

        expect(await checkPairingProof(secret, "pc-1", phone.publicKey, proof)).toBe(true);
        expect(await checkPairingProof(randomBytes(32), "pc-1", phone.publicKey, proof)).toBe(false);
        expect(await checkPairingProof(secret, "pc-2", phone.publicKey, proof)).toBe(false);
        expect(await checkPairingProof(secret, "pc-1", (await makeKeyPair(false)).publicKey, proof)).toBe(false);
        expect(await checkPairingProof(secret, "pc-1", phone.publicKey, "%%%")).toBe(false);
    });

    it("makes a phone id from the public key, the same each time", async () => {

        const phone = await makeKeyPair(false);

        expect(await phoneIdOf(phone.publicKey)).toBe(await phoneIdOf(phone.publicKey));
        expect(await phoneIdOf(phone.publicKey)).toMatch(/^[A-Za-z0-9_-]{22}$/);
    });
});
