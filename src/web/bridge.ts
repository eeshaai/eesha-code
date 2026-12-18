import { API, type ListAnswer, ToPage } from "../server/protocol";
import { askNoticeLeave } from "./notices";
import { chatAddress, chatInAddress, columnInAddress, goTo, pageInAddress } from "./pageRoute";

/*
 * The page's line to the server.
 *
 * The chat view sends to the server with `serverApi()` and listens to
 * window "message" events (src/view/hostApi.ts, ChatPane.tsx).
 * This file supplies both: `serverApi()` sends what the page posts to
 * the server, and what the server sends on the page's WebSocket is handed
 * to the chat view as window "message" events.
 *
 * A WebSocket, not an event stream: Chrome keeps at most 6 open
 * connections to one server across all its windows, and counts an event
 * stream in them - a 7th Eesha window would not load. It does not count a
 * WebSocket. The page sends nothing on it: its requests stay POST requests.
 *
 * Import this file first - before anything that imports the chat view.
 */

type PageListener = (message: ToPage) => void;

/** Where the server takes the page's WebSocket - see SOCKET_PATH in src/server/EeshaServer.ts. */
const SOCKET_PATH = "/socket";

/** The first wait before opening a closed WebSocket again; each try after waits twice as long, up to RETRY_MAX_MS. */
const RETRY_FIRST_MS = 500;

const RETRY_MAX_MS = 5000;

/** How long Stop waits for the server's answer before the page says there is none. */
export const STOP_ANSWER_MS = 5000;

/**
 * A column's frame whose messages come on this page's stream (see
 * API.join). Its functions belong to the frame; they are called from here.
 */
interface Column {

    chat?: string;

    receive(message: { type?: unknown; [key: string]: unknown }): void;

    /** This page's stream dropped. The column comes back when it is open again. */
    lost(): void;
}

/** What a page offers the column frames in it: its one stream to the server. */
interface PageStream {

    join(view: string, column: Column): void;

    leave(view: string): void;
}

/**
 * The chat switched by itself - the chat on screen was deleted, and a new
 * one took its place. The chat view has already redrawn itself.
 */
type ChatListener = (chatId: string | undefined) => void;

/** The address is a Settings one: it names no chat, so the chat shown stays. */
function onSettings(): boolean {

    return pageInAddress() !== undefined;
}

/**
 * This page's own id - new on every load. Not kept in sessionStorage: a
 * duplicated tab copies that, and two pages with one id would keep
 * taking the chat from each other.
 */
function tabId(): string {

    return (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9-]/g, "");
}

class Bridge {

    /** This page's id on the server. A new one after each move with no page load - see `show`. */
    view = tabId();

    /** The chat this tab shows - the one the address names. */
    private shown = chatInAddress();

    /**
     * With no session: the workspace this page shows, by its key - a
     * workspace page's own, or the one the start page's header shows (a
     * session started there goes in it). The page sets it each time it
     * draws. Sent with the Git and Files views' requests (`viewBody`), so
     * the server knows which folders they work in.
     */
    pageWorkspace?: string;

    private socket?: WebSocket;

    /** The WebSocket closed: it is opened again when this fires. */
    private retry?: ReturnType<typeof setTimeout>;

    /** Tries to open it again since it was last open - each waits longer, up to RETRY_MAX_MS. */
    private tries = 0;

    /** The server said hello on the stream that is open now. */
    private open = false;

    private hellos = 0;

    /** What the chat view sent before the stream was open. */
    private waiting: unknown[] = [];

    /** Chat messages go one at a time, so the server reads them in the order they were sent. */
    private sending: Promise<unknown> = Promise.resolve();

    /** The Stop on its way to the server. While there is one, another Stop is ignored. */
    private stopping?: object;

    private readonly listeners = new Set<PageListener>();

    private readonly chatListeners = new Set<ChatListener>();

    /** The column frames whose messages come on this page's stream, by their id. */
    private readonly columns = new Map<string, Column>();

    private state: unknown;

    get chatId(): string | undefined {

        return this.shown;
    }

    /** Called when this tab shows another chat. */
    onChat(listener: ChatListener): () => void {

        this.chatListeners.add(listener);

        return () => this.chatListeners.delete(listener);
    }

