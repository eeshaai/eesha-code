import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { afterEach, describe, expect, it } from "vitest";

import { exportPrivateKey, fromBase64Url, makeKeyPair, pairingProof, phoneIdOf, toBase64Url, type KeyPair } from "../../src/shared/relay/crypto";
import { readPairingLink, type PcSays } from "../../src/shared/relay/messages";
import { PhoneEnd } from "../../src/shared/relay/phoneEnd";
import { HubClient } from "../../src/server/relay/hubClient";
import type { RelayHost } from "../../src/server/relay/phoneSessions";
import { readRelayFile, writeRelayFile, type RelayFile } from "../../src/server/relay/relayFile";
import { RelayLink } from "../../src/server/relay/relayLink";

const RELAY_URL = process.env.RELAY_URL;
const RELAY_KEY = process.env.RELAY_KEY ?? "dev-registration-key";

/** Waits until `check` is true, or fails after a while. */
async function until(check: () => boolean, what: string): Promise<void> {

    const end = Date.now() + 10_000;

    while (!check()) {

        if (Date.now() > end)
            throw new Error(`Waited too long for ${what}.`);

        await new Promise(resolve => setTimeout(resolve, 50));
    }
}

/** Registers a PC on the relay and writes its relay.json, as `eesha relay setup` does. */
async function setUpPc(): Promise<{ file: string; relay: RelayFile; keys: KeyPair }> {

    const answer = await fetch(`${RELAY_URL}/api/pcs`, { method: "POST", headers: { "X-Registration-Key": RELAY_KEY } });

    expect(answer.status).toBe(200);

    const { pcId, pcToken } = await answer.json() as { pcId: string; pcToken: string };
    const keys = await makeKeyPair(true);
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "relay-e2e-")), "relay.json");

    const relay: RelayFile = {
        url: RELAY_URL!,
        on: true,
        pcId,
        pcToken,
        privateKey: await exportPrivateKey(keys.privateKey),
        publicKey: toBase64Url(keys.publicKey),
        name: "E2E-PC",
        phones: []
    };

    writeRelayFile(relay, file);

    return { file, relay, keys };
}

/** A server that answers every call with what it was asked. */
const host: RelayHost = {
    name: () => "E2E-PC",
    version: "test",
    async call(pathAsked, body) {

        return { status: 200, body: { echo: { path: pathAsked, body } } };
    },
    openView(_view, _chat, send) {

        setTimeout(() => send({ type: "eesha.hello", view: "x" }), 10);

        return () => undefined;
    }
};

describe.skipIf(!RELAY_URL)("the relay, end to end", () => {

    const closing: (() => void)[] = [];

    afterEach(() => {

        for (const close of closing.splice(0))
            close();
    });

    it("pairs a phone with the QR code's link, then the phone chats with the PC, encrypted", async () => {

        const { file, relay } = await setUpPc();
        const link = new RelayLink(relay, host, { file });

        closing.push(() => link.stop());

        await link.start();
        await until(() => link.status().state === "online", "the PC to connect");

        // The PC opens a QR code; the phone reads it.
        const offer = readPairingLink(link.offerPairing().link)!;

        expect(offer.pcId).toBe(relay.pcId);

        // The phone, with no token yet, asks to pair.
        const phoneKeys = await makeKeyPair(false);
        const anonymous = new HubClient(`${RELAY_URL}/hub`, "");
        const paired: string[] = [];

        anonymous.on("Paired", (id, token) => paired.push(String(id), String(token)));
        await anonymous.start();
        closing.push(() => anonymous.stop());

        await anonymous.invoke("RequestPairing", offer.pcId, toBase64Url(phoneKeys.publicKey),
            await pairingProof(fromBase64Url(offer.secret), offer.pcId, phoneKeys.publicKey), "Test phone");

        await until(() => paired.length === 2, "the pairing to finish");

        const phoneId = await phoneIdOf(phoneKeys.publicKey);

        expect(paired[0]).toBe(phoneId);
        expect(readRelayFile(file)!.phones.map(phone => phone.name)).toEqual(["Test phone"]);

        // The phone connects with its token and opens a session.
        const phoneHub = new HubClient(`${RELAY_URL}/hub`, paired[1]);
        const received: PcSays[] = [];

        await phoneHub.start();
        closing.push(() => phoneHub.stop());

        const end = new PhoneEnd({
            ownKey: phoneKeys.privateKey,
            pcKey: fromBase64Url(offer.pcKey),
            pcId: offer.pcId,
            phoneId,
            deliver: async payload => void await phoneHub.invoke("ToPc", payload),
            receive: message => received.push(message),
            failed: why => { throw new Error(why); }
        });

        phoneHub.on("FromPc", payload => void end.fromPc(String(payload)));

        await end.begin();
        await until(() => received.length > 0, "the PC to say it is ready");

        expect(received[0]).toEqual({ op: "ready", name: "E2E-PC", version: "test" });

        await end.say({ op: "call", id: 1, path: "/api/chats", body: {} });
        await until(() => received.some(one => one.op === "answer"), "the answer");

        expect(received.find(one => one.op === "answer")).toEqual({ op: "answer", id: 1, status: 200, body: { echo: { path: "/api/chats", body: {} } } });

        await end.say({ op: "open", view: "v1" });
        await until(() => received.some(one => one.op === "event"), "the view's hello");
    });

    it("refuses a phone that read a wrong QR code", async () => {

        const { file, relay } = await setUpPc();
        const link = new RelayLink(relay, host, { file });

        closing.push(() => link.stop());

        await link.start();
        await until(() => link.status().state === "online", "the PC to connect");

        link.offerPairing();

        const phoneKeys = await makeKeyPair(false);
        const anonymous = new HubClient(`${RELAY_URL}/hub`, "");
        const refused: string[] = [];

        anonymous.on("PairingRefused", reason => refused.push(String(reason)));
        await anonymous.start();
        closing.push(() => anonymous.stop());

        // The right PC id, but a secret the phone made up.
        await anonymous.invoke("RequestPairing", relay.pcId, toBase64Url(phoneKeys.publicKey),
            await pairingProof(new Uint8Array(32), relay.pcId, phoneKeys.publicKey), "Guess");

        await until(() => refused.length > 0, "the refusal");

        expect(refused[0]).toMatch(/wrong/);
        expect(readRelayFile(file)!.phones).toEqual([]);
    });

    it("connects again by itself after the connection drops", async () => {

        const { file, relay } = await setUpPc();
        const link = new RelayLink(relay, host, { file });

        closing.push(() => link.stop());

        await link.start();
        await until(() => link.status().state === "online", "the PC to connect");

        // Cut the connection under the link, as a network drop would.
        (link as unknown as { hub: HubClient }).hub.stop();

        await until(() => link.status().state === "online" && (link as unknown as { tries: number }).tries === 0, "the link to come back");
    });
});
