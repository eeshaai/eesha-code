import { needsLabel } from "../waveLayout";
import { STATE_WORD, plain, usePeek, type WaveInfo } from "./shared";

/**
 * A wave number written anywhere in the graph - "after wave 0",
 * "waits for wave 1". A pointer resting on it opens a card listing the
 * wave's tasks, the same card a requirement citation opens in a
 * document; a click scrolls to the wave and lights it.
 */
export function WaveRef({ info, go }: { info: WaveInfo | undefined; go(wave: number): void }) {

    const { peek, host, card, rest, leave, cancelClose } = usePeek<HTMLButtonElement>();

    if (!info)
        return null;

    const ticked = info.tasks.filter(task => task.state === "done").length;

    return (
        <>
            <button
                ref={host}
                type="button"
                className="sdd-ref sdd-waves__ref"
                aria-label={`Wave ${info.id}: ${info.tasks.map(task => `${task.id} ${plain(task.text)}`).join(", ")}`}
                onMouseEnter={rest}
                onMouseLeave={leave}
                onFocus={rest}
                onBlur={leave}
                onClick={() => { leave(); go(info.id); }}>
                {info.id}
            </button>

            {peek && (
                <span
                    ref={card}
                    className="sdd-peek"
                    role="tooltip"
                    style={{ left: peek.left, top: peek.top, bottom: peek.bottom }}
                    onMouseEnter={cancelClose}
                    onMouseLeave={leave}>

                    <span className="sdd-peek__head">
                        <span className="sdd-peek__id">Wave {info.id}</span>
                        {needsLabel(info.needs)} · {ticked} of {info.tasks.length} done
                    </span>

                    {info.tasks.map(task => (
                        <span className="sdd-peek__item" key={task.id}>
                            <span className="sdd-peek__head">
                                <span className="sdd-peek__id">{task.id}</span>
                                {STATE_WORD[task.state]}
                            </span>
                            <span className="sdd-peek__text">{plain(task.text)}</span>
                        </span>
                    ))}

                    <span className="sdd-peek__hint">Click to go to wave {info.id}</span>
                </span>
            )}
        </>
    );
}
