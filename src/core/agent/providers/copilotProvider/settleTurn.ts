import type { SdkEvent } from "./eventTranslator";

/*
 * Waiting for a Copilot turn to settle: idle, drained, or timed out.
 */

/**
 * The slice of the SDK session {@link settleTurn} reads. A structural
 * type rather than `CopilotSession` so the tests can hand in a plain
 * object without loading the CLI.
 */
export interface SettleableSession {

    on(handler: (event: SdkEvent) => void): () => void;

    rpc: {

        tasks: { waitForPending(): Promise<unknown> };

        metadata: { activity(): Promise<{ hasActiveWork: boolean }> };
    };
}

/**
 * Sends one message and resolves when the turn has *really* finished.
 *
 * The SDK's `sendAndWait` resolves on the first `session.idle` event,
 * unconditionally. Copilot delegates work to sub-agents on its own (the
 * CLI ships built-in `task`/`explore` agents), and those can outlive
 * the main agent's turn: a bridged sub-agent idle, or an idle emitted
 * while a background agent or shell is still running, would end that
 * wait with work still in flight - and the engine would mark the task
 * complete.
 *
 * So events are treated as hints and the runtime is asked for the
 * truth: after the main agent's own idle, `tasks.waitForPending()`
 * drains background agents, shells, and the follow-up turns their
 * completions schedule, and `metadata.activity()` then confirms nothing
 * is running. If something still is, the loop goes back to waiting -
 * every completion emits another idle or a `background_tasks_changed`,
 * so there is always a wake-up coming.
 *
 * Both RPCs are marked experimental in SDK 1.0.11. If a future SDK
 * moves them, the catch below degrades to trusting the idle event.
 *
 * Exported so the tests can reach it; nothing here touches the CLI.
 */
export async function settleTurn(
    session: SettleableSession,
    send: () => Promise<unknown>,
    timeoutMs: number | null
): Promise<void> {

    // `null` is no deadline at all - see `AgentSession.sendAndWait`.
    const deadline = timeoutMs === null ? undefined : Date.now() + timeoutMs;

    // The first idle must not be missable, so the subscription exists
    // before the prompt does. `idleSeen` never resets: after the first
    // idle the drain check owns the question "is work still running",
    // and events only decide *when* to ask it again.
    let idleSeen = false;

    // One pending wake-up, consumed by `nextSignal`. Distinct from
    // `idleSeen`, which is a level, not an edge: were the level the
    // signal, every iteration after the first idle would resolve
    // instantly and the loop would spin on the drain check.
    let signalled = false;

    let failure: Error | undefined;

    let wake: (() => void) | undefined;

    const unsubscribe = session.on(event => {

        switch (event.type) {

            case "session.idle":
            case "session.error":

                // A sub-agent's idle or error is the main agent's tool
                // call working itself out, not the turn ending - same
                // rule as `publish`.
                if (event.agentId)
                    return;

                if (event.type === "session.idle")
                    idleSeen = true;

                else {

                    failure = new Error(
                        typeof event.data?.message === "string"
                            ? event.data.message
                            : "The session reported an error.");

                    if (typeof event.data?.stack === "string")
                        failure.stack = event.data.stack;
                }

                break;

            // A background agent or shell finishing does not emit a new
            // idle when no follow-up turn runs - without this wake the
            // loop would sit out the whole backstop timeout on a
            // session that finished long ago.
            case "session.background_tasks_changed":

                break;

            default:

                return;
        }

        signalled = true;
        wake?.();
    });

    const nextSignal = (): Promise<void> => new Promise((resolve, reject) => {

        // An event that arrived while the drain check ran is not lost -
        // it was recorded, and is consumed here instead of waited for.
        if (signalled || failure) {

            signalled = false;
            resolve();
            return;
        }

        const remaining = deadline === undefined ? undefined : deadline - Date.now();

        if (remaining !== undefined && remaining <= 0) {

            reject(settleTimeout(timeoutMs!));
            return;
        }

        const timer = remaining === undefined
            ? undefined
            : setTimeout(() => {

                wake = undefined;
                reject(settleTimeout(timeoutMs!));

            }, remaining);

        wake = () => {

            if (timer !== undefined)
                clearTimeout(timer);
            wake = undefined;
            signalled = false;
            resolve();
        };
    });

    try {

        await send();

        for (; ;) {

            await nextSignal();

            if (failure)
                throw failure;

            // A background-task wake can land before the first idle;
            // the activity check would race the turn spinning up, so
            // nothing is asked until the main agent has yielded once.
            if (!idleSeen)
                continue;

            if (await drained(session))
                return;
        }

    } finally {

        unsubscribe();
    }
}

/** Whether the runtime is fully quiet - no turn, no background agents, no shells. */
export async function drained(session: SettleableSession): Promise<boolean> {

    try {

        await session.rpc.tasks.waitForPending();

        return !(await session.rpc.metadata.activity()).hasActiveWork;

    } catch {

        // The experimental RPC surface is gone or broken; the idle
        // event that got us here is the best remaining signal.
        return true;
    }
}

export function settleTimeout(timeoutMs: number): Error {

    return new Error(`Timeout after ${timeoutMs}ms waiting for the session to settle`);
}
