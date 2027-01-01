import { describe, expect, it } from "vitest";

import { HubClient, type SocketLike } from "../hubClient";

const RS = "\u001e";

/** A WebSocket the test plays the server on. */
class FakeSocket implements SocketLike {

    readyState = 0;

    onopen: ((event: unknown) => void) | null = null;

    onmessage: ((event: { data: unknown }) => void) | null = null;

    onclose: ((event: { code?: number; reason?: string }) => void) | null = null;

    onerror: ((event: unknown) => void) | null = null;

    readonly sent: string[] = [];

    constructor(readonly url: string) {}

    send(data: string): void {

        this.sent.push(data);
    }

    close(code?: number, reason?: string): void {

        this.readyState = 3;
        this.onclose?.({ code, reason });
    }

    /** The server's side. */
    opened(): void {

        this.readyState = 1;
        this.onopen?.({});
    }

    says(...messages: object[]): void {

        this.onmessage?.({ data: messages.map(one => JSON.stringify(one) + RS).join("") });
    }

    /** What the client sent, as JSON. */
    get messages(): Record<string, unknown>[] {

        return this.sent.flatMap(one => one.split(RS).filter(Boolean)).map(one => JSON.parse(one));
    }
}

async function connected() {

    let socket: FakeSocket | undefined;

    const client = new HubClient("https://relay.example.com/hub", "pc.token", url => (socket = new FakeSocket(url)));
    const started = client.start();

    socket!.opened();
    socket!.says({});

    await started;

    return { client, socket: socket! };
}

describe("the small SignalR client", () => {

    it("opens wss with the token in the address, and sends the handshake", async () => {

        const { socket, client } = await connected();

        expect(socket.url).toBe("wss://relay.example.com/hub?access_token=pc.token");
        expect(socket.messages[0]).toEqual({ protocol: "json", version: 1 });
        expect(client.connected).toBe(true);

        client.stop();
    });

    it("uses ws for a relay on plain http (this machine only)", () => {

        let url = "";

        void new HubClient("http://localhost:5232/hub", "t", made => {

            url = made;

            return new FakeSocket(made);

        }).start().catch(() => undefined);

        expect(url).toBe("ws://localhost:5232/hub?access_token=t");
    });

    it("fails start when the server refuses the handshake", async () => {

        let socket: FakeSocket | undefined;
        const client = new HubClient("https://r/hub", "t", url => (socket = new FakeSocket(url)));
        const started = client.start();

        socket!.opened();
        socket!.says({ error: "Requested protocol is not available." });

        await expect(started).rejects.toThrow(/refused/);
    });

    it("fails start when the connection closes first (a bad token is a 401)", async () => {

        let socket: FakeSocket | undefined;
        const client = new HubClient("https://r/hub", "t", url => (socket = new FakeSocket(url)));
        const started = client.start();

        socket!.close(1006);

        await expect(started).rejects.toThrow(/closed/);
    });

    it("calls a handler the server invokes, whatever the case of its name", async () => {

        const { client, socket } = await connected();
        const got: unknown[][] = [];

        client.on("FromPhone", (...args) => got.push(args));
        socket.says({ type: 1, target: "fromphone", arguments: ["phone-1", "payload"] });

        expect(got).toEqual([["phone-1", "payload"]]);

        client.stop();
    });

    it("waits for the answer to its own call", async () => {

        const { client, socket } = await connected();
        const answer = client.invoke("ToPhone", "p", "x");
        const call = socket.messages.at(-1)!;

        expect(call).toMatchObject({ type: 1, target: "ToPhone", arguments: ["p", "x"] });

        socket.says({ type: 3, invocationId: call.invocationId, result: null });

        await expect(answer).resolves.toBeNull();

        const failing = client.invoke("ApprovePairing", "c", "p");

        socket.says({ type: 3, invocationId: socket.messages.at(-1)!.invocationId, error: "Only a PC may do this." });

        await expect(failing).rejects.toThrow("Only a PC may do this.");

        client.stop();
    });

    it("reads a message split across two pieces", async () => {

        const { client, socket } = await connected();
        const got: unknown[] = [];

        client.on("FromPhone", (...args) => got.push(...args));

        const whole = JSON.stringify({ type: 1, target: "FromPhone", arguments: ["a"] }) + RS;

        socket.onmessage!({ data: whole.slice(0, 10) });
        socket.onmessage!({ data: whole.slice(10) });

        expect(got).toEqual(["a"]);

        client.stop();
    });

    it("tells its owner once when the server closes, and fails calls waiting", async () => {

        const { client, socket } = await connected();
        const closes: string[] = [];

        client.onclose = why => closes.push(why);

        const waiting = client.invoke("ToPhone", "p", "x");

        socket.says({ type: 7, error: "Server is shutting down." });

        await expect(waiting).rejects.toThrow(/shutting down/);
        expect(closes).toHaveLength(1);
        expect(client.connected).toBe(false);
        await expect(client.invoke("ToPhone", "p", "x")).rejects.toThrow(/Not connected/);
    });
});
