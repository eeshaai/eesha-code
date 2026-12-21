import React, { useEffect, useState } from "react";

import { API, type SpecPhaseView } from "../../server/protocol";
import { runtimeName } from "../../shared/runtimeNames";
import { Button, LibraryMenu, PanelButton } from "../../view/ui";
import { bridge } from "../bridge";
import { chatAddress, goTo } from "../pageRoute";
import { readWatched } from "../widgets/watchedSpec";
import { lastSpecChat } from "../workspaceView";
import { useApp } from "./context";
import { isWork } from "./specFile";
import { PlanControls, StageFileButton, StagePath, useStageMenu } from "./StageParts";
import { stageHref } from "./stageLinks";

/*
 * One stage of a spec that has no session on this machine, in the
 * session's place. What it says depends on the stage:
 *
 * 1. Its turn has come: a box for a note, and Start. The agent starts
 *    only with that button.
 * 2. Its turn has not come: which stage comes first, and a button to it.
 *    No box, and no session.
 * 3. It is done - on another machine, or its session was deleted: a
 *    message changes its document, in a new session.
 * 4. The implementation: the plan is open beside it, and its Start
 *    button is drawn here.
 * 5. The Idea: written from the New spec form, with no session ever.
 *
 * A session of the stage appears (another browser tab started it): the
 * page goes there. No stage in the address: the page goes to the spec's
 * last session, else to the stage whose turn it is.
 */

/** What was typed for each stage, so it is still there when the person comes back to it. Kept until the page is loaded again. */
const typed = new Map<string, string>();

export function StagePage() {

    const { pageSpec, specFacts, specProblem, stageNow, chats, chatsLoaded } = useApp();

    const stage = pageSpec?.stage;
    const known = specFacts && (!stage || !stageNow);

    // Where this address really leads: a session, or the stage whose turn it is.
    const session = pageSpec && chatsLoaded
        ? stage
            ? stageHref(chats, pageSpec, stage, specFacts?.phases)
            : (id => id ? chatAddress(id, { spec: pageSpec.spec, ...(pageSpec.folder ? { folder: pageSpec.folder } : {}) }) : undefined)(lastSpecChat(chats, pageSpec.workspace, pageSpec, chatId => readWatched(chatId))?.chatId)
        : undefined;

    const onward = session && session !== `${location.pathname}${location.search}` && !session.includes("stage=")
        ? session
        : known && chatsLoaded && pageSpec && specFacts.phases.length
            ? stageHref(chats, pageSpec, specFacts.next?.id ?? specFacts.phases[specFacts.phases.length - 1]!.id, specFacts.phases)
            : undefined;

    useEffect(() => {

        if (onward)
            goTo(onward, true);

    }, [onward]);

    return (
        <>
            <StageHead />
            <main className="eesha-main eesha-stage-page">
                {specProblem
                    ? <Words title="That spec is not here" text={specProblem} />
                    : specFacts && !specFacts.phases.length
                        ? <Words title={pageSpec?.spec ?? ""} text="No style could place this spec, so it has no stages." />
                        : !specFacts || !stageNow || onward
                            ? <Words text="Reading the spec..." />
                            : <StageBody key={stage} phase={stageNow} />}
            </main>
        </>
    );
}

function StageHead() {

    const menu = useStageMenu();

    return (
        <div className="eesha-agent__head">
            <div className="eesha-agent__head-text"><StagePath /></div>
            <StageFileButton />
            {menu.length
                ? (
                    <LibraryMenu
                        ariaLabel="Session actions"
                        placement="bottom"
                        items={menu}
                        trigger={<PanelButton icon="more" label="Session actions" onClick={() => undefined} />} />
                )
                : null}
        </div>
    );
}

function Words({ title, text, children }: { title?: string; text?: string; children?: React.ReactNode }) {

    return (
        <div className="eesha-stage-page__words">
            {title ? <h2>{title}</h2> : null}
            {text ? <p>{text}</p> : null}
            {children}
        </div>
    );
}

/** A stage's name inside a sentence: "design", but "API design" as it is. */
function inSentence(label: string): string {

    return /^[A-Z][a-z]/.test(label) ? label.charAt(0).toLowerCase() + label.slice(1) : label;
}

