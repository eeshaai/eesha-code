import { spawn, spawnSync } from "child_process";
import { StringDecoder } from "string_decoder";

import { logger } from "../logging/logger";
import type { GateCall, GateDecision, PermissionGate } from "../agent/permissions/gate";

/*
 * Hooks: your own shell commands that Eesha Code runs at a set moment -
 * before the agent uses a tool, after a tool call ends, when a turn
 * ends, when the agent asks something. Written only in
 * ~/.eesha/settings.json, under `hooks`. Design: docs/phase-2/1-hooks.md.
 *
 * A hook gets one line of JSON on its input, and the server's environment
 * without the names `env.denied` in settings.json lists - the same rule
 * the agents and every other command get. Before a tool call, exit
 * code 2 blocks the call and its error output is the reason. Any other
 * code but 0, a crash or a timeout is a failed hook, and before a tool
 * call that blocks the call too: a broken rule must not let everything
 * through. At every other moment nothing waits for the hook, and how it
 * ended only goes to the log.
 */

/** When a hook runs. */
export const HOOK_MOMENTS = ["beforeTool", "turnEnd", "asked", "afterTool"] as const;

export type HookMoment = typeof HOOK_MOMENTS[number];

/** The two moments of a tool call. Only their hooks can take `what`. */
export type ToolMoment = Extract<HookMoment, "beforeTool" | "afterTool">;

/** The kinds of tool call a `beforeTool` or `afterTool` hook can ask for - every kind but the agent's own housekeeping. */
export const HOOK_KINDS = ["command", "edit", "read", "mcp", "web", "tool", "unknown"] as const;

export type HookKind = typeof HOOK_KINDS[number];

/** One hook, as settings.json writes it, checked. */
export interface HookSetting {

    on: HookMoment;

    /** The command, run through the system shell in the session's working folder. */
    run: string;

    /** `beforeTool` and `afterTool` only: the kinds of call that start it. Unset: every kind. */
    what?: HookKind[];

    /** Seconds before it is stopped and counts as failed. */
    timeout: number;
}

/** How long a hook may take when settings.json says nothing. */
export const DEFAULT_HOOK_SECONDS = 30;

/** The longest `timeout` a hook may ask for. */
export const MOST_HOOK_SECONDS = 600;

/**
 * How long a runtime that runs our first check under its own time limit
 * (Claude's hook) is told to wait for it. Far more than any list of
 * hooks takes, so the runtime never gives up first and lets a call
 * through that a hook was about to block.
 */
export const HOOKS_WAIT_SECONDS = 24 * 60 * 60;

/** The `hooks` list of one settings file, checked. Loud on anything wrong, like the rest of that file. */
export function hooksOf(value: unknown, source: string): HookSetting[] {

    if (!Array.isArray(value))
        throw new Error(`'${source}': 'hooks' must be a list.`);

    return value.map((entry, index) => {

        const at = `'hooks[${index}]'`;

        if (!entry || typeof entry !== "object" || Array.isArray(entry))
            throw new Error(`'${source}': ${at} must be an object with 'on' and 'run'.`);

        const { on, run, what, timeout, ...rest } = entry as Record<string, unknown>;

        const unknown = Object.keys(rest);

        if (unknown.length)
            throw new Error(`'${source}': ${at} has an unknown key '${unknown[0]}'. Valid keys: on, run, what, timeout.`);

        if (typeof on !== "string" || !(HOOK_MOMENTS as readonly string[]).includes(on))
            throw new Error(`'${source}': ${at}.on must be one of ${HOOK_MOMENTS.join(", ")}.`);

        if (typeof run !== "string" || !run.trim())
            throw new Error(`'${source}': ${at}.run must be the command to run.`);

        const hook: HookSetting = { on: on as HookMoment, run, timeout: DEFAULT_HOOK_SECONDS };

        if (what !== undefined) {

            if (on !== "beforeTool" && on !== "afterTool")
                throw new Error(`'${source}': ${at}.what is only for 'beforeTool' and 'afterTool' hooks.`);

            if (!Array.isArray(what) || !what.length || what.some(kind => typeof kind !== "string" || !(HOOK_KINDS as readonly string[]).includes(kind)))
                throw new Error(`'${source}': ${at}.what must be a list of: ${HOOK_KINDS.join(", ")}.`);

            hook.what = what as HookKind[];
        }

        if (timeout !== undefined) {

            if (typeof timeout !== "number" || !Number.isFinite(timeout) || timeout <= 0 || timeout > MOST_HOOK_SECONDS)
                throw new Error(`'${source}': ${at}.timeout must be a number of seconds, more than 0 and at most ${MOST_HOOK_SECONDS}.`);

            hook.timeout = timeout;
        }

        return hook;
    });
}

