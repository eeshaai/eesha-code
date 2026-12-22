import { useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";

import { applyEvent, EMPTY_CHAT, openAsk, type Row } from "./chatLines";
import { LinkBanner } from "./LinkBanner";
import type { LinkState, RelayClient } from "./relayClient";
import { Text } from "./Text";

/** A question from Eesha Code itself (not the AI): what `eesha.prompt` carries. */
type Prompt =
    | { kind: "text"; title: string; value: string; text: string }
    | { kind: "confirm"; text: string; action: string }
    | { kind: "choose"; text: string; detail?: string; choices: string[] }
    | { kind: "write"; title: string; tool: string; text: string };

/** The phone's one chat view on the PC. */
const VIEW = "chat";

type Action = { type: "event"; data: unknown } | { type: "reset" };

function reducer(state: typeof EMPTY_CHAT, action: Action) {

    return action.type === "reset" ? { ...EMPTY_CHAT, nextKey: state.nextKey } : applyEvent(state, action.data);
}

export function ChatPage({ client, state, chatId, onBack }: {
    client: RelayClient;
    state: LinkState;
    chatId: string;
    onBack(): void;
}) {

    const [chat, dispatch] = useReducer(reducer, EMPTY_CHAT);
    const [title, setTitle] = useState("");
    const [text, setText] = useState("");
    const [sending, setSending] = useState(false);
    const [note, setNote] = useState<string>();
    const [moved, setMoved] = useState(false);
    const [missing, setMissing] = useState(false);
    const [prompt, setPrompt] = useState<{ id: number; prompt: Prompt }>();
    const [opened, setOpened] = useState(0);
    const thread = useRef<HTMLElement>(null);
    const atEnd = useRef(true);

    const post = (path: string, body: Record<string, unknown>) => client.call<{ problem?: string }>(path, { view: VIEW, ...body }).then(answer => {

        if (answer.status !== 200)
            setNote(answer.body?.problem ?? `The PC answered ${answer.status}.`);

        return answer.status === 200;

    }, (error: Error) => {

        setNote(error.message);

        return false;
    });

    const toChat = (message: Record<string, unknown>) => post("/api/chat", { message });

    useEffect(() => {

        setMoved(false);

        return client.openView(VIEW, chatId, data => {

            const event = data as { type?: string; [key: string]: unknown };

            switch (event.type) {

                case "eesha.hello":

                    // A new tab on the PC each time: the thread is drawn again from the start.
                    dispatch({ type: "reset" });
                    setTitle((event.chat as { title?: string } | undefined)?.title ?? "");
                    void toChat({ type: "ready" });

                    return;

                case "eesha.chat":
                    return setTitle((event.chat as { title?: string }).title ?? "");

                case "eesha.note":
                    return setNote(String(event.text ?? ""));

                case "eesha.moved":
                    return setMoved(true);

                case "eesha.unknownChat":
                    return setMissing(true);

                case "eesha.prompt":
                    return setPrompt({ id: event.id as number, prompt: event.prompt as Prompt });

                default:
                    dispatch({ type: "event", data });
            }
        });

    // `opened` opens the view again after the PC moved the chat to one of its own tabs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [client, chatId, opened]);

    // Stays at the newest line, unless the person scrolled up to read.
    useLayoutEffect(() => {

        const element = thread.current;

        if (element && atEnd.current)
            element.scrollTop = element.scrollHeight;

    }, [chat]);

    useEffect(() => {

        if (!note)
            return;

        const timer = window.setTimeout(() => setNote(undefined), 5000);

        return () => clearTimeout(timer);

    }, [note]);

    const asking = openAsk(chat);

    const send = async () => {

        const typed = text.trim();

        if (!typed || sending)
            return;

        setSending(true);

        // An open question with no buttons is answered with what is typed.
        const done = asking && !asking.choices.length
            ? await toChat({ type: "answer", askId: asking.askId, answer: typed })
            : await toChat({ type: "send", text: typed });

        setSending(false);

        if (done)
            setText("");
    };

    const reply = async (value: string | undefined) => {

        if (!prompt)
            return;

        const id = prompt.id;

        setPrompt(undefined);
        await post("/api/reply", { id, ...(value !== undefined ? { value } : {}) });
    };

    return (
        <div className="page chat">

            <header className="bar">
                <button type="button" className="quiet back" onClick={onBack} aria-label="Back to the chats">‹ Chats</button>
                <h1 className="ellipsis">{title || "Chat"}</h1>
            </header>

            <LinkBanner state={state} pcName={client.pcName} />

            {moved && (
                <div className="banner">
                    This chat was opened on the PC. <button type="button" className="link" onClick={() => setOpened(n => n + 1)}>Open it here again</button>
                </div>
            )}

            {missing && <div className="banner banner--removed">The PC has no such chat. It may have been deleted.</div>}

            <main className="thread" ref={thread} onScroll={event => {

                const element = event.currentTarget;

                atEnd.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
            }}>

                {chat.rows.map(row => <ThreadRow key={row.key} row={row} onAnswer={(askId, answer) => void toChat({ type: "answer", askId, answer })} />)}

                {chat.live && <div className="row ai live"><Text text={chat.live} /></div>}

                {chat.working && <div className="working">{chat.doing ?? "Working"}…</div>}
            </main>

            {note && <div className="toast" role="status" onClick={() => setNote(undefined)}>{note}</div>}

            {prompt && <PromptSheet prompt={prompt.prompt} onReply={value => void reply(value)} />}

            <form className="compose" onSubmit={event => {

                event.preventDefault();
                void send();
            }}>
                <textarea
                    value={text}
                    onChange={event => setText(event.target.value)}
                    placeholder={asking && !asking.choices.length ? "Your answer" : "Message"}
                    rows={1}
                    aria-label="Message"
                    disabled={state !== "ready" || moved} />

                {chat.working && !text.trim()
                    ? <button type="button" className="danger" onClick={() => void toChat({ type: "cancel" })}>Stop</button>
                    : <button type="submit" className="primary" disabled={!text.trim() || sending || state !== "ready" || moved}>Send</button>}
            </form>
        </div>
    );
}

function ThreadRow({ row, onAnswer }: { row: Row; onAnswer(askId: string, answer: string): void }) {

    switch (row.kind) {

        case "you":
            return <div className={`row you${row.failed ? " failed" : ""}`}><Text text={row.text} />{row.failed && <small>Not sent</small>}</div>;

        case "ai":
            return <div className="row ai"><Text text={row.text} /></div>;

        case "thinking":
            return <details className="row thinking"><summary>Thinking</summary><Text text={row.text} /></details>;

        case "tool":
            return (
                <div className={`row tool tool--${row.state}`}>
                    <span className="tool__name">{row.tool}</span>
                    {row.detail && <span className="tool__detail">{row.detail}</span>}
                    <span className="tool__state">{row.state === "running" ? "…" : row.state === "ok" ? "done" : "failed"}</span>
                </div>
            );

        case "ask":
            return (
                <div className="row ask">
                    {row.permission && <div className="ask__tool">{row.permission.tool}{row.permission.input ? <pre className="code">{row.permission.input}</pre> : null}</div>}
                    <Text text={row.text} />
                    {row.answer !== undefined
                        ? <div className="ask__answer">You answered: {row.answer}</div>
                        : row.choices.length
                            ? (
                                <div className="ask__choices">
                                    {row.choices.map(choice => (
                                        <button type="button" key={choice.label} className={choice.allows ? "primary" : ""} onClick={() => onAnswer(row.askId, choice.label)}>
                                            {choice.label}
                                            {choice.description && <small>{choice.description}</small>}
                                        </button>
                                    ))}
                                </div>
                            )
                            : <div className="muted">Type your answer below.</div>}
                </div>
            );

        case "error":
            return <div className="row error">{row.text}</div>;

        case "note":
            return <div className="row note">{row.text}</div>;
    }
}

/** A question from Eesha Code itself, as a sheet from the bottom. Closing it is a no. */
function PromptSheet({ prompt, onReply }: { prompt: Prompt; onReply(value: string | undefined): void }) {

    const [value, setValue] = useState(prompt.kind === "text" ? prompt.value : "");

    return (
        <div className="sheet-back" onClick={() => onReply(undefined)}>
            <div className="sheet" role="dialog" onClick={event => event.stopPropagation()}>

                {prompt.kind === "text" && <h2>{prompt.title}</h2>}
                {prompt.kind === "write" && <h2>{prompt.title} wants to use {prompt.tool}</h2>}

                <Text text={prompt.text} />

                {prompt.kind === "choose" && prompt.detail && <p className="muted">{prompt.detail}</p>}

                {prompt.kind === "text" && <input value={value} onChange={event => setValue(event.target.value)} autoFocus />}

                <div className="actions">
                    <button type="button" onClick={() => onReply(undefined)}>Cancel</button>

                    {prompt.kind === "text" && <button type="button" className="primary" onClick={() => onReply(value)}>OK</button>}
                    {prompt.kind === "confirm" && <button type="button" className="primary" onClick={() => onReply(prompt.action)}>{prompt.action}</button>}
                    {prompt.kind === "write" && <button type="button" className="primary" onClick={() => onReply("allow")}>Allow</button>}
                    {prompt.kind === "choose" && prompt.choices.map(choice => <button type="button" key={choice} onClick={() => onReply(choice)}>{choice}</button>)}
                </div>
            </div>
        </div>
    );
}
