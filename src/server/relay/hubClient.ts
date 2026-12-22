/*
 * A small SignalR client: enough to talk to the relay's hub.
 *
 * Why not Microsoft's @microsoft/signalr package: under Node it loads
 * `ws`, `eventsource`, `node-fetch` and `tough-cookie` at run time with a
 * require the bundler cannot see, so the built dist/ would fail on a
 * machine without them. Node 22 has WebSocket built in, and the hub's
 * JSON protocol over one WebSocket is short:
 *
 *   1. Open wss://relay/hub?access_token=... (no negotiate step: the
 *      server takes WebSockets directly).
 *   2. Send the handshake {"protocol":"json","version":1}, get {} back.
 *   3. Each message is JSON ending with the 0x1E character:
 *        1 a call (both ways)    3 the answer to a call
 *        6 a ping (both ways)    7 the server closes
 *
 * The rules are in the SignalR hub protocol spec (HubProtocol.md in
 * dotnet/aspnetcore). Reconnecting is the caller's job: see RelayLink.
 */

const RECORD_SEPARATOR = "\u001e";

/** The server waits 30 seconds for a message before it drops a client; a ping every 15 keeps it. */
export const HUB_PING_MS = 15_000;

/** No message from the server for this long: the connection is taken as dead. The server pings every 15 seconds. */
export const HUB_SILENCE_MS = 40_000;

/** How long `start` and `invoke` wait for an answer. */
export const HUB_ANSWER_MS = 20_000;

/** The part of WebSocket this client uses - Node's built-in one, or a fake in tests. */
export interface SocketLike {

    readyState: number;

    onopen: ((event: unknown) => void) | null;

    onmessage: ((event: { data: unknown }) => void) | null;

    onclose: ((event: { code?: number; reason?: string }) => void) | null;

    onerror: ((event: unknown) => void) | null;

    send(data: string): void;

    close(code?: number, reason?: string): void;
}

export type SocketMaker = (url: string) => SocketLike;

type Handler = (...args: unknown[]) => void;

interface Waiting {

    resolve(value: unknown): void;

    reject(error: Error): void;

    timer: NodeJS.Timeout;
}

export class HubClient {

    private socket?: SocketLike;

    private readonly handlers = new Map<string, Handler>();

    private readonly waiting = new Map<string, Waiting>();

    private nextId = 1;

    private buffered = "";

    private ping?: NodeJS.Timeout;

    private silence?: NodeJS.Timeout;

    private ended = false;

    /** Called once when the connection ends, for any reason, with the reason in words. */
    onclose?: (why: string) => void;

    /**
     * `url`: the hub's address, https or http; it is opened as wss or ws.
     * The token goes in the address, as a browser's does: a WebSocket
     * opened by Node's built-in client cannot carry headers.
     */
    constructor(
        private readonly url: string,
        private readonly token: string,
        private readonly makeSocket: SocketMaker = url => new WebSocket(url) as unknown as SocketLike) {}

    /** What the server may call on this client. */
    on(target: string, handler: Handler): void {

        this.handlers.set(target.toLowerCase(), handler);
    }

    /** Opens the connection and does the handshake. Throws when either fails. */
    start(): Promise<void> {

        const address = new URL(this.url);

        address.protocol = address.protocol === "http:" ? "ws:" : "wss:";
        // No token: a phone that has not paired yet. It may only ask to pair.
        if (this.token)
            address.searchParams.set("access_token", this.token);

        return new Promise((resolve, reject) => {

            let handshaken = false;

            const fail = (why: string) => {

                if (!handshaken) {

                    handshaken = true;
                    clearTimeout(timer);
                    reject(new Error(why));
                }

                this.end(why);
            };

            const timer = setTimeout(() => fail("The relay did not answer."), HUB_ANSWER_MS);

            let socket: SocketLike;

            try {

                socket = this.makeSocket(address.toString());

            } catch (error) {

                clearTimeout(timer);

                return reject(error as Error);
            }

            this.socket = socket;

            socket.onopen = () => socket.send(JSON.stringify({ protocol: "json", version: 1 }) + RECORD_SEPARATOR);

            socket.onerror = () => {

                // The close event follows with what happened.
            };

            socket.onclose = event => fail(event.reason ? `The relay closed the connection: ${event.reason}` : `The connection to the relay closed (${event.code ?? "no code"}).`);

            socket.onmessage = event => {

                if (typeof event.data !== "string")
                    return fail("The relay sent binary data.");

                for (const message of this.messages(event.data)) {

                    if (!handshaken) {

                        handshaken = true;
                        clearTimeout(timer);

                        if (message.error) {

                            reject(new Error(`The relay refused the connection: ${String(message.error)}`));
                            this.end(String(message.error));

                            return;
                        }

                        this.ping = setInterval(() => this.write({ type: 6 }), HUB_PING_MS);
                        this.ping.unref?.();
                        this.heard();

                        resolve();

                        continue;
                    }

                    this.heard();
                    this.handle(message);
                }
            };
        });
    }

