import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { describe, expect, it } from "vitest";

import { qrModules, qrText } from "../qrText";
import { readRelayFile, relayUrlOf, writeRelayFile, type RelayFile } from "../relayFile";

const sample: RelayFile = {
    url: "https://relay.example.com",
    on: true,
    pcId: "aaaaaaaaaaaaaaaaaaaaaa",
    pcToken: "pc.aaaaaaaaaaaaaaaaaaaaaa.sig",
    privateKey: "priv",
    publicKey: "pub",
    name: "SJ-DESKTOP",
    phones: [{ id: "bbbbbbbbbbbbbbbbbbbbbb", name: "Pixel", key: "k", pairedAt: 5 }]
};

describe("relay.json", () => {

    it("writes and reads back the same", () => {

        const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "relay-")), "relay.json");

        writeRelayFile(sample, file);

        expect(readRelayFile(file)).toEqual(sample);

        if (process.platform !== "win32")
            expect(fs.statSync(file).mode & 0o077).toBe(0);
    });

    it("is nothing when missing or not a relay file", () => {

        const folder = fs.mkdtempSync(path.join(os.tmpdir(), "relay-"));

        expect(readRelayFile(path.join(folder, "none.json"))).toBeUndefined();

        fs.writeFileSync(path.join(folder, "bad.json"), JSON.stringify({ url: 3 }));

        expect(readRelayFile(path.join(folder, "bad.json"))).toBeUndefined();
    });

    it("drops a phone entry that is not whole", () => {

        const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "relay-")), "relay.json");

        fs.writeFileSync(file, JSON.stringify({ ...sample, phones: [...sample.phones, { id: "x" }] }));

        expect(readRelayFile(file)!.phones).toEqual(sample.phones);
    });
});

describe("the relay's address", () => {

    it.each([
        ["https://relay.example.com", "https://relay.example.com"],
        ["https://relay.example.com/", "https://relay.example.com"],
        ["  https://relay.example.com/eesha/ ", "https://relay.example.com/eesha"],
        ["http://localhost:5232", "http://localhost:5232"],
        ["http://127.0.0.1:5232/", "http://127.0.0.1:5232"]
    ])("takes %s", (given, saved) => expect(relayUrlOf(given)).toBe(saved));

    it.each([
        "http://relay.example.com",
        "ftp://relay.example.com",
        "https://relay.example.com/?x=1",
        "https://user:pass@relay.example.com",
        "relay.example.com"
    ])("refuses %s", given => expect(relayUrlOf(given)).toHaveProperty("problem"));
});

describe("the terminal QR code", () => {

    it("is square, with a light margin, and two code rows per line", () => {

        const modules = qrModules("https://relay.example.com/#pair=abc");

        expect(modules.length).toBe(modules[0].length);
        expect(modules[0].every(dark => !dark)).toBe(true);
        // The finder pattern's top-left corner, after the 2-module margin.
        expect(modules[2][2]).toBe(true);

        expect(qrText("https://relay.example.com/#pair=abc").split("\n")).toHaveLength(Math.ceil(modules.length / 2));
    });
});
