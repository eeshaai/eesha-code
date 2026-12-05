import { useState } from "react";
import { Button, ChatAnswered, Input, PermissionPanel } from "../../ui";
import { prettyJson } from "../../text/prettyJson";
import type { AskTurn } from "../turns";

/**
 * A permission request: the library's PermissionPanel, and under it a way
 * to refuse with a reason. Typed words never allow anything - both
 * runtimes read them as a no, and Copilot hands them to the agent as the
 * reason, so it can try something else.
 */
export function PermissionCard({ turn, onAnswer }: {
    turn: AskTurn;
    onAnswer: (askId: string, answer: string) => void;
}) {

    const [reason, setReason] = useState("");
    const [sent, setSent] = useState<string>();

    const send = (value: string): void => {

        if (sent !== undefined)
            return;

        setSent(value);
        onAnswer(turn.askId, value);
    };

    // What was just sent, until the echoed line arrives with the same words.
    if (sent !== undefined)
        return <ChatAnswered answer={sent} />;

    return (
        <div className="chat-permission">

            <PermissionPanel
                request={{ toolName: turn.permission!.tool, inputText: prettyJson(turn.permission!.input ?? "") }}
                isResponding={false}
                options={(turn.options ?? []).map(option => ({
                    label: option.label,
                    description: option.description,
                    allows: option.allows
                }))}
                onChoose={label => send(label)} />

            <form
                className="chat-permission__reason"
                onSubmit={event => {

                    event.preventDefault();

                    if (reason.trim())
                        send(reason.trim());
                }}>

                <Input
                    aria-label="Refuse with a reason"
                    placeholder="Or refuse, and tell the agent why"
                    value={reason}
                    onChange={event => setReason(event.target.value)} />

                <Button type="submit" size="sm" fill="outline" variant="danger" disabled={!reason.trim()}>
                    Refuse
                </Button>
            </form>
        </div>
    );
}