    /**
     * Shows another chat: moves to its address, with no page load (pageRoute.ts `goTo`). The chat left keeps running
     * on the server - a turn in it carries on.
     */
    switchTo(chatId: string | undefined): void {

        goTo(chatAddress(chatId));
    }

    /**
     * After a move with no page load: this page is a new one to the server, as after a reload - a new id, and a new
     * stream with the chat the address names (none: the start page or a workspace page). The old stream ends, so the
     * server lets go of the chat it showed. What waited to be sent to that chat is dropped. The page drawn for the new
     * address opens the new stream (`connect`).
     */
    show(chatId: string | undefined): void {

        this.socket?.close();
        this.socket = undefined;

        clearTimeout(this.retry);
        this.retry = undefined;
        this.tries = 0;

        this.view = tabId();
        this.shown = chatId;
        this.pageWorkspace = undefined;
        this.open = false;
        this.hellos = 0;
        this.waiting = [];
        this.stopping = undefined;
        this.state = undefined;
    }

    /** Opens the stream. Once: a stream already open stays. */
    connect(): void {

        if (this.socket || this.retry)
            return;

        // A column's frame opens no connection of its own: its page's WebSocket carries it (see API.join).
        const page = pageStream();

        if (page) {

            page.join(this.view, {
                chat: this.shown,
                receive: message => this.receive(message),
                lost: () => this.lost()
            });

            addEventListener("pagehide", () => page.leave(this.view));

            return;
        }

        this.openSocket();
    }

    /** The WebSocket's address: this page's id, and the chat it shows. */
    private socketQuery(): string {

        const query = new URLSearchParams({ view: this.view });

        if (this.shown)
            query.set("chat", this.shown);

        return `${SOCKET_PATH}?${query}`;
    }

    /**
     * Opens the WebSocket. When it closes it is opened again by itself - after a server restart, or a laptop that
     * woke from sleep - until the server refuses the page (not signed in). Until it is back, nothing is sent.
     */
    private openSocket(): void {

        this.retry = undefined;

        const scheme = location.protocol === "https:" ? "wss:" : "ws:";
        const socket = new WebSocket(`${scheme}//${location.host}${this.socketQuery()}`);

        let opened = false;

        this.socket = socket;

        socket.onopen = () => {

            opened = true;
            this.tries = 0;
        };

        socket.onmessage = event => {

            if (this.socket !== socket || typeof event.data !== "string")
                return;

            let message: { type?: unknown };

            try {

                message = JSON.parse(event.data);

            } catch {

                return;
            }

            this.receive(message);
        };

        socket.onclose = () => {

            // Closed by `show`: a new one is on its way.
            if (this.socket !== socket)
                return;

            this.socket = undefined;

            this.lost();

            for (const [view, column] of this.columns)
                this.toColumn(view, column, () => column.lost());

            // A WebSocket that would not open says nothing of why: a plain request to its address does.
            if (opened)
                this.retryLater();
            else
                void this.checkRefused();
        };
    }

    /**
     * The WebSocket would not open. Asks its address as a plain request: 401 or 403 - the server refuses this
     * page, so it stops trying, as the event stream did. No answer - the server is not there yet: tries again.
     */
    private async checkRefused(): Promise<void> {

        const view = this.view;

        let status = 0;

        try {

            status = (await fetch(this.socketQuery(), { credentials: "same-origin", cache: "no-store" })).status;

        } catch {

            // The server is not there.
        }

        // The page moved on meanwhile (`show`), and opened its own.
        if (view !== this.view || this.socket || this.retry)
            return;

        if (status === 401 || status === 403) {

            this.emit({ type: "eesha.note", text: "The server refused this page. Open the link `eesha status` prints." });
            this.open = false;

            return;
        }

        this.retryLater();
    }

    private retryLater(): void {

        const wait = Math.min(RETRY_FIRST_MS * 2 ** this.tries, RETRY_MAX_MS);

        this.tries++;
        this.retry = setTimeout(() => this.openSocket(), wait);
    }

    /** Back on the network, or the window seen again after sleep: a wait for the next try is cut short. */
    retryNow(): void {

        if (!this.retry)
            return;

        clearTimeout(this.retry);
        this.openSocket();
    }

