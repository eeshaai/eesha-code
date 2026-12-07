import React, { useContext, useMemo, useState } from "react";
import Markdown from "../Markdown";
import { Button, Progress, Select, UiIcon } from "../ui";
import { parseSteps, stepsHash } from "./stepsFence";
import { readSteps, type StepsState, stepsKey, writeSteps } from "./stepsSaved";

/**
 * The chat a steps card is drawn in, so its ticks are saved with that
 * chat and removed when the chat is deleted. Outside a chat (the spec
 * page) there is none, and the ticks are saved by the card's text alone.
 */
export const StepsChatContext = React.createContext<string | undefined>(undefined);

/** How many steps after the open one show their titles while the card is folded. */
const AHEAD = 2;

/**
 * A ````steps fence, drawn as a card: one step open at a time, the
 * finished steps folded into one line above it, the steps far ahead
 * folded into one line below it. "Done, next step" ticks the open step
 * and opens the next. The ticks are kept in the browser (stepsSaved.ts).
 *
 * It never runs anything. Done only means you say you did it.
 */
export function StepsCard({ text, meta }: { text: string; meta?: string }) {

    const list = useMemo(() => parseSteps(text, meta), [text, meta]);
    const count = list.steps.length;

    const chatId = useContext(StepsChatContext);
    const key = stepsKey(stepsHash(text), chatId);

    const [state, setState] = useState<StepsState>(() => readSteps(key, count) ?? { done: [], current: 0 });
    const [showAll, setShowAll] = useState(false);

    // Another card's text in the same place (the AI is still writing it):
    // that text's own ticks, if it has any.
    const [shownKey, setShownKey] = useState(key);

    if (shownKey !== key) {

        setShownKey(key);
        setState(readSteps(key, count) ?? { done: [], current: Math.min(state.current, Math.max(0, count - 1)) });
    }

    // No step yet - the AI has only started writing - or none at all:
    // the text as it is.
    if (!count)
        return <Markdown expandableDiagrams={false}>{text}</Markdown>;

    const done = new Set(state.done);
    const current = Math.min(state.current, count - 1);

    // Saved only on a click, never on a render: while the AI is still
    // writing, each new piece of text is a new key, and saving those
    // would leave one entry per piece behind.
    const change = (to: StepsState) => {

        setState(to);
        writeSteps(key, to);
    };

    const open = (index: number) => change({ ...state, current: index });

    // Done opens the next step not done yet (after an Undo, the steps
    // after it may be ticked already); Skip opens the very next one.
    const next = (tick: boolean) => {

        const ticked = tick && !done.has(current) ? [...state.done, current].sort((a, b) => a - b) : state.done;

        let to = current + 1;

        while (tick && to < count - 1 && ticked.includes(to))
            to++;

        change({ done: ticked, current: Math.min(to, count - 1) });
    };

    const undo = (index: number) => change({ done: state.done.filter(one => one !== index), current: index });

    const row = (index: number) => {

        const step = list.steps[index];
        const ticked = done.has(index);
        const isOpen = index === current;

        return (
            <li key={index} className={"steps-card__step" + (isOpen ? " steps-card__step--open" : "") + (ticked ? " steps-card__step--done" : "")}>
                <div className="steps-card__row">
                    <span className="steps-card__mark">
                        {ticked ? <UiIcon name="check" size="xs" /> : index + 1}
                    </span>
                    {isOpen
                        ? <span className="steps-card__title">{step.title}</span>
                        : (
                            <button type="button" className="steps-card__title steps-card__pick" onClick={() => open(index)}>
                                {step.title}
                            </button>
                        )}
                    {ticked && (
                        <Button type="button" size="xs" variant="secondary" fill="ghost" onClick={() => undo(index)} title="Mark this step not done and open it">
                            Undo
                        </Button>
                    )}
                </div>
                {isOpen && (
                    <div className="steps-card__body">
                        {step.body && <Markdown expandableDiagrams={false}>{step.body}</Markdown>}
                        <div className="steps-card__acts">
                            {!ticked && (
                                <Button type="button" size="sm" variant="primary" onClick={() => next(true)}>
                                    {index < count - 1 ? "Done, next step" : "Done"}
                                </Button>
                            )}
                            {index < count - 1 && (
                                <Button type="button" size="sm" variant="secondary" fill="ghost" onClick={() => next(false)}>
                                    {ticked ? "Next step" : "Skip"}
                                </Button>
                            )}
                        </div>
                    </div>
                )}
            </li>
        );
    };

    /** A folded run of steps, as one line that opens them all. */
    const fold = (label: string) => (
        <li className="steps-card__step">
            <div className="steps-card__row">
                <span className="steps-card__mark"><UiIcon name="expand" size="xs" /></span>
                <button type="button" className="steps-card__title steps-card__pick steps-card__fold" onClick={() => setShowAll(true)}>
                    {label}
                </button>
            </div>
        </li>
    );

    const rows: React.ReactNode[] = [];

    if (showAll)
        for (let index = 0; index < count; index++)
            rows.push(row(index));
    else {

        if (current > 0) {

            const ticked = state.done.filter(index => index < current).length;
            const skipped = current - ticked;

            rows.push(
                <React.Fragment key="before">
                    {fold(`${ticked} done${skipped ? `, ${skipped} not done` : ""}: ${current === 1 ? "step 1" : `steps 1 to ${current}`}`)}
                </React.Fragment>
            );
        }

        const last = Math.min(count - 1, current + AHEAD);

        for (let index = current; index <= last; index++)
            rows.push(row(index));

        if (last < count - 1) {

            const more = count - 1 - last;

            rows.push(
                <React.Fragment key="after">
                    {fold(`${more} more ${more === 1 ? "step" : "steps"}, up to step ${count}`)}
                </React.Fragment>
            );
        }
    }

    const jump = list.steps.map((step, index) => ({ value: index, label: `${index + 1}. ${step.title}` }));

    return (
        <div className="steps-card">
            <div className="steps-card__head">
                <UiIcon name="checklist" size="sm" />
                <span className="steps-card__name">{list.title}</span>
                <span className="steps-card__count">
                    {done.size === count ? `All ${count} done` : `${done.size} of ${count} done`}
                </span>
                {count > 1 && (
                    <Select
                        className="steps-card__jump"
                        size="xs"
                        items={jump}
                        labelKey="label"
                        valueKey="value"
                        sort={false}
                        value={current}
                        onChange={value => open(Number(value))} />
                )}
                {count > AHEAD + 1 && (
                    <Button type="button" size="xs" variant="secondary" fill="ghost" onClick={() => setShowAll(all => !all)}>
                        {showAll ? "Show less" : "Show all"}
                    </Button>
                )}
            </div>
            <Progress className="steps-card__bar" size="xs" value={done.size} max={count} />
            {list.intro && (
                <div className="steps-card__intro">
                    <Markdown expandableDiagrams={false}>{list.intro}</Markdown>
                </div>
            )}
            <ol className="steps-card__list">{rows}</ol>
        </div>
    );
}
