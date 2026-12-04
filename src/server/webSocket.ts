import * as crypto from "crypto";
import type { IncomingMessage } from "http";
import type { Duplex } from "stream";

/*
 * A small WebSocket server side, enough for the page's live updates.
 *
 * Why a WebSocket and not the event stream (/events): Chrome keeps at most
 * 6 open connections to one server across all its windows and tabs, and an
 * event stream is one of them. WebSockets are not counted in those 6, so
 * any number of Eesha windows can be open.
 *
 * What it does: accepts the connection, sends text messages, answers ping
 * and close, and sees the browser go. The page never sends messages on it -
 * its requests stay normal POST requests - so a text message from the page
 * is read and thrown away.
 *
 * The rules are in RFC 6455.
 */

/** Added to the browser's key to make the answer key - fixed by RFC 6455. */
const ACCEPT_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

/** The largest message the page may send. It sends none of its own; this is a cap on what a bad client sends. */
const MAX_IN = 64 * 1024;

export const OP_CONTINUE = 0x0;
export const OP_TEXT = 0x1;
export const OP_BINARY = 0x2;
export const OP_CLOSE = 0x8;
export const OP_PING = 0x9;
export const OP_PONG = 0xa;

/** One frame. */
export interface Frame {

    fin: boolean;

    opcode: number;

    payload: Buffer;
}

/** The answer key for the browser's Sec-WebSocket-Key. */
export function acceptKey(key: string): string {

    return crypto.createHash("sha1").update(key + ACCEPT_GUID).digest("base64");
}

/**
 * One frame as bytes. The server's own frames are not masked. `mask` is for
 * tests, which play the browser: a browser's frames must be masked.
 */
export function encodeFrame(opcode: number, payload: Buffer | string = Buffer.alloc(0), mask?: Buffer): Buffer {

    const data = typeof payload === "string" ? Buffer.from(payload, "utf8") : payload;
    const length = data.length;

    let header: Buffer;

    if (length < 126) {

        header = Buffer.alloc(2);
        header[1] = length;

    } else if (length < 0x10000) {

        header = Buffer.alloc(4);
        header[1] = 126;
        header.writeUInt16BE(length, 2);

    } else {

        header = Buffer.alloc(10);
        header[1] = 127;
        header.writeBigUInt64BE(BigInt(length), 2);
    }

    header[0] = 0x80 | opcode;

    if (!mask)
        return Buffer.concat([header, data]);

    header[1] |= 0x80;

    const masked = Buffer.alloc(length);

    for (let i = 0; i < length; i++)
        masked[i] = data[i] ^ mask[i % 4];

    return Buffer.concat([header, mask, masked]);
}

/**
 * Reads frames out of the bytes as they come. `push` gives back every frame
 * that is complete; a part frame waits for the rest of its bytes.
 * `problem` is set, and nothing more is read, when the bytes break the
 * rules: the connection should close with that code.
 */
export class FrameReader {

    private buffered: Buffer = Buffer.alloc(0);

    problem?: { code: number; reason: string };

    constructor(private readonly options: { masked: boolean; max: number } = { masked: true, max: MAX_IN }) {}

    push(bytes: Buffer): Frame[] {

        if (this.problem)
            return [];

        this.buffered = this.buffered.length ? Buffer.concat([this.buffered, bytes]) : bytes;

        const frames: Frame[] = [];

        for (;;) {

            const frame = this.next();

            if (!frame)
                return frames;

            frames.push(frame);
        }
    }

    private next(): Frame | undefined {

        const bytes = this.buffered;

        if (bytes.length < 2)
            return undefined;

        const fin = (bytes[0] & 0x80) !== 0;
        const opcode = bytes[0] & 0x0f;
        const masked = (bytes[1] & 0x80) !== 0;

        let length = bytes[1] & 0x7f;
        let at = 2;

        if (length === 126) {

            if (bytes.length < 4)
                return undefined;

            length = bytes.readUInt16BE(2);
            at = 4;

        } else if (length === 127) {

            if (bytes.length < 10)
                return undefined;

            const big = bytes.readBigUInt64BE(2);

            length = big > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(big);
            at = 10;
        }

        if (masked !== this.options.masked)
            return this.fail(1002, masked ? "A server frame must not be masked." : "A browser frame must be masked.");

        // Ping, pong and close are short, by the rules.
        if (opcode >= OP_CLOSE && (length > 125 || !fin))
            return this.fail(1002, "A control frame is too long or split.");

        if (length > this.options.max)
            return this.fail(1009, "The message is too big.");

        const maskAt = at;

        if (masked)
            at += 4;

        if (bytes.length < at + length)
            return undefined;

        const payload = Buffer.from(bytes.subarray(at, at + length));

        if (masked)
            for (let i = 0; i < length; i++)
                payload[i] ^= bytes[maskAt + (i % 4)];

        this.buffered = bytes.subarray(at + length);

        return { fin, opcode, payload };
    }

    private fail(code: number, reason: string): undefined {

        this.problem = { code, reason };
        this.buffered = Buffer.alloc(0);

        return undefined;
    }
}

/** An open WebSocket to one page. */
export interface WebSocketLink {

