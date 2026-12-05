import type { ChatRow } from "../../server/protocol";
import { type IconName, UiIcon } from "../../view/ui";
import { baseName, specHref } from "../chatGroups";
import { chatAddress } from "../pageRoute";
import { askText, busyPhaseChat, chatsOfSpec, type ListedSpec, type PhaseLine, phaseLines, specWaits } from "../sideViewFacts";

/** What each phase state draws: its icon, and the word after the phase's name. The footer's spec popup draws the same. */
export const PHASE_LOOK: Record<PhaseLine["state"], { icon: IconName; word?: string; tip: string }> = {
    done: { icon: "check", tip: "done" },
    current: { icon: "next-step", word: "now", tip: "the phase to run next" },
    working: { icon: "running", word: "working", tip: "the agent is working on it" },
    waiting: { icon: "waiting", word: "needs you", tip: "the agent asked a question and waits for your answer" },
    later: { icon: "not-run", tip: "not started" }
};

/** One spec's card. */
export function SpecCard({ spec, chats, workspace }: { spec: ListedSpec; chats: readonly ChatRow[]; workspace: string }) {

    const { row, folder } = spec;
    const own = chatsOfSpec(chats, workspace, spec);
    const phases = phaseLines(row, own);
    const waits = specWaits(chats, workspace, spec);
    const busy = busyPhaseChat(own);
    const tab = { spec: row.name, ...(folder ? { folder } : {}) };
    const open = specHref(chats, workspace, row.name, folder);

    return (
        <article className={`eesha-spec-card${waits ? " eesha-spec-card--waiting" : ""}`} aria-label={row.name}>
            <div className="eesha-spec-card__head">
                <span className="eesha-spec-card__name" title={`Spec ${row.name}${folder ? ` in ${folder}` : ""}${row.style ? `\n${row.style}` : ""}`}>{row.name}</span>
                {folder ? <span className="eesha-spec-card__folder" title={folder}>{baseName(folder)}</span> : null}
                {waits
                    ? (
                        <a
                            className="eesha-spec-card__answer"
                            href={busy?.state === "waiting" ? chatAddress(busy.chat.chatId, tab) : open}
                            title={busy?.state === "waiting" && busy.chat.waiting !== undefined ? `Answer: ${askText(busy.chat.ask, busy.chat.waiting)}` : `Answer: spec ${row.name} waits for you`}>
                            Answer
                        </a>
                    )
                    : null}
                <a className="eesha-spec-card__open" href={open} title={`Open spec ${row.name}`}>Open</a>
            </div>
            {phases.length
                ? (
                    <ol className="eesha-spec-card__phases">
                        {phases.map(phase => {

                            const look = PHASE_LOOK[phase.state];

                            return (
                                <li key={phase.id} className={`eesha-spec-card__phase eesha-spec-card__phase--${phase.state}`} title={`${phase.label}: ${look.tip}`}>
                                    <UiIcon name={look.icon} size="xs" />
                                    <span className="eesha-spec-card__label">{phase.label}</span>
                                    {look.word ? <span className="eesha-spec-card__word">{look.word}</span> : null}
                                </li>
                            );
                        })}
                    </ol>
                )
                : <p className="eesha-spec-card__note">{row.style ? "No phases yet." : "No style could place it."}</p>}
            {busy
                ? (
                    <p className={`eesha-spec-card__chat eesha-spec-card__chat--${busy.state}`}>
                        <span className="eesha-spec-card__chat-text" title={busy.chat.title}>
                            Phase chat: <a href={chatAddress(busy.chat.chatId, tab)}>{busy.chat.title}</a>
                        </span>
                        <span className="eesha-spec-card__chat-state">· {busy.state === "waiting" ? "needs you" : "working"}</span>
                    </p>
                )
                : null}
        </article>
    );
}