function StageBody({ phase }: { phase: SpecPhaseView }) {

    const { specFacts, setControlsBody } = useApp();
    const next = specFacts?.next;

    if (phase.chatless)
        return (
            <Words title={phase.label} text={phase.written ? `${phase.file} was written by New spec. It has no session.` : `${phase.file ?? phase.label} is written by New spec. It has no session.`}>
                {next && next.id !== phase.id ? <GoTo stage={next} /> : null}
            </Words>
        );

    if (phase.status === "upcoming" && next)
        return (
            <Words title={`${next.label} comes first`} text={`${phase.label} can start when ${inSentence(next.label)} is done.`}>
                <GoTo stage={next} />
            </Words>
        );

    if (isWork(phase))
        return (
            <>
                <Words title={`New ${inSentence(phase.label)} session`} text="Nothing runs until you press Start." />
                <div className="eesha-stage-page__foot"><PlanControls bodyRef={setControlsBody} /></div>
            </>
        );

    return phase.written
        ? (
            <>
                <Words title={`No ${inSentence(phase.label)} session on this machine`} text={`${phase.file} is written. Send a message to change it.`} />
                <StageBox phase={phase} revise />
            </>
        )
        : (
            <>
                <Words title={`New ${inSentence(phase.label)} session`} text="Nothing runs until you press Start." />
                <StageBox phase={phase} />
            </>
        );
}

function GoTo({ stage }: { stage: { id: string; label: string } }) {

    const { chats, pageSpec, specFacts } = useApp();

    return <Button type="button" variant="primary" onClick={() => pageSpec && goTo(stageHref(chats, pageSpec, stage.id, specFacts?.phases))}>Go to {stage.label}</Button>;
}

/** The message box of a stage with no session: Start, or Send for a stage that is done. The page then goes to the new session. */
function StageBox({ phase, revise = false }: { phase: SpecPhaseView; revise?: boolean }) {

    const { pageSpec, specFacts } = useApp();
    const key = JSON.stringify([pageSpec?.workspace, pageSpec?.folder, pageSpec?.spec, phase.id]);

    const [text, setText] = useState(() => typed.get(key) ?? "");
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | undefined>();

    const change = (next: string): void => {

        setText(next);
        typed.set(key, next);
    };

    // Open questions in a document before it, or another stage of the spec runs now.
    const held = specFacts?.working ? "The agent is working on another stage of this spec."
        : !revise && specFacts?.next?.id === phase.id ? specFacts.next.blocked : undefined;

    const off = busy || held !== undefined || (revise && !text.trim());

    const send = async (): Promise<void> => {

        if (off || !pageSpec)
            return;

        setBusy(true);
        setProblem(undefined);

        try {

            const answer = await bridge.request<{ chatId?: string; problem?: string }>(API.sddStart, {
                workspace: pageSpec.workspace,
                ...(pageSpec.folder ? { folder: pageSpec.folder } : {}),
                spec: pageSpec.spec,
                stageId: phase.id,
                ...(text.trim() ? { text: text.trim() } : {}),
                ...(revise ? { revise: true } : {})
            });

            if (answer.chatId) {

                typed.delete(key);

                return goTo(chatAddress(answer.chatId, { spec: pageSpec.spec, ...(pageSpec.folder ? { folder: pageSpec.folder } : {}) }));
            }

            setProblem(answer.problem ?? "The stage did not start.");

        } catch (error) {

            setProblem(`Could not reach the server: ${(error as Error).message}`);
        }

        setBusy(false);
    };

    const placeholder = revise ? `What should change in ${phase.file}?` : "Optional: anything the agent should know";

    return (
        <div className="eesha-stage-page__foot">
            {problem ?? held ? <p className="eesha-stage-page__problem" role="status">{problem ?? held}</p> : null}
            <div className="ee-start__box">
                <textarea
                    className="ee-start__text"
                    aria-label={placeholder}
                    placeholder={placeholder}
                    rows={3}
                    value={text}
                    disabled={busy}
                    onChange={event => change(event.target.value)}
                    onKeyDown={event => {

                        if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {

                            event.preventDefault();
                            void send();
                        }
                    }} />
                <div className="ee-start__box-foot">
                    <div className="ee-start__picks">
                        {phase.runtime ? <span className="ee-start__note">{runtimeName(phase.runtime)}</span> : null}
                    </div>
                    <Button type="button" variant="primary" disabled={off} onClick={() => void send()}>{revise ? "Send" : `Start ${phase.label}`}</Button>
                </div>
            </div>
        </div>
    );
}
