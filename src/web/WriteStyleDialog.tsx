import React, { useEffect, useState } from "react";

import { Button, Input, Modal, Select, Textarea } from "../view/ui";
import { API, type CopyStyleOffers, type CopyStylePlace, type WriteStyleAnswer, type WriteStyleAsk } from "../server/protocol";
import { bridge } from "./bridge";
import type { SddPlace } from "./workspacePick";

/*
 * The Write a style with AI window: where the new style goes, its name,
 * and what it should do. Open the chat copies the built-in Custom style
 * under that name, then opens a normal chat with a message in its box -
 * what you asked, what to read first, and to ask its questions before it
 * writes. Nothing is sent until you press Send there.
 *
 * The workspace is offered first, as in Copy a style: the style then
 * sits beside the specs and goes into git.
 */

/** The answer when the copy was made: the chat to open, and the style it writes. */
export type StyleChatToOpen = Extract<WriteStyleAnswer, { chat: unknown }>;

export interface WriteStyleDialogProps {

    place: SddPlace;

    onClose(): void;

    onChat(made: StyleChatToOpen): void;
}

export default function WriteStyleDialog({ place, onClose, onChat }: WriteStyleDialogProps) {

    const [offers, setOffers] = useState<CopyStyleOffers | undefined>();
    const [problem, setProblem] = useState<string | undefined>();

    const [where, setWhere] = useState<CopyStylePlace>("workspace");
    const [name, setName] = useState("");
    const [text, setText] = useState("");
    const [opening, setOpening] = useState(false);

    useEffect(() => {

        let live = true;

        void bridge.request<CopyStyleOffers>(API.sddCopyOffers, { workspace: place.key }).then(answer => {

            if (!live)
                return;

            if (answer.problem || !Array.isArray(answer.places))
                return setProblem(answer.problem ?? "The server sent nothing to offer.");

            setOffers(answer);

            // The name Copy a style would give a copy of Custom: free everywhere.
            setName(answer.styles.find(one => one.id === "custom")?.suggested ?? "");
        });

        return () => { live = false; };

    }, [place.key]);

    const target = offers?.places.find(one => one.id === where);

    const open = async () => {

        setOpening(true);
        setProblem(undefined);

        const ask: WriteStyleAsk = { workspace: place.key, place: where, name: name.trim(), text };

        const answer = await bridge.request<WriteStyleAnswer>(API.sddWriteStyle, { ...ask })
            .catch((error: Error) => ({ problem: `Could not reach the server: ${error.message}` }));

        setOpening(false);

        if ("problem" in answer)
            return setProblem(answer.problem);

        onChat(answer);
    };

    return (
        <Modal show onHide={onClose} className="eesha-wide-modal">
            <Modal.Header closeButton onClose={onClose}>
                <Modal.Title>Write a style with AI</Modal.Title>
            </Modal.Header>
            <Modal.Body>
                {!offers
                    ? <p className="eesha-workspace-quiet">{problem ?? "Reading the styles…"}</p>
                    : (
                        <section className="eesha-workspace-fields eesha-new-spec" aria-label="Write a style with AI">
                            <p className="eesha-workspace-quiet">
                                Copies the built-in Custom style as the starting point, then opens a chat with your ask in the message box. Nothing is sent until you press Send there.
                            </p>

                            <label className="eesha-workspace-field">
                                <span>Put it in</span>
                                <Select
                                    aria-label="Where the style goes"
                                    size="sm"
                                    sort={false}
                                    hideSearch
                                    items={offers.places.map(one => ({ id: one.id, label: one.label }))}
                                    labelKey="label"
                                    valueKey="id"
                                    value={where}
                                    onChange={id => setWhere(id === "profile" ? "profile" : "workspace")} />
                            </label>
                            {target ? <p className="eesha-workspace-quiet">{target.detail} {target.folder}</p> : null}

                            <label className="eesha-workspace-field">
                                <span>Name</span>
                                <Input size="sm" aria-label="New style name" placeholder="team-flow" value={name} onChange={event => setName(event.target.value)} />
                            </label>
                            <p className="eesha-workspace-quiet">The new style's folder and its id: letters, digits, dots, dashes and underscores.</p>

                            <label className="eesha-workspace-field eesha-workspace-field--top">
                                <span>What you want</span>
                                <Textarea
                                    aria-label="What the style should do"
                                    rows={6}
                                    placeholder="Feature: requirements, design, a threat model, then tasks. Bug fix: skip design."
                                    value={text}
                                    onChange={event => setText(event.target.value)} />
                            </label>
                            <p className="eesha-workspace-quiet">Plain words are fine. The chat asks its questions before it writes anything.</p>

                            {problem ? <p className="eesha-new-spec-problem" role="alert">{problem}</p> : null}
                        </section>
                    )}
            </Modal.Body>
            <Modal.Footer>
                <Button variant="secondary" fill="outline" size="sm" onClick={onClose}>Cancel</Button>
                <Button variant="primary" size="sm" disabled={!offers || !name.trim() || !text.trim() || opening} onClick={() => void open()}>
                    {opening ? "Opening…" : "Open the chat"}
                </Button>
            </Modal.Footer>
        </Modal>
    );
}