/**
 * Where a hook's event happened: the top part of the JSON every hook
 * gets, and the folder and environment the hook starts with.
 */
export interface HookPlace {

    chatId: string;

    title?: string;

    /** The workspace's name, when the chat has one. */
    workspace?: string;

    /** The session's working folder. The hook runs there. */
    folder: string;

    /** The runtime's id: `claude`, `ghcp`, `kiro-cli`, ... */
    runtime: string;

    /**
     * The environment the hook starts with, read at each start - the
     * server gives its own without the names settings.json denies. A
     * throw counts as a hook that could not start. Not sent to the hook.
     */
    env: () => Record<string, string>;
}

/** How one hook run ended. */
export type HookEnd =
    | { kind: "ok" }
    | { kind: "blocked"; reason: string }
    | { kind: "failed"; why: string };

/** How much of a hook's output is kept. */
const KEEP_CHARS = 2000;

/** What starts a hook's process. Injected by tests. */
export type HookSpawn = typeof spawn;

/**
 * Runs one hook with `input` as one line of JSON on its input, in
 * `folder`, with the environment `env` gives. Never throws: a hook that
 * cannot start, or whose environment cannot be read, counts as failed.
 */
export function runHook(hook: HookSetting, input: object, folder: string, env: () => Record<string, string>, start: HookSpawn = spawn): Promise<HookEnd> {

    return new Promise<HookEnd>(resolve => {

        let done = false;
        let timer: NodeJS.Timeout | undefined;

        let out = "";
        let err = "";

        const finish = (end: HookEnd): void => {

            if (done)
                return;

            done = true;

            if (timer)
                clearTimeout(timer);

            const said = out.trim();

            if (said)
                logger.info(`Eesha Code: hook '${hook.run}' printed: ${said}`);

            resolve(end);
        };

        let child: ReturnType<typeof spawn>;

        try {

            child = start(hook.run, {
                cwd: folder,
                env: env(),
                shell: true,
                stdio: ["pipe", "pipe", "pipe"],
                windowsHide: true,
                // Its own process group, so a timeout stops what it started too.
                detached: process.platform !== "win32"
            });

        } catch (error) {

            finish({ kind: "failed", why: `it could not start: ${(error as Error).message}` });
            return;
        }

        const keep = (stream: NodeJS.ReadableStream | null, add: (text: string) => void): void => {

            const decoder = new StringDecoder("utf8");

            stream?.on("data", (chunk: Buffer) => add(decoder.write(chunk)));
        };

        keep(child.stdout, text => { if (out.length < KEEP_CHARS) out = (out + text).slice(0, KEEP_CHARS); });
        keep(child.stderr, text => { if (err.length < KEEP_CHARS) err = (err + text).slice(0, KEEP_CHARS); });

        timer = setTimeout(() => {

            stopTree(child);
            finish({ kind: "failed", why: `it took longer than ${hook.timeout} seconds` });

        }, hook.timeout * 1000);

        child.on("error", error => finish({ kind: "failed", why: `it could not start: ${error.message}` }));

        child.on("close", code => {

            const said = err.trim();

            if (code === 0)
                finish({ kind: "ok" });
            else if (code === 2)
                finish({ kind: "blocked", reason: said });
            else
                finish({ kind: "failed", why: `it ended with exit code ${code ?? "none"}${said ? `: ${said}` : ""}` });
        });

        // A hook that never reads its input and ends at once closes the
        // pipe under the write - not an error of the hook's.
        child.stdin?.on("error", () => undefined);
        child.stdin?.end(`${JSON.stringify(input)}\n`);
    });
}

/** Stops the shell and everything it started. */
function stopTree(child: ReturnType<typeof spawn>): void {

    if (child.exitCode !== null || child.pid === undefined)
        return;

    if (process.platform === "win32") {

        spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
        return;
    }

    try {

        process.kill(-child.pid, "SIGTERM");

    } catch {

        child.kill("SIGTERM");
    }
}

/**
 * Whether a hook of moment `on` wakes for this call: the hook is of that
 * moment, and the call is a kind it asked for. The agent's own
 * housekeeping never wakes one.
 */
export function wakes(hook: HookSetting, call: GateCall, on: ToolMoment = "beforeTool"): boolean {

    if (hook.on !== on || call.what === "housekeeping")
        return false;

    return !hook.what || hook.what.includes(call.what);
}

/** The `tool` part of a `beforeTool` or `afterTool` hook's input: the same shape on every runtime. */
export function toolOf(call: GateCall): Record<string, unknown> {

    return {
        name: call.tool,
        what: call.what,
        command: call.command ?? null,
        paths: call.paths ?? [],
        server: call.server ?? null,
        mcpTool: call.mcpTool ?? null,
        url: call.url ?? null,
        search: call.search ?? null
    };
}

