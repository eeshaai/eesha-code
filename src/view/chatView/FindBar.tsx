import { useEffect, useRef } from "react";

import { Input, PanelButton } from "../ui";

/**
 * The small box at the top right of the chat for Find in this chat. It
 * starts at the newest message that holds the text. Enter goes to older
 * ones, Shift+Enter to newer ones, Esc closes it.
 */
export function FindBar({ ask, query, at, count, onQuery, onStep, onClose }: {

    /** Goes up each time Find is asked for: the box takes the focus again. */
    ask: number;

    query: string;

    /** Which of the found messages is shown, 1 for the newest. */
    at: number;

    /** How many messages hold the text. */
    count: number;

    onQuery(query: string): void;
    onStep(way: "older" | "newer"): void;
    onClose(): void;
}) {

    const input = useRef<HTMLInputElement>(null);

    useEffect(() => {

        input.current?.focus();
        input.current?.select();

    }, [ask]);

    return (
        <div className="chat-find" role="search">
            <div className="chat-find__box">
                <Input
                    ref={input}
                    size="sm"
                    className="chat-find__input"
                    placeholder="Find in this chat"
                    aria-label="Find in this chat"
                    value={query}
                    onChange={event => onQuery(event.target.value)}
                    onKeyDown={event => {

                        if (event.key === "Enter" && !event.nativeEvent.isComposing)
                            onStep(event.shiftKey ? "newer" : "older");
                        else if (event.key === "Escape")
                            onClose();
                        else
                            return;

                        event.preventDefault();
                    }} />
                <span className="chat-find__count" role="status" title="Messages that hold this text: yours and the agent's answers. Tool calls and thinking are not searched.">
                    {!query.trim() ? "" : count ? `${at} of ${count}` : "Not found"}
                </span>
                <PanelButton icon="arrow-up" label="Older message (Enter)" onClick={() => onStep("older")} />
                <PanelButton icon="arrow-down" label="Newer message (Shift+Enter)" onClick={() => onStep("newer")} />
                <PanelButton icon="close" label="Close (Esc)" onClick={onClose} />
            </div>
        </div>
    );
}
