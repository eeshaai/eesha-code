import type { AcpSessionUpdate } from "./AcpProvider";

/**
 * How a runtime marks the lines its sub agents send.
 *
 * Kiro and claude-agent-acp send a sub agent's text and tool calls in
 * the main session, with a mark on each line that names the sub agent.
 * Each runtime's ACP extension says how to read its mark - see
 * `AcpExtension.subagents`. A runtime without one has every line read
 * as the main agent's.
 */
export interface AcpSubagentMarks {

    /** The id of the sub agent that sent this update. Undefined when the main agent sent it. */
    from(update: AcpSessionUpdate): string | undefined;

    /**
     * Set when this update is about the call that starts a sub agent: the
     * id the sub agent's lines will carry, and its name when the update
     * says it. The call itself stays a line of whoever made the call.
     */
    started(update: AcpSessionUpdate): { id: string; name?: string } | undefined;
}

/** Who sent an update: a sub agent's id, and the name the chat shows above its lines. */
export interface AcpSpeaker {

    id: string;

    name: string;
}

/** The name shown for a sub agent when no update said its name. */
export const UNNAMED_SUBAGENT = "sub-agent";

/**
 * Which sub agent sent each update of one session.
 *
 * Remembers each sub agent's name and the call that started it. The name
 * comes on the starting call, and the sub agent's own lines carry only
 * its id. Kiro also puts the new sub agent's id on the starting call
 * itself, so the calls this class saw start a sub agent are kept as the
 * lines of whoever made them.
 */
export class AcpSubagents {

    /** Each sub agent's name, by its id. */
    private readonly names = new Map<string, string>();

    /** The sub agent each starting call started, by the call's id. */
    private readonly starts = new Map<string, string>();

    /** @param marks How the runtime marks its sub agents' lines. None: every line is the main agent's. */
    constructor(private readonly marks?: AcpSubagentMarks) { }

    /** Who sent this update. Undefined when the main agent did. */
    speaker(update: AcpSessionUpdate): AcpSpeaker | undefined {

        if (!this.marks)
            return undefined;

        const callId = update.toolCallId ?? "";
        const started = this.marks.started(update);

        if (started) {

            if (started.name)
                this.names.set(started.id, started.name);

            if (callId)
                this.starts.set(callId, started.id);
        }

        const id = this.marks.from(update);

        if (!id || id === this.startedBy(callId))
            return undefined;

        return { id, name: this.names.get(id) ?? UNNAMED_SUBAGENT };
    }

    /** The sub agent a call started, by the call's id. Undefined for any other call. */
    startedBy(callId: string | undefined): string | undefined {

        return callId ? this.starts.get(callId) : undefined;
    }
}
