import React, { useEffect, useState } from "react";

import { Button, Chip, type FileSelection, Modal, Textarea } from "../view/ui";
import { API } from "../server/protocol";
import type { ChatAboutPlace } from "../server/chatAbout";
import { bridge } from "./bridge";
import { openWindow } from "./openWindow";
import { chatAddress } from "./pageRoute";
import { linesForMessage } from "./pickedLines";

/*
 * File explorer's Chat about this popup. The question is typed here; Start
 * chat starts a new session in the workspace named like the repository
 * (server/chatAbout.ts: made or brought back when needed) and opens it in
 * a new window, which sends the question. The open file goes with it as a
 * file chip, and picked lines (Ask about these lines) go before the question.
 * Either can be left out with its x.
 */

/** What the popup is about: a file or folder's full path, and lines picked in that file. */
export interface ChatAboutTarget {
    path: string;
    isFile: boolean;
    lines?: FileSelection;
}

const STATE_TEXT: Record<ChatAboutPlace["state"], string> = {
    there: "already there",
    archived: "archived - brought back when you start",
    new: "new - made when you start"
};

/** The path from the repository's folder, with / - the same as a session writes it. Not inside: the full path. */
function fromRoot(file: string, root: string): string {

    const inside = file.toLowerCase().startsWith(root.toLowerCase()) && /^[\\/]/.test(file.slice(root.length));

    return inside ? file.slice(root.length).replace(/^[\\/]+/, "").replace(/\\/g, "/") : file;
}

const lineText = (picked: FileSelection) => picked.start === picked.end ? `Line ${picked.start}` : `Lines ${picked.start}–${picked.end}`;

export default function ChatAboutDialog({ target, onClose }: { target: ChatAboutTarget; onClose: () => void }): React.JSX.Element {

    const [place, setPlace] = useState<ChatAboutPlace | undefined>();
    const [problem, setProblem] = useState<string | undefined>();
    const [question, setQuestion] = useState("");
    const [withFile, setWithFile] = useState(target.isFile);
    const [withLines, setWithLines] = useState(Boolean(target.lines));
    const [busy, setBusy] = useState(false);

    useEffect(() => {

        let gone = false;

        bridge.request<Partial<ChatAboutPlace>>(API.chatAboutPlace, { path: target.path }).then(
            answer => {

                if (gone)
                    return;

                if (answer.problem || !answer.root || !answer.name || !answer.state)
                    return setProblem(answer.problem ?? "Could not find the workspace for this.");

                setPlace(answer as ChatAboutPlace);
            },
            () => !gone && setProblem("The server did not answer."));

        return () => { gone = true; };

    }, [target.path]);

    const start = async () => {

        if (!place || !question.trim() || busy)
            return;

        setBusy(true);
        setProblem(undefined);

        try {

            const made = await bridge.request<{ folder?: string; workspace?: string }>(API.chatAbout, { path: target.path });

            if (!made.folder)
                throw new Error(made.problem ?? "Could not get the workspace ready.");

            const text = withLines && target.lines
                ? `${linesForMessage(fromRoot(target.path, place.root), target.lines)}\n\n${question.trim()}`
                : question.trim();

            const started = await bridge.request<{ chatId?: string }>(API.newSession, {
                folder: made.folder,
                ...(made.workspace ? { workspace: made.workspace } : {}),
                first: { text, files: withFile ? [target.path] : [] }
            });

            if (!started.chatId)
                throw new Error(started.problem ?? "Could not start the session.");

            openWindow(chatAddress(started.chatId));
            onClose();

        } catch (error) {

            setProblem((error as Error).message);
            setBusy(false);
        }
    };

    return (
        <Modal show onHide={onClose} ariaLabel="Chat about this">
            <Modal.Header closeButton onClose={onClose}>
                <Modal.Title>Chat about this</Modal.Title>
            </Modal.Header>
            <Modal.Body>
                <p title={place?.root}>
                    {place ? <>Workspace <strong>{place.name}</strong> · {STATE_TEXT[place.state]}</> : problem ? null : "Finding the workspace…"}
                </p>
                {withFile || withLines
                    ? (
                        <p>
                            {withFile ? <Chip icon="file" title={target.path} onRemove={() => setWithFile(false)}>{target.path.split(/[\\/]/).pop()}</Chip> : null}
                            {" "}
                            {withLines && target.lines ? <Chip icon="code" onRemove={() => setWithLines(false)}>{lineText(target.lines)}</Chip> : null}
                        </p>
                    )
                    : null}
                <Textarea
                    rows={5}
                    autoFocus
                    aria-label="Your question"
                    placeholder="Your question. Ctrl+Enter starts the chat."
                    value={question}
                    onChange={event => setQuestion(event.target.value)}
                    onKeyDown={event => {

                        if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {

                            event.preventDefault();
                            void start();
                        }
                    }} />
                {problem ? <p className="ee-settings__problem" role="alert">{problem}</p> : null}
            </Modal.Body>
            <Modal.Footer>
                <Button variant="secondary" fill="outline" onClick={onClose}>Cancel</Button>
                <Button variant="primary" disabled={!place || !question.trim() || busy} onClick={() => void start()}>Start chat</Button>
            </Modal.Footer>
        </Modal>
    );
}
