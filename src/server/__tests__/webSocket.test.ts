// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import * as http from "http";
import type { AddressInfo } from "net";
import type { Duplex } from "stream";

import { afterEach, describe, expect, it, vi } from "vitest";

import { acceptKey, acceptWebSocket, encodeFrame, FrameReader, OP_CLOSE, OP_PING, OP_PONG, OP_TEXT, type WebSocketLink } from "../webSocket";
import { closeCode, openTestSocket } from "./wsClient";

describe("frames", () => {

    it("makes the answer key RFC 6455 gives as its example", () => {

        expect(acceptKey("dGhlIHNhbXBsZSBub25jZQ==")).toBe("s3pPLMBiTxaQ9kYGzzhZRbK+xOo=");
    });

    it("reads back what it writes, at each of the three length sizes, masked or not", () => {

        for (const size of [0, 5, 125, 126, 300, 65535, 65536, 70_000]) {

            const text = "x".repeat(size);

            const plain = new FrameReader({ masked: false, max: 1e6 }).push(encodeFrame(OP_TEXT, text));
            const masked = new FrameReader({ masked: true, max: 1e6 }).push(encodeFrame(OP_TEXT, text, Buffer.from([1, 2, 3, 4])));

            expect(plain).toEqual([{ fin: true, opcode: OP_TEXT, payload: Buffer.from(text) }]);
            expect(masked).toEqual([{ fin: true, opcode: OP_TEXT, payload: Buffer.from(text) }]);
        }
    });

    it("waits for a frame that comes in pieces, and reads two frames that come together", () => {

        const reader = new FrameReader({ masked: false, max: 1e6 });
        const one = encodeFrame(OP_TEXT, "a".repeat(300));
        const two = encodeFrame(OP_PING, "p");

        expect(reader.push(one.subarray(0, 1))).toEqual([]);
        expect(reader.push(one.subarray(1, 3))).toEqual([]);
        expect(reader.push(one.subarray(3, 100))).toEqual([]);

        const frames = reader.push(Buffer.concat([one.subarray(100), two]));

        expect(frames.map(frame => [frame.opcode, frame.payload.length])).toEqual([[OP_TEXT, 300], [OP_PING, 1]]);
    });

    it("stops on a browser frame that is not masked, one too big, and a long control frame", () => {

        const unmasked = new FrameReader();

        expect(unmasked.push(encodeFrame(OP_TEXT, "hi"))).toEqual([]);
        expect(unmasked.problem?.code).toBe(1002);

        const big = new FrameReader({ masked: true, max: 10 });

        big.push(encodeFrame(OP_TEXT, "x".repeat(11), Buffer.from([1, 2, 3, 4])));
        expect(big.problem?.code).toBe(1009);

        const control = new FrameReader();

        control.push(encodeFrame(OP_PING, "x".repeat(126), Buffer.from([1, 2, 3, 4])));
        expect(control.problem?.code).toBe(1002);
    });
});