    /** Calls a hub method and waits for its answer. Throws with the hub's own error text. */
    invoke(target: string, ...args: unknown[]): Promise<unknown> {

        if (this.ended || !this.socket)
            return Promise.reject(new Error("Not connected to the relay."));

        const invocationId = String(this.nextId++);

        return new Promise((resolve, reject) => {

            const timer = setTimeout(() => {

                this.waiting.delete(invocationId);
                reject(new Error(`The relay did not answer ${target}.`));

            }, HUB_ANSWER_MS);

            timer.unref?.();

            this.waiting.set(invocationId, { resolve, reject, timer });

            if (!this.write({ type: 1, invocationId, target, arguments: args })) {

                clearTimeout(timer);
                this.waiting.delete(invocationId);
                reject(new Error("Not connected to the relay."));
            }
        });
    }

    /** Closes the connection. `onclose` is called. */
    stop(): void {

        try {

            this.socket?.close(1000, "");

        } catch {

            // Already closing.
        }

        this.end("Stopped.");
    }

    get connected(): boolean {

        return !this.ended && this.socket?.readyState === 1;
    }

    private write(message: object): boolean {

        if (this.socket?.readyState !== 1)
            return false;

        try {

            this.socket.send(JSON.stringify(message) + RECORD_SEPARATOR);

            return true;

        } catch {

            return false;
        }
    }

    /** The whole messages in what came, keeping a part message for the next piece. */
    private messages(data: string): Record<string, unknown>[] {

        this.buffered += data;

        const parts = this.buffered.split(RECORD_SEPARATOR);

        this.buffered = parts.pop() ?? "";

        const messages: Record<string, unknown>[] = [];

        for (const part of parts) {

            try {

                const value = JSON.parse(part);

                if (value && typeof value === "object")
                    messages.push(value as Record<string, unknown>);

            } catch {

                // Not JSON: skipped.
            }
        }

        return messages;
    }

    private handle(message: Record<string, unknown>): void {

        switch (message.type) {

            case 1: {

                const handler = typeof message.target === "string" ? this.handlers.get(message.target.toLowerCase()) : undefined;

                if (handler)
                    try {

                        handler(...(Array.isArray(message.arguments) ? message.arguments : []));

                    } catch {

                        // A handler's own failure does not end the connection.
                    }

                return;
            }

            case 3: {

                const id = typeof message.invocationId === "string" ? message.invocationId : "";
                const waiting = this.waiting.get(id);

                if (!waiting)
                    return;

                this.waiting.delete(id);
                clearTimeout(waiting.timer);

                if (typeof message.error === "string")
                    waiting.reject(new Error(message.error));
                else
                    waiting.resolve(message.result);

                return;
            }

            case 7:
                this.end(typeof message.error === "string" ? `The relay closed the connection: ${message.error}` : "The relay closed the connection.");
                this.socket?.close();

                return;
        }
    }

    /** Something came: the connection is alive. */
    private heard(): void {

        clearTimeout(this.silence);

        this.silence = setTimeout(() => {

            this.end("The relay went quiet.");

            try {

                this.socket?.close();

            } catch {

                // Already closed.
            }

        }, HUB_SILENCE_MS);

        this.silence.unref?.();
    }

    private end(why: string): void {

        if (this.ended)
            return;

        this.ended = true;

        clearInterval(this.ping);
        clearTimeout(this.silence);

        for (const waiting of this.waiting.values()) {

            clearTimeout(waiting.timer);
            waiting.reject(new Error(why));
        }

        this.waiting.clear();

        this.onclose?.(why);
    }
}
