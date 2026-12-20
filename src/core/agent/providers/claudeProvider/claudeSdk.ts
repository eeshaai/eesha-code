import type { SDKMessage, createSdkMcpServer, deleteSession, getSessionInfo, query, tool } from "@anthropic-ai/claude-agent-sdk";

import { getLogger } from "../../../logging/logger";
import { importClaudeSdk } from "./sdkDownload";

/*
 * The Claude agent SDK: loading it, the shapes this code uses from it, and asking it whether a session can resume.
 */

/**
 * Whether a conversation can be picked back up.
 *
 * The SDK keeps transcripts under `~/.claude/projects`, but an id can
 * outlive its transcript (cleared, folder moved, session deleted), and
 * `resume` pointed at nothing is a failed turn rather than a fresh
 * start. `getSessionInfo` reads the file and answers `undefined` when
 * there is nothing to read.
 *
 * It also answers `undefined` for a sidechain session and for one with
 * no summary yet. Both are treated as "no", which costs a cold start.
 * Wrong in the safe direction.
 *
 * A lookup that throws is a different fact from one that answers
 * "nothing here": the transcript may still exist, the check just did
 * not manage to say so. Retried a couple of times before giving up,
 * and the reason travels back either way - `ai@1` fails the run on a
 * missed resume rather than starting cold behind the person's back, and
 * "the transcript is gone" is not the same refusal as "the lookup kept
 * failing".
 */
export async function resumable(
    getSessionInfo: ClaudeSdk["getSessionInfo"],
    id: string,
    cwd: string,
    log: (text: string, stream?: "stdout" | "stderr" | "system") => void
): Promise<{ resumed: true } | { resumed: false; reason: string }> {

    for (let attempt = 0; attempt <= RESUMABLE_RETRIES; attempt++) {

        try {

            if (await getSessionInfo(id, { dir: cwd }))
                return { resumed: true };

            const reason = `no transcript for session ${id} under ${cwd}`;

            log(`${reason}, so this starts a new conversation rather than carrying that one on.`, "system");

            return { resumed: false, reason };

        } catch (error) {

            const detail = error instanceof Error ? error.message : String(error);

            if (attempt < RESUMABLE_RETRIES) {

                log(`Could not look up session ${id}: ${detail}. Trying again.`, "system");

                await new Promise(resolve => setTimeout(resolve, RESUMABLE_RETRY_DELAY_MS));

                continue;
            }

            const reason = `the lookup for session ${id} failed: ${detail}`;

            log(`${reason}. Starting a new conversation.`, "system");

            return { resumed: false, reason };
        }
    }

    // Unreachable - the loop always returns. TypeScript cannot see that
    // from a `for` bound by a runtime constant.
    return { resumed: false, reason: "the lookup did not complete" };
}

/** Extra attempts a lookup that threw gets before it is treated as "cannot tell". */
export const RESUMABLE_RETRIES = 2;

/** The pause between those attempts - short, because this blocks starting the turn at all. */
export const RESUMABLE_RETRY_DELAY_MS = 500;

/**
 * The SDK, loaded on first use. Cached so a second session does not
 * load the module twice.
 *
 * The cast is the one place the module's shape is asserted rather than
 * checked: `import()` of a package esbuild leaves external can only be
 * typed by hand. {@link ClaudeSdk} is built from the SDK's own exports,
 * so a rename on the vendor's side still fails the build.
 */
export let sdk: Promise<ClaudeSdk> | undefined;

export function loadSdk(): Promise<ClaudeSdk> {

    // In the built package the first load downloads the SDK (see sdkDownload.ts).
    // A failed load is forgotten, so the next session tries again.
    return sdk ??= (importClaudeSdk(text => sdkLog.info(text)) as Promise<ClaudeSdk>).catch(error => {

        sdk = undefined;

        throw error;
    });
}

const sdkLog = getLogger("ClaudeSdk");

/**
 * The exports this file uses, as `typeof` the real functions so an
 * export the SDK renames or drops fails the `import type` above at
 * build time instead of as `undefined is not a function` at run time.
 */
export interface ClaudeSdk {

    query: typeof query;

    deleteSession: typeof deleteSession;

    /** An MCP server that runs in this process. How `ask_user` reaches the model; see `askTool`. */
    createSdkMcpServer: typeof createSdkMcpServer;

    /** One tool of such a server. `inputSchema` is a zod raw shape; see `askToolShape`. */
    tool: typeof tool;

    /** One session's metadata off disk, or `undefined`. See {@link resumable}. */
    getSessionInfo: typeof getSessionInfo;
}

export type DeleteSession = ClaudeSdk["deleteSession"];

/**
 * One content block of a user message, which is where `tool_result`
 * arrives. `content` is `string | block[]`, so the string case is
 * excluded here and guarded at the one place that iterates it.
 */
export type SdkUserBlock = Exclude<Extract<SDKMessage, { type: "user" }>["message"]["content"], string>[number];

/** A tool's answer to a call, the only user block this file reads. */
export type SdkToolResult = Extract<SdkUserBlock, { type: "tool_result" }>;

/**
 * One member of the SDK's message union, by its `type`. The handlers
 * take these rather than the whole union so `switch (message.subtype)`
 * can narrow; `subtype` is not a field every member carries.
 */
export type Sdk<T extends SDKMessage["type"]> = Extract<SDKMessage, { type: T }>;