    /** Offered to the column frames in this page - see PageStream. */
    readonly pageStream: PageStream = {

        join: (view, column) => {

            this.columns.set(view, column);

            if (this.open)
                this.joinColumn(view, column);
        },

        leave: view => {

            if (!this.columns.delete(view))
                return;

            void this.request(API.leave, { view }).catch(() => undefined);
        }
    };

    /** The stream dropped: nothing is sent until it is back. */
    private lost(): void {

        if (this.open)
            this.emit({ type: "eesha.note", text: "Lost the server - trying again. Is it still running? (eesha status)" });

        this.open = false;
    }

    /** Opens a column on this page's stream. Its hello comes on the stream. */
    private joinColumn(view: string, column: Column): void {

        void this.request(API.join, { stream: this.view, view, ...(column.chat ? { chat: column.chat } : {}) })
            .then(answer => {

                if (answer.problem)
                    this.toColumn(view, column, () => column.receive({ type: "eesha.note", text: answer.problem }));
            })
            .catch(() => undefined);
    }

    /** Calls into a column's frame. A frame that went is forgotten. */
    private toColumn(view: string, column: Column, call: () => void): void {

        try {

            call();

        } catch {

            this.pageStream.leave(view);
        }
    }

    /** A short notice on this page, as if the server had sent it. */
    note(text: string): void {

        this.emit({ type: "eesha.note", text });
    }

    /** For the page's own parts: notes, questions, the diff. */
    onPage(listener: PageListener): () => void {

        this.listeners.add(listener);

        return () => this.listeners.delete(listener);
    }

    /** A message from the chat view, for the chat on the server. */
    toChat(message: unknown): void {

        const stop = (message as { type?: unknown } | undefined)?.type === "cancel";

        if (stop && (this.stopping || this.waiting.some(one => (one as { type?: unknown } | undefined)?.type === "cancel"))) {

            console.info("Eesha Code: Stop ignored - an earlier Stop is still on its way to the server.");

            return;
        }

        if (!this.open) {

            this.waiting.push(message);

            if (stop)
                this.note("This page is not connected to the server. Stop is sent when it connects again.");

            return;
        }

        // Not in the line below: one request that never ends would hold
        // every Stop behind it.
        if (stop)
            return void this.sendStop(message);

        this.sending = this.sending
            .then(() => this.request(API.chat, { view: this.view, message }))
            .catch(() => undefined);
    }

    /** Sends Stop at once. When it does not arrive the page says so: the turn goes on, and nothing else would show why. */
    private async sendStop(message: unknown): Promise<void> {

        const mine = this.stopping = {};

        // This one no longer counts as on its way, so the next Stop is sent.
        const done = () => {

            if (this.stopping === mine)
                this.stopping = undefined;
        };

        const late = setTimeout(() => {

            done();
            this.note(`The server has not answered Stop after ${STOP_ANSWER_MS / 1000} seconds. Close other Eesha Code tabs or reload this page, then press Stop again.`);
        }, STOP_ANSWER_MS);

        try {

            const { problem } = await this.request(API.chat, { view: this.view, message });

            if (problem)
                this.note(`Stop did not reach the session. ${problem}`);

        } catch (error) {

            this.note(`Stop did not reach the server. ${(error as Error).message}`);

        } finally {

            clearTimeout(late);
            done();
        }
    }

    /** A Git or Files request's body: this page's id, and with no session the workspace it shows. */
    viewBody(body: Record<string, unknown> = {}): Record<string, unknown> {

        return { view: this.view, ...(this.pageWorkspace ? { pageWorkspace: this.pageWorkspace } : {}), ...body };
    }

    /** One request to the server. Its JSON answer; a `problem` answer is returned, not thrown. */
    async request<T = Record<string, unknown>>(route: string, body: Record<string, unknown>): Promise<T & { problem?: string }> {

        const response = await fetch(route, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            credentials: "same-origin"
        });

        const text = await response.text();