describe("a WebSocket over a real connection", () => {

    let server: http.Server | undefined;

    afterEach(async () => {

        server?.closeAllConnections();
        await new Promise(resolve => server ? server.close(resolve) : resolve(undefined));
        server = undefined;
    });

    /** A server that takes every upgrade. What it made, and how often each link closed. */
    async function serve(): Promise<{ port: number; links: WebSocketLink[]; closes: number[]; sockets: Duplex[] }> {

        const made = { port: 0, links: [] as WebSocketLink[], closes: [] as number[], sockets: [] as Duplex[] };

        server = http.createServer();

        server.on("upgrade", (request: http.IncomingMessage, socket: Duplex, head: Buffer) => {

            const index = made.closes.push(0) - 1;
            const link = acceptWebSocket(request, socket, head, () => made.closes[index]++);

            made.sockets.push(socket);

            if (link)
                made.links.push(link);
        });

        await new Promise<void>(resolve => server!.listen(0, "127.0.0.1", resolve));

        made.port = (server.address() as AddressInfo).port;

        return made;
    }

    it("answers the handshake, and sends text messages", async () => {

        const made = await serve();
        const client = await openTestSocket(made.port, "/", {});

        expect(client.status).toBe(101);
        expect(client.headers.upgrade).toBe("websocket");

        made.links[0].send(JSON.stringify({ type: "one" }));
        made.links[0].send(JSON.stringify({ type: "two", text: "é".repeat(40_000) }));

        expect((await client.nextMessage("two")).text).toBe("é".repeat(40_000));
        expect(client.messages().map(message => message.type)).toEqual(["one", "two"]);

        client.destroy();
    });

    it("refuses a request that is not a WebSocket of version 13", async () => {

        const made = await serve();
        const client = await openTestSocket(made.port, "/", {}, { version: "8" });

        expect(client.status).toBe(400);
        expect(made.links).toEqual([]);
    });

    it("answers a ping with a pong of the same bytes, and throws away the page's text", async () => {

        const made = await serve();
        const client = await openTestSocket(made.port, "/", {});

        client.send(OP_TEXT, "ignored");
        client.send(OP_PING, "are you there");

        const pong = await client.next(frame => frame.opcode === OP_PONG);

        expect(pong.payload.toString()).toBe("are you there");
        expect(made.links[0].closed).toBe(false);

        client.destroy();
    });

    it("answers the browser's close with the same code, and tells its owner once", async () => {

        const made = await serve();
        const client = await openTestSocket(made.port, "/", {});
        const code = Buffer.alloc(2);

        code.writeUInt16BE(1001, 0);
        client.send(OP_CLOSE, code);

        expect(closeCode(await client.next(frame => frame.opcode === OP_CLOSE))).toBe(1001);

        await client.ended;
        await vi.waitFor(() => expect(made.closes).toEqual([1]));

        expect(made.links[0].closed).toBe(true);

        // Sending after the close does nothing.
        made.links[0].send("late");
    });

    it("tells its owner once when the browser just goes", async () => {

        const made = await serve();
        const client = await openTestSocket(made.port, "/", {});

        client.destroy();

        await vi.waitFor(() => expect(made.closes).toEqual([1]));
        await new Promise(resolve => setTimeout(resolve, 20));

        expect(made.closes).toEqual([1]);
    });

    it("closes from the server side with a close frame", async () => {

        const made = await serve();
        const client = await openTestSocket(made.port, "/", {});

        made.links[0].close();

        expect(closeCode(await client.next(frame => frame.opcode === OP_CLOSE))).toBe(1000);
        expect(made.closes).toEqual([1]);

        await client.ended;
    });

    it("closes a connection whose ping got no answer by the next ping", async () => {

        const made = await serve();
        const client = await openTestSocket(made.port, "/", {});

        made.links[0].ping();

        await client.next(frame => frame.opcode === OP_PING);

        // Answered: the next ping goes out, and the link stays.
        client.send(OP_PONG);
        await new Promise(resolve => setTimeout(resolve, 50));

        made.links[0].ping();

        await vi.waitFor(() => expect(client.frames.filter(frame => frame.opcode === OP_PING).length).toBe(2));

        expect(made.links[0].closed).toBe(false);

        // Not answered this time.
        made.links[0].ping();

        await client.ended;
        await vi.waitFor(() => expect(made.closes).toEqual([1]));
    });

    it("closes on a frame that breaks the rules, with its code", async () => {

        const made = await serve();
        const client = await openTestSocket(made.port, "/", {});

        // Not masked: a browser's frames must be.
        client.raw.write(encodeFrame(OP_TEXT, "bad"));

        expect(closeCode(await client.next(frame => frame.opcode === OP_CLOSE))).toBe(1002);

        await vi.waitFor(() => expect(made.closes).toEqual([1]));
    });
});
