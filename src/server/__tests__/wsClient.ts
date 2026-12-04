import * as crypto from "crypto";
import * as net from "net";

import { encodeFrame, type Frame, FrameReader, OP_CLOSE, OP_TEXT } from "../webSocket";

/*
 * A bare WebSocket client for tests, over a raw TCP socket: it sends the
 * handshake with any headers a test wants (cookie, Origin, Sec-Fetch-Site),
 * which a real browser would set by itself.
 */

export interface TestSocket {

    /** The handshake's answer: its status line's code and headers. */
    status: number;

    headers: Record<string, string>;

    /** The answer's body, for a refusal. */
    body: string;

    /** Every frame the server sent, in order. */
    frames: Frame[];

    /** The text messages, parsed as JSON. */
    messages(): { type: string; [key: string]: unknown }[];

    /** Waits for the first frame that `match` takes, from the start. */
    next(match: (frame: Frame) => boolean): Promise<Frame>;

    /** Waits for the first text message of this type. */
    nextMessage(type: string): Promise<Record<string, unknown>>;

    /** Sends one frame, masked as a browser's are. */
    send(opcode: number, payload?: Buffer | string): void;

    /** The TCP connection closed. */
    ended: Promise<void>;

    raw: net.Socket;

    destroy(): void;
}

export function openTestSocket(port: number, path: string, headers: Record<string, string>, options: { version?: string } = {}): Promise<TestSocket> {

    return new Promise((resolve, reject) => {

        const raw = net.connect(port, "127.0.0.1");
        const reader = new FrameReader({ masked: false, max: 64 * 1024 * 1024 });
        const frames: Frame[] = [];
        const waiting: { match(frame: Frame): boolean; done(frame: Frame): void }[] = [];

        let head = Buffer.alloc(0);
        let socket: TestSocket | undefined;

        const ended = new Promise<void>(done => raw.on("close", () => done()));

        const take = (bytes: Buffer): void => {

            for (const frame of reader.push(bytes)) {

                frames.push(frame);

                for (const one of [...waiting])
                    if (one.match(frame)) {

                        waiting.splice(waiting.indexOf(one), 1);
                        one.done(frame);
                    }
            }
        };

        raw.on("error", () => undefined);

        raw.on("data", (bytes: Buffer) => {

            if (socket && socket.status !== 101)
                return void (socket.body += bytes.toString("utf8"));

            if (socket)
                return take(bytes);

            head = Buffer.concat([head, bytes]);

            const cut = head.indexOf("\r\n\r\n");

            if (cut < 0)
                return;

            const lines = head.subarray(0, cut).toString("utf8").split("\r\n");
            const status = Number(lines[0].split(" ")[1]);
            const answer: Record<string, string> = {};

            for (const line of lines.slice(1)) {

                const colon = line.indexOf(":");

                answer[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
            }

            const rest = head.subarray(cut + 4);

            const next = (match: (frame: Frame) => boolean): Promise<Frame> => new Promise(done => {

                const found = frames.find(match);

                if (found)
                    return done(found);

                waiting.push({ match, done });
            });

            socket = {
                status,
                headers: answer,
                body: status === 101 ? "" : rest.toString("utf8"),
                frames,
                messages: () => frames.filter(frame => frame.opcode === OP_TEXT).map(frame => JSON.parse(frame.payload.toString("utf8"))),
                next,
                nextMessage: type => next(frame => frame.opcode === OP_TEXT && JSON.parse(frame.payload.toString("utf8")).type === type)
                    .then(frame => JSON.parse(frame.payload.toString("utf8"))),
                send: (opcode, payload) => raw.write(encodeFrame(opcode, payload, crypto.randomBytes(4))),
                ended,
                raw,
                destroy: () => raw.destroy()
            };

            if (status === 101 && rest.length)
                take(rest);

            // A refusal's body may come in a later piece.
            if (status !== 101)
                return void ended.then(() => resolve(socket!));

            resolve(socket);
        });

        raw.on("close", () => {

            if (!socket)
                reject(new Error("closed before the handshake was answered"));
        });

        raw.write(
            `GET ${path} HTTP/1.1\r\n` +
            Object.entries({
                host: `127.0.0.1:${port}`,
                upgrade: "websocket",
                connection: "Upgrade",
                "sec-websocket-key": crypto.randomBytes(16).toString("base64"),
                "sec-websocket-version": options.version ?? "13",
                ...headers
            }).map(([name, value]) => `${name}: ${value}\r\n`).join("") +
            "\r\n"
        );
    });
}

/** A close frame's code. */
export function closeCode(frame: Frame): number | undefined {

    return frame.opcode === OP_CLOSE && frame.payload.length >= 2 ? frame.payload.readUInt16BE(0) : undefined;
}
