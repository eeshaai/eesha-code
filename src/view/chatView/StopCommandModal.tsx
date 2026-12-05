import { useEffect, useState } from "react";
import { Button, Modal, Textarea } from "../ui";

/*
 * The modal that stops a running command.
 */

/**
 * "Stop this command?" - opened by the Stop button on a running call's
 * row. The reason is optional: the agent is told "User stopped this
 * command." and, when one is typed, "Reason: ..." after it. Only that
 * call stops; the turn goes on.
 */
export function StopCommandModal({ show, onClose, onStop }: {
    show: boolean;
    onClose(): void;
    onStop(reason?: string): void;
}) {

    const [reason, setReason] = useState("");

    // Empty each time it opens: a reason belongs to one stop.
    useEffect(() => {

        if (show)
            setReason("");

    }, [show]);

    const stop = () => onStop(reason.trim() || undefined);

    return (
        <Modal show={show} centered ariaLabel="Stop this command" onHide={onClose}>

            <Modal.Header closeButton onClose={onClose}>
                <Modal.Title>Stop this command?</Modal.Title>
            </Modal.Header>

            <Modal.Body>
                <div className="chat-handover">

                    <p className="chat-handover__text">
                        Only this command stops. The AI keeps working and is told you stopped it.
                    </p>

                    <label className="chat-handover__field">
                        <span>Reason (optional)</span>
                        <Textarea
                            rows={3}
                            aria-label="Reason for stopping"
                            placeholder="Tell the AI why, so it can change what it does next"
                            value={reason}
                            onChange={event => setReason(event.target.value)}
                            onKeyDown={event => {

                                // Enter stops, Shift+Enter is a new line.
                                if (event.key === "Enter" && !event.shiftKey) {

                                    event.preventDefault();
                                    stop();
                                }
                            }} />
                    </label>
                </div>
            </Modal.Body>

            <Modal.Footer>
                <Button type="button" fill="ghost" size="sm" onClick={onClose}>Cancel</Button>
                <Button type="button" variant="primary" size="sm" onClick={stop}>Stop</Button>
            </Modal.Footer>
        </Modal>
    );
}