        try {

            return JSON.parse(text);

        } catch {

            return { problem: text.trim() || `The server answered ${response.status}.` } as T & { problem?: string };
        }
    }

    /** As the chat view's draw: a message from the server. */
    toView(message: unknown): void {

        window.dispatchEvent(new MessageEvent("message", { data: message }));
    }

    getState(): unknown {

        return this.state;
    }

    /**
     * The chat view saves the chat id it shows - kept in the address, so
     * a reload opens the same chat. It differs from the one shown when
     * the chat switched by itself (the chat on screen was deleted, and a
     * new one took its place).
     */
    setState(state: unknown): void {

        this.state = state;

        const chatId = (state as { chatId?: unknown } | undefined)?.chatId;

        if (typeof chatId !== "string" || chatId === this.shown)
            return;

        this.shown = chatId;

        // A Settings address stays as it is, with no chat in it.
        if (!onSettings())
            history.replaceState(null, "", chatAddress(chatId));

        for (const listener of this.chatListeners)
            listener(chatId);
    }

    private receive(message: { type?: unknown }): void {

        // For a column frame in this page.
        if (message.type === "eesha.forView") {

            const { view, message: inner } = message as { view?: unknown; message?: unknown };
            const column = typeof view === "string" ? this.columns.get(view) : undefined;

            if (column && inner && typeof inner === "object")
                this.toColumn(view as string, column, () => column.receive(inner as { type?: unknown }));

            return;
        }

        if (message.type === "eesha.hello") {

            const again = this.hellos++ > 0;

            this.open = true;

            // Back after the stream dropped: the server may have
            // restarted, so the thread is drawn again from the start.
            if (again && (message as { chat?: unknown }).chat) {

                this.toView({ type: "clearLog" });
                this.toChat({ type: "ready" });
            }

            const waiting = this.waiting;

            this.waiting = [];

            for (const one of waiting)
                this.toChat(one);

            // The columns open on the new stream - the first time, and after it dropped (the server ended them with
            // it). Each gets its own hello again.
            for (const [view, column] of this.columns)
                    this.joinColumn(view, column);
        }

        if (typeof message.type === "string" && message.type.startsWith("eesha."))
            return this.emit(message as ToPage);

        this.toView(message);
    }

    private emit(message: ToPage): void {

        for (const listener of this.listeners)
            listener(message);
    }
}

export const bridge = new Bridge();

window.addEventListener("online", () => bridge.retryNow());
globalThis.document?.addEventListener("visibilitychange", () => {

    if (document.visibilityState === "visible")
        bridge.retryNow();
});

/**
 * Allow once or Deny on a permission card of another session, from the
 * Other sessions popup - see `API.answerAsk`. The session is not opened.
 * `{ ok: true }` when the session took the answer. `{ problem }` when
 * not: `ALREADY_ANSWERED` when the card was answered already or is gone,
 * else what went wrong, ready to show.
 */
export async function answerAsk(chatId: string, askId: string, answer: ListAnswer): Promise<{ ok: true } | { problem: string }> {

    try {

        const result = await bridge.request<{ ok?: boolean }>(API.answerAsk, { chatId, askId, answer });

        return result.ok === true && !result.problem ? { ok: true } : { problem: result.problem ?? "The server did not take the answer." };

    } catch {

        return { problem: "Could not reach the server. Is it still running? (eesha status)" };
    }
}

/** The stream of the page this column frame sits in - none outside a column, or when the page offers none. */
function pageStream(): PageStream | undefined {

    if (!columnInAddress() || window.parent === window)
        return undefined;

    try {

        return window.parent.eeshaStream;

    } catch {

        // A page of another site - never this server's own.
        return undefined;
    }
}

// Before any column frame in this page loads.
if (!columnInAddress())
    window.eeshaStream = bridge.pageStream;

declare global {
    interface Window {
        eeshaStream?: PageStream;
        serverApi(): {
            postMessage(message: unknown): void;
            getState(): unknown;
            setState(state: unknown): void;
        };
    }
}

window.serverApi = () => ({
    postMessage: message => {

        // The first message sent is when the browser asks for leave to
        // show notices - see notices.ts.
        if ((message as { type?: unknown } | undefined)?.type === "send")
            askNoticeLeave();

        bridge.toChat(message);
    },
    getState: () => bridge.getState(),
    setState: state => bridge.setState(state)
});
