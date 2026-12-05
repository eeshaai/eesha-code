import type { AskOption, AskPermission } from "../../models/run";
import type { AgentEvent } from "../AgentSession";

/*
 * Questions for a person: how a provider asks one, and the desk that holds a session's open questions.
 */

/**
 * One question for a person, as a provider hands it to its own session.
 *
 * Shared by Claude's `AskUserQuestion` tool and an ACP agent's
 * `elicitation/create` request: different on the wire, the same to
 * whoever has to answer.
 */
export interface AskRequest {

    prompt: string;

    options?: AskOption[];

    multi?: boolean;

    /** Set when the question is a permission request - see {@link AskPermission}. */
    permission?: AskPermission;

    /** The vendor's own payload, for the event's `raw`. */
    raw: unknown;
}

/** A question in flight: its id, and the answer when it comes. */
export interface PendingAsk {

    askId: string;

    answer: Promise<string>;
}

/** How a provider puts a question to its session and gets back something to wait on. */
export type AskHook = (request: AskRequest) => PendingAsk;

/**
 * What an agent is told when it asks and nobody is watching.
 *
 * One sentence for every provider. It is advice the agent can act on
 * rather than an error: a thrown handler ends the turn, while this lets
 * the run finish on a stated assumption.
 */
export const NOT_INTERACTIVE =
    "No one is watching this session, so the question cannot be answered. Do not ask again. "
    + "Proceed on a reasonable assumption and record it in the document under Assumptions.";

/**
 * The questions one session has open, and the promises they are holding.
 *
 * Every provider that can ask needs this bookkeeping: mint an id, raise
 * the event, hold the promise, settle it by id, and fail the lot when
 * the turn or the session ends. Each session keeps only what differs:
 * whether it is still usable, and what its vendor calls the event.
 */
export class AskDesk {

    private readonly open = new Map<string, { resolve(answer: string): void; reject(error: Error): void }>();

    /**
     * @param emit  The session's own publish - one question is one event.
     * @param newId Injected so a test can pin the ids it asserts on.
     */
    constructor(
        private readonly emit: (event: AgentEvent) => void,
        private readonly newId: () => string = () => globalThis.crypto.randomUUID()
    ) { }

    /** How many questions are still waiting - what makes a session read as working. */
    public get pending(): number {

        return this.open.size;
    }

    /**
     * Raises one question and hands back the wait.
     *
     * `name` is what carried it - our own `ask_user` tool, or ACP's
     * `elicitation/create` - so a log line names the real thing.
     */
    public ask(request: AskRequest, name: string): PendingAsk {

        const askId = this.newId();

        const answer = new Promise<string>((resolve, reject) => {

            this.open.set(askId, { resolve, reject });
        });

        this.emit({
            kind: "ask",
            name,
            raw: request.raw,
            askId,
            prompt: request.prompt,
            ...(request.options?.length ? { options: request.options } : {}),
            ...(request.multi ? { multi: true } : {}),
            ...(request.permission ? { permission: request.permission } : {})
        });

        return { askId, answer };
    }

    /**
     * Settles one question by id.
     *
     * Throws when nothing is waiting on it. Silently dropping the answer
     * would leave a person believing they had replied.
     */
    public respond(askId: string, answer: string): void {

        const pending = this.open.get(askId);

        if (!pending)
            throw new Error(
                `Nothing is waiting on question ${askId} - it was already answered, or the session moved on.`);

        this.open.delete(askId);

        pending.resolve(answer);
    }

    /**
     * Fails every open question - the turn was stopped, or the session
     * ended. Each one also gets an `answer` event naming it, so the log
     * shows the question as closed rather than still waiting.
     */
    public abandon(reason: string): void {

        for (const [askId, pending] of [...this.open]) {

            this.open.delete(askId);

            pending.reject(new Error(reason));

            this.emit({ kind: "answer", name: "abandoned", raw: undefined, askId, text: reason });
        }
    }
}