    /** Sends one text message. Does nothing once closed. */
    send(text: string): void;

    /**
     * Checks the browser is still there: sends a ping, which the browser
     * answers by itself. If the ping before this one got no answer, the
     * connection is taken as dead and closed.
     */
    ping(): void;

    /** Closes the connection. `onClose` is called once, here or when the browser goes. */
    close(code?: number, reason?: string): void;

    readonly closed: boolean;
}

/** Whether the request asks to switch to a WebSocket. */
export function isUpgrade(request: IncomingMessage): boolean {

    return (request.headers.upgrade ?? "").toLowerCase() === "websocket";
}

/** Answers an upgrade request with a plain HTTP refusal, and drops the connection. */
export function refuseUpgrade(socket: Duplex, status: number, text: string): void {

    const reasons: Record<number, string> = { 400: "Bad Request", 401: "Unauthorized", 403: "Forbidden", 404: "Not Found", 426: "Upgrade Required" };
    const body = Buffer.from(text, "utf8");

    try {

        socket.end(
            `HTTP/1.1 ${status} ${reasons[status] ?? "Refused"}\r\n` +
            "Content-Type: text/plain; charset=utf-8\r\n" +
            `Content-Length: ${body.length}\r\n` +
            "Connection: close\r\n\r\n" +
            text
        );

    } catch {

        // Already gone.
    }
}

/**
 * Switches an upgrade request to a WebSocket. Undefined, with the request
 * refused, when it is not a proper WebSocket request. Who may connect is
 * checked before this, by the caller. `head`: bytes the browser sent past
 * the request, as Node's "upgrade" event hands them.
 */
export function acceptWebSocket(request: IncomingMessage, socket: Duplex, head: Buffer, onClose: () => void): WebSocketLink | undefined {

    const key = request.headers["sec-websocket-key"];

    if (!isUpgrade(request) || request.headers["sec-websocket-version"] !== "13" || typeof key !== "string" || Buffer.from(key, "base64").length !== 16) {

        refuseUpgrade(socket, 400, "Not a WebSocket request.");

        return undefined;
    }

    socket.write(
        "HTTP/1.1 101 Switching Protocols\r\n" +
        "Upgrade: websocket\r\n" +
        "Connection: Upgrade\r\n" +
        `Sec-WebSocket-Accept: ${acceptKey(key)}\r\n\r\n`
    );

    const reader = new FrameReader();

    let closed = false;
    let closeSent = false;
    let answered = true;

    const write = (bytes: Buffer): void => {

        try {

            socket.write(bytes);

        } catch {

            // Went between the check and the write.
        }
    };

    /**
     * Ends our side. The browser ends its side in answer; one that does not is cut off after a second, so a closing
     * server is not held up (the HTTP server does not count an upgraded connection as its own).
     */
    const shut = (): void => {

        socket.end();
        setTimeout(() => socket.destroy(), 1000).unref();
    };

    const finish = (): void => {

        if (closed)
            return;

        closed = true;
        onClose();
    };

    const sendClose = (code: number, reason = ""): void => {

        if (closeSent)
            return;

        closeSent = true;

        const payload = Buffer.alloc(2 + Buffer.byteLength(reason));

        payload.writeUInt16BE(code, 0);
        payload.write(reason, 2, "utf8");

        write(encodeFrame(OP_CLOSE, payload));
    };

    const link: WebSocketLink = {

        send(text) {

            if (!closed && !closeSent)
                write(encodeFrame(OP_TEXT, text));
        },

        ping() {

            if (closed)
                return;

            if (!answered)
                return void socket.destroy();

            answered = false;
            write(encodeFrame(OP_PING));
        },

        close(code = 1000, reason = "") {

            if (closed)
                return;

            sendClose(code, reason);
            shut();
            finish();
        },

        get closed() {

            return closed;
        }
    };

    const read = (bytes: Buffer): void => {

        for (const frame of reader.push(bytes)) {

            if (frame.opcode === OP_PING)
                write(encodeFrame(OP_PONG, frame.payload));

            else if (frame.opcode === OP_PONG)
                answered = true;

            else if (frame.opcode === OP_CLOSE) {

                // Sends the browser's close code back, as the rules ask.
                const code = frame.payload.length >= 2 ? frame.payload.readUInt16BE(0) : 1000;

                sendClose(code === 1005 || code === 1006 ? 1000 : code);
                shut();
                finish();

                return;
            }

            // Text, binary and their parts: the page sends none - thrown away.
        }

        if (reader.problem) {

            sendClose(reader.problem.code, reader.problem.reason);
            shut();
            finish();
        }
    };

    (socket as { setTimeout?(ms: number): void }).setTimeout?.(0);
    (socket as { setNoDelay?(noDelay: boolean): void }).setNoDelay?.(true);

    socket.on("data", read);
    socket.on("close", finish);
    // The browser ended its side: our side ends too. The HTTP server lets a side stay open by itself.
    socket.on("end", () => {

        shut();
        finish();
    });
    socket.on("error", () => {

        socket.destroy();
        finish();
    });

    if (head.length)
        read(head);

    return link;
}