/** The top part of every hook's input. */
function placeOf(on: HookMoment, place: HookPlace): Record<string, unknown> {

    return {
        on,
        chatId: place.chatId,
        title: place.title ?? null,
        workspace: place.workspace ?? null,
        folder: place.folder,
        runtime: place.runtime
    };
}

/**
 * The `beforeTool` hooks for one call, one after another in the order
 * written. The first block or failure stops the rest and refuses the
 * call. Undefined when every hook said go on - the permission check
 * still decides then.
 */
export async function beforeTool(
    hooks: readonly HookSetting[],
    call: GateCall,
    place: HookPlace,
    start?: HookSpawn
): Promise<Extract<GateDecision, { verdict: "deny" }> | undefined> {

    for (const hook of hooks) {

        if (!wakes(hook, call))
            continue;

        const end = await runHook(hook, { ...placeOf("beforeTool", place), tool: toolOf(call) }, place.folder, place.env, start);

        if (end.kind === "blocked") {

            const reason = end.reason || `the hook '${hook.run}' said no`;

            logger.info(`Eesha Code: a hook blocked ${call.tool} in session ${place.chatId}: ${reason}`);

            return { verdict: "deny", reason: `A hook blocked this: ${reason}`, note: `Blocked by hook: ${firstLine(reason)}` };
        }

        if (end.kind === "failed") {

            const why = `'${hook.run}' failed: ${end.why}`;

            logger.warning(`Eesha Code: hook ${why}. ${call.tool} in session ${place.chatId} was blocked.`);

            return { verdict: "deny", reason: `A hook failed, so this was blocked. The hook ${why}`, note: `Hook failed: ${firstLine(why)}` };
        }
    }

    return undefined;
}

/**
 * The hooks of a moment nothing waits for (`turnEnd`, `asked`). Each
 * starts now; how it ends only goes to the log.
 */
export function runLater(
    hooks: readonly HookSetting[],
    on: Exclude<HookMoment, ToolMoment>,
    place: HookPlace,
    extra: Record<string, unknown>,
    start?: HookSpawn
): Promise<void> {

    return runAll(hooks.filter(hook => hook.on === on), on, { ...placeOf(on, place), ...extra }, place, start);
}

/**
 * The `afterTool` hooks for one call whose result came in. They all
 * start side by side, on the next round of the event loop, so starting
 * them never holds up the runtime's events. Nothing waits for them and
 * they cannot block or change anything: how each ends, exit code 2
 * included, only goes to the log. The promise never fails - it is there
 * for tests to wait on.
 */
export function afterTool(
    hooks: readonly HookSetting[],
    call: GateCall,
    place: HookPlace,
    outcome: "done" | "failed",
    start?: HookSpawn
): Promise<void> {

    return new Promise<void>(resolve => setImmediate(resolve))
        .then(() => runAll(
            hooks.filter(hook => wakes(hook, call, "afterTool")),
            "afterTool",
            { ...placeOf("afterTool", place), tool: toolOf(call), outcome },
            place,
            start))
        .catch(error => logger.warning(`Eesha Code: the afterTool hooks for ${call.tool} could not start: ${(error as Error).message}`));
}

/**
 * The `beforeTool` and `afterTool` parts of one session's permission
 * check. `list` and `place` are read on every call, so a change on the
 * settings page, or a new chat title, holds at once.
 */
export function toolHooks(
    list: () => readonly HookSetting[],
    place: () => HookPlace
): Required<Pick<PermissionGate, "beforeTool" | "afterTool">> {

    return {
        beforeTool: call => beforeTool(list(), call, place()),
        afterTool: (call, outcome) => void afterTool(list(), call, place(), outcome)
    };
}

/** Starts every hook in `hooks` with the same input, and logs how each ended. Never fails. */
function runAll(hooks: readonly HookSetting[], on: HookMoment, input: object, place: HookPlace, start?: HookSpawn): Promise<void> {

    const runs = hooks.map(hook => runHook(hook, input, place.folder, place.env, start)
        .then(end => {

            if (end.kind === "failed")
                logger.warning(`Eesha Code: ${on} hook '${hook.run}' failed: ${end.why}.`);
            else if (end.kind === "blocked")
                logger.info(`Eesha Code: ${on} hook '${hook.run}' ended with exit code 2. Nothing is blocked at ${on}.`);
        })
        .catch(error => logger.warning(`Eesha Code: ${on} hook '${hook.run}' failed: ${(error as Error).message}.`)));

    return Promise.all(runs).then(() => undefined);
}

function firstLine(text: string): string {

    const line = text.split(/\r?\n/)[0].trim();

    return line.length > 200 ? `${line.slice(0, 199)}…` : line;
}
