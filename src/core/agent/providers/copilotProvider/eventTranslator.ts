import type { GateCall } from "../../permissions";

import type { Spend } from "../../../models/run";
import { asText } from "../describe";
import { AgentEvent, DELTA_INTERVAL_MS, DeltaChannel } from "../../AgentSession";
import { LiveOutput } from "../../liveOutput";
import { translate } from "./eventTranslator/translate";

/*
 * Turning the Copilot SDK's events into Eesha events.
 */

/** `1.25 credits`, `3 premium requests` - a charge as a log would print it. */
export function describeSpend(spend: Spend): string {

    const amount = Number.isInteger(spend.amount) ? String(spend.amount) : spend.amount.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");

    return `${amount} ${spend.unit}`;
}

export interface SdkEvent {

    type: string;

    data?: Record<string, unknown>;

    /**
     * Which delegated agent an event was bridged up from. Absent on the
     * main agent's own events - the SDK documents exactly that - which
     * makes its absence the test for "this is the conversation itself
     * speaking".
     */
    agentId?: string;
}

/**
 * The CLI's event stream in the engine's terms.
 *
 * A class because two of the SDK's events cannot be read on their own.
 * A `tool.execution_complete` names no tool - only the call id that the
 * matching `tool.execution_start` carried - so a stateless translation
 * can report that *a* tool finished and never which one. And every
 * event bridged up from a sub-agent identifies it by an opaque instance
 * id, whose human name was announced once, in `subagent.started`. So
 * the calls in flight and the agents that are running are remembered
 * here.
 *
 * Everything unrecognised still becomes `other` with `raw` intact.
 */
export class CopilotEventTranslator {

    /**
     * Tool calls in flight, by the SDK's call id - the name the
     * completion event does not carry, and the clock it is measured
     * against. Entries go as the calls complete; one that never
     * completes (an aborted turn) leaks a small string, and the map
     * dies with the session.
     *
     * `silent` marks a call with no `tool.start`/`tool.end` pair at all
     * - the agent asking a person, which has the `ask` event and its
     * own card. Recorded even so, so the completion is recognised as
     * that question's and dropped too.
     *
     * `todos` is the input of an `update_todo` call, also silent: its
     * result becomes the plan, not a tool row.
     *
     * `name` and `args` are the call as the agent sent it, for the
     * person's `afterTool` hooks when it completes.
     */
    readonly calls = new Map<string, { tool: string; started: number; silent?: boolean; todos?: unknown; name?: string; args?: unknown }>();

    /**
     * Sub-agent display names, under every id an event might reference
     * them by.
     *
     * Two keys per agent because the SDK offers no single one
     * documented to be present on both ends: `subagent.started` may
     * carry the new agent's instance id at the event level, and it
     * always carries the `toolCallId` of the call that spawned it -
     * which is what a bridged event's `parentToolCallId` points back
     * to. Registering both means attribution works either way.
     */
    readonly agents = new Map<string, string>();

    /**
     * The text each speaker has streamed so far this message, per
     * channel - what a `delta` event carries.
     *
     * Keyed by speaker as well as channel because a sub-agent streams
     * at the same time as the agent that hired it, and one shared
     * buffer would splice two people's sentences together.
     */
    readonly streamed = new Map<string, string>();

    /** When each buffer last published - see {@link DELTA_INTERVAL_MS}. */
    private readonly lastDelta = new Map<string, number>();

    /** What running calls printed so far - see {@link printing}. */
    readonly live = new LiveOutput(() => this.now());

    /**
     * @param now Injected so a test can pin the throttle rather than
     *            wait out real milliseconds.
     */
    constructor(
        private readonly now: () => number = () => Date.now(),

        /** Leave premium requests out of every charge - see {@link copilotCharge}. */
        readonly hidePremiumRequests = false,

        /**
         * Told each call that ends with a `tool.end`, as the agent sent
         * it - for the person's `afterTool` hooks. A completion whose
         * start was never seen is not told.
         */
        readonly ended?: (call: GateCall, outcome: "done" | "failed") => void
    ) { }

    /** See translate in eventTranslator/translate.ts. */
    public translate(event: SdkEvent): AgentEvent {
        return translate(this, event);
    }

