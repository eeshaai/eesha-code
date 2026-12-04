import { describe, expect, it } from "vitest";

import { AcpEventTranslator, AcpSessionUpdate, MAIN_SPEAKER } from "../AcpProvider";
import { AcpSubagents, UNNAMED_SUBAGENT } from "../acpSubagents";
import { claudeCliExtension } from "../claudeCliAcpExtension";
import { kiroV3Extension } from "../kiroV3AcpExtension";

/*
 * Fixtures shaped like what kiro-cli 3.8.2 and claude-agent-acp 0.109.0
 * sent in real runs, cut to the fields that matter here.
 */

const update = (fields: Record<string, unknown>) => fields as unknown as AcpSessionUpdate;

/** Kiro's call that starts a sub agent, and the sub agent's id on it. */
const kiroStart = update({
    sessionUpdate: "tool_call",
    toolCallId: "invoke_subagent_1",
    title: "Sub-agent: general-task-execution",
    status: "pending",
    rawInput: { name: "general-task-execution", prompt: "Read every file" },
    _meta: { kiro: { kind: "agent-subtask", agentSubtaskId: "sub-1" } }
});

const kiroText = (text: string, subtask?: string) => update({
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text },
    ...(subtask ? { _meta: { kiro: { agentSubtaskId: subtask } } } : {})
});

/** Claude's Agent call. Its own id is the id the sub agent's lines carry. */
const claudeStart = (rawInput: unknown = { subagent_type: "Explore", description: "Summarize each file" }) => update({
    sessionUpdate: "tool_call",
    toolCallId: "toolu_agent",
    title: "Agent",
    status: "pending",
    rawInput,
    _meta: { claudeCode: { toolName: "Agent" } }
});

const claudeSubCall = update({
    sessionUpdate: "tool_call",
    toolCallId: "toolu_read",
    title: "Read README.md",
    status: "pending",
    rawInput: { file_path: "README.md" },
    _meta: { claudeCode: { toolName: "Read", parentToolUseId: "toolu_agent" } }
});

describe("AcpSubagents with Kiro's marks", () => {

    it("names the sub agent's text by the name on the call that started it", () => {

        const subagents = new AcpSubagents(kiroV3Extension.subagents);

        subagents.speaker(kiroStart);

        expect(subagents.speaker(kiroText("prices.ts: sums prices.", "sub-1")))
            .toEqual({ id: "sub-1", name: "general-task-execution" });
    });

    it("keeps the starting call, start to end, as the main agent's", () => {

        const subagents = new AcpSubagents(kiroV3Extension.subagents);

        expect(subagents.speaker(kiroStart)).toBeUndefined();

        expect(subagents.speaker(update({
            sessionUpdate: "tool_call_update",
            toolCallId: "invoke_subagent_1",
            status: "completed",
            _meta: { kiro: { agentSubtaskId: "sub-1" } }
        }))).toBeUndefined();

        expect(subagents.startedBy("invoke_subagent_1")).toBe("sub-1");
    });

    it("reads unmarked text as the main agent's", () => {

        const subagents = new AcpSubagents(kiroV3Extension.subagents);

        subagents.speaker(kiroStart);

        expect(subagents.speaker(kiroText("Here's what each file does."))).toBeUndefined();
    });

    it("gives a sub agent it never saw start a plain name", () => {

        const subagents = new AcpSubagents(kiroV3Extension.subagents);

        expect(subagents.speaker(kiroText("hello", "sub-9"))).toEqual({ id: "sub-9", name: UNNAMED_SUBAGENT });
    });
});

describe("AcpSubagents with claude-agent-acp's marks", () => {

    it("names a sub agent's tool call by the kind of sub agent the Agent call started", () => {

        const subagents = new AcpSubagents(claudeCliExtension.subagents);

        expect(subagents.speaker(claudeStart())).toBeUndefined();
        expect(subagents.speaker(claudeSubCall)).toEqual({ id: "toolu_agent", name: "Explore" });
    });

    it("takes the name from a later update when the call's first one had no input yet", () => {

        const subagents = new AcpSubagents(claudeCliExtension.subagents);

        subagents.speaker(claudeStart({}));

        expect(subagents.speaker(claudeSubCall)?.name).toBe(UNNAMED_SUBAGENT);

        subagents.speaker(update({
            sessionUpdate: "tool_call_update",
            toolCallId: "toolu_agent",
            rawInput: { subagent_type: "Explore" },
            _meta: { claudeCode: { toolName: "Agent" } }
        }));

        expect(subagents.speaker(claudeSubCall)?.name).toBe("Explore");
    });

    it("does not take another tool for a sub agent", () => {

        const subagents = new AcpSubagents(claudeCliExtension.subagents);

        subagents.speaker(update({
            sessionUpdate: "tool_call",
            toolCallId: "toolu_bash",
            rawInput: { command: "ls" },
            _meta: { claudeCode: { toolName: "Bash" } }
        }));

        expect(subagents.startedBy("toolu_bash")).toBeUndefined();
    });
});

describe("AcpSubagents without marks", () => {

    it("reads every update as the main agent's", () => {

        const subagents = new AcpSubagents(undefined);

        expect(subagents.speaker(kiroStart)).toBeUndefined();
        expect(subagents.speaker(kiroText("hello", "sub-1"))).toBeUndefined();
    });
});

describe("AcpEventTranslator with a sub agent writing", () => {

    const explore = { id: "toolu_agent", name: "Explore" };

    it("paints each speaker's text on its own, the sub agent's under its name", () => {

        const translator = new AcpEventTranslator(() => 1_000);

        const main = translator.translate(kiroText("main says"));
        const sub = translator.translate(kiroText("sub says"), explore);

        expect(main).toMatchObject({ kind: "delta", text: "main says" });
        expect(main?.agent).toBeUndefined();
        expect(sub).toMatchObject({ kind: "delta", text: "sub says", agent: "Explore" });
    });

    it("settles every speaker's text, in the order each started writing", () => {

        const translator = new AcpEventTranslator(() => 1_000);

        translator.translate(kiroText("sub says"), explore);
        translator.translate(kiroText("main says"));

        expect(translator.settle()).toEqual([
            { name: "agent_message_chunk", raw: undefined, kind: "message", text: "sub says", agent: "Explore" },
            { name: "agent_message_chunk", raw: undefined, kind: "message", text: "main says" }
        ]);
    });

    it("settles one speaker and leaves the other writing", () => {

        const translator = new AcpEventTranslator(() => 1_000);

        translator.translate(kiroText("main says"));
        translator.translate(kiroText("sub says"), explore);

        expect(translator.settle(MAIN_SPEAKER).map(event => event.kind === "message" && event.text)).toEqual(["main says"]);
        expect(translator.settle().map(event => event.kind === "message" && event.text)).toEqual(["sub says"]);
    });

    it("puts the sub agent's name on its tool calls", () => {

        const translator = new AcpEventTranslator();

        expect(translator.translate(claudeSubCall, explore)).toMatchObject({ kind: "tool.start", agent: "Explore" });
        expect(translator.translate(claudeStart())?.agent).toBeUndefined();
    });
});
