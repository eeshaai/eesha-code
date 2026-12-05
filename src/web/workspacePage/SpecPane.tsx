import React, { useEffect, useState } from "react";

import { API, type SpecWidgetView } from "../../server/protocol";
import { bridge } from "../bridge";
import { readWatched } from "../widgets/watchedSpec";
import { lastSpecChat, type SpecPlace } from "../workspaceView";
import { onSpecNote, readSpecNote, specNoteKey, writeSpecNote } from "../specNote";
import type { WorkspacePageProps } from "./shared";

/** The pane beside a spec - see the note at the top of this file. */
export function SpecPane({ chats, loaded, workspaceKey: key, spec, onSpecSend }: WorkspacePageProps & { spec: SpecPlace }): React.JSX.Element {

    // The note is shared with the spec's Start button (specNote.ts).
    const noteKey = specNoteKey(key, spec.spec, spec.folder);
    const [text, setText] = useState(() => readSpecNote(noteKey));
    const [sending, setSending] = useState(false);

    useEffect(() => {

        setText(readSpecNote(noteKey));

        return onSpecNote(changed => { if (changed === noteKey) setText(readSpecNote(noteKey)); });
    }, [noteKey]);

    // The phase Start begins, to name it in the box.
    const [nextLabel, setNextLabel] = useState<string | undefined>();

    useEffect(() => {

        let live = true;

        setNextLabel(undefined);

        void bridge.request<SpecWidgetView>(API.sddWidget, { workspace: key, spec: spec.spec, ...(spec.folder ? { folder: spec.folder } : {}) })
            .then(answer => { if (live) setNextLabel(answer.next && !answer.next.plan ? answer.next.label : undefined); })
            .catch(() => undefined);

        return () => { live = false; };
    }, [key, spec.spec, spec.folder]);

    const last = lastSpecChat(chats, key, spec, chatId => readWatched(chatId));

    if (!loaded || last)
        return (
            <div className="ee-start eesha-workspace-page">
                <div className="ee-start__column">
                    <p className="ee-start__note">{last ? `Opening ${last.title}...` : "Reading the spec's sessions..."}</p>
                </div>
            </div>
        );

    const send = (): void => {

        if (sending)
            return;

        setSending(true);
        void onSpecSend(spec, text).then(() => writeSpecNote(noteKey, "")).finally(() => setSending(false));
    };

    const nextName = nextLabel ?? "the next phase";

    return (
        <div className="ee-start eesha-workspace-page">
            <div className="ee-start__column">
                <section className="ee-start__box" aria-label="Start the spec">
                    <div className="ee-start__box-head">
                        <span>Start the next phase of {spec.spec}</span>
                    </div>
                    <textarea
                        className="ee-start__text"
                        aria-label={`Optional: anything ${nextName} should know`}
                        placeholder={`Optional: anything ${nextName} should know`}
                        rows={4}
                        value={text}
                        disabled={sending}
                        onChange={event => writeSpecNote(noteKey, event.target.value)}
                        onKeyDown={event => {

                            if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {

                                event.preventDefault();
                                send();
                            }
                        }} />
                    <div className="ee-start__box-foot">
                        <div className="ee-start__picks">
                            <span className="ee-start__note">
                                {nextLabel ? `Sent along when you press Start ${nextLabel}. Ctrl+Enter starts it too.` : "Sent along when you start the next phase. Ctrl+Enter starts it too."}
                            </span>
                        </div>
                    </div>
                </section>
            </div>
        </div>
    );
}