    /**
     * A lifecycle notice, which is *about* a sub-agent rather than
     * *from* one - so it carries no attribution.
     *
     * The `subagent.*` events are tagged with the instance id of the
     * agent they concern, which is the same field a bridged event uses
     * to say who is speaking. Through {@link common} they would come out
     * as "[Explore] Sub-agent Explore started", which reads as the agent
     * announcing its own start.
     */
    about(event: SdkEvent, text: string): AgentEvent {

        return { name: event.type, raw: event, kind: "notice", text };
    }

    /**
     * One streaming chunk as a `delta` carrying everything this speaker
     * has said so far on this channel.
     *
     * The SDK sends the piece that just arrived (`deltaContent`) and a
     * painter wants the whole of it, so the accumulation lives here -
     * a consumer that missed one chunk would otherwise stay permanently
     * a few words short. Published at most every
     * {@link DELTA_INTERVAL_MS}; a throttled chunk is dropped rather
     * than queued, because the next delta carries it anyway.
     *
     * `other` is the "nothing to say" answer: every consumer already
     * drops it, which is what the SDK's own delta events become.
     */
    painting(event: SdkEvent, channel: DeltaChannel): AgentEvent {

        const piece = asText(event.data?.deltaContent);

        if (!piece)
            return { ...this.common(event), kind: "other" };

        const key = this.bufferKey(event, channel);
        const text = (this.streamed.get(key) ?? "") + piece;

        this.streamed.set(key, text);

        const now = this.now();

        if (now - (this.lastDelta.get(key) ?? 0) < DELTA_INTERVAL_MS)
            return { ...this.common(event), kind: "other" };

        this.lastDelta.set(key, now);

        return { ...this.common(event), kind: "delta", channel, text };
    }

    /**
     * One chunk of a running tool's output as a `tool.output` event
     * carrying everything that call has printed so far.
     *
     * The CLI sends only the piece that just arrived. `LiveOutput`
     * joins the pieces, keeps the newest part and shows it at most ten
     * times a second - the same as every runtime's live output.
     *
     * `other` is the "nothing to say" answer, which every consumer
     * already drops: a chunk that is empty, a call with no id to attach
     * it to, and a throttled chunk all take it.
     */
    printing(event: SdkEvent, data: Record<string, unknown>): AgentEvent {

        const callId = asText(data.toolCallId);
        const piece = asText(data.partialOutput);

        if (!piece || !callId)
            return { ...this.common(event), kind: "other" };

        // Not published: the question the agent asked is drawn as a
        // card, and its own tool call has no row for output to sit in.
        const call = this.calls.get(callId);

        if (call?.silent)
            return { ...this.common(event), kind: "other" };

        const text = this.live.print(callId, piece, "append");

        if (!text)
            return { ...this.common(event), kind: "other" };

        const linesCut = this.live.linesCut(callId);

        return {
            ...this.common(event),
            kind: "tool.output",
            callId,
            text,
            ...(linesCut !== undefined ? { linesCut } : {}),
            ...(call?.tool ? { tool: call.tool } : {})
        };
    }

    /** One speaker's buffer for one channel - see {@link streamed}. */
    bufferKey(event: SdkEvent, channel: DeltaChannel): string {

        return `${event.agentId ?? ""}|${channel}`;
    }

    /** The fields every translated event carries, attribution included. */
    common(event: SdkEvent): { name: string; raw: unknown; agent?: string } {

        const agent = this.attribution(event);

        return agent
            ? { name: event.type, raw: event, agent }
            : { name: event.type, raw: event };
    }

    /**
     * Whose event this is.
     *
     * An id with no registered name still produces one: a bridged event
     * from an agent whose `subagent.started` was missed is still not the
     * main agent talking, and saying so with a short id beats silently
     * crediting it to the conversation - which is the exact confusion
     * this field exists to end.
     */
    private attribution(event: SdkEvent): string | undefined {

        if (!event.agentId)
            return undefined;

        const parent = (event.data as { parentToolCallId?: string } | undefined)?.parentToolCallId;

        return this.agents.get(event.agentId)
            ?? (parent ? this.agents.get(parent) : undefined)
            ?? `sub-agent ${event.agentId.slice(0, 8)}`;
    }

    /** A finished sub-agent is never referenced again; its names go with it. */
    forget(event: SdkEvent, data: Record<string, unknown>): void {

        for (const key of [event.agentId, asText(data.toolCallId)])
            if (key)
                this.agents.delete(key);
    }
}
