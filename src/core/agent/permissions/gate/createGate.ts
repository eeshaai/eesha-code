import * as os from "os";
import * as path from "path";
import { logger } from "../../../logging/logger";
import { AnswerScope, LEVEL_NAMES, PermissionCard, PermissionLevel, RememberChoice, SavedAnswer, SCOPE_NAMES, readAnswer } from "../../../models/permissionCard";
import { createJail, type PathJail } from "../../providers/pathJail";
import { samePath } from "../answers";
import { cdTarget, cleanCommand, commandChoices, commandMatches, onlyReads, pathsNamedIn } from "../command";
import { folderChoices, protectedReason, secretPlaceReason } from "../protectedPaths";
import { ANY_FILE, WEB_SEARCH, agentName, fileMatches, isUnder, relativeShown, siteOf, slashes, urlMatches, type GateAnswer, type GateCall, type GateDecision, type GateOptions, type PermissionGate } from "../gate";

/*
 * Making the permission check for one session: levels, saved answers, cards and notices.
 */

/** The note on a row a level let through without asking. */
export const READ_NOTE = "ran without asking: a read inside the chat's folders";

/** The note on a row that only touched the session's artifacts folder. */
export const FREE_NOTE = "ran without asking: this session's artifacts folder";

/** The note on a row that only touched the runtime's own memory. */
export const MEMORY_NOTE = "ran without asking: the runtime's own memory";

/** The note on a row a side chat refused. */
export const READ_ONLY_NOTE = "refused: a side chat only reads";

export function createPermissionGate(options: GateOptions): PermissionGate {

    /** Folders added from a card in this session. The session's own jail does not know them. */
    const added: string[] = [];

    const home = options.home ?? os.homedir();

    const who = agentName(options.provider);

    /** Under one of the folders added from a card. */
    const inAdded = (absolute: string): boolean => added.some(folder => isUnder(absolute, folder));

    /** Whether a path is inside the chat's folders: the jail's roots or a folder added. */
    const insideChat = (absolute: string, jail: PathJail): boolean =>
        jail.allows(absolute, true) || inAdded(absolute);

    /** Whether the call may touch this path as part of the runtime's own memory - see `GateOptions.memory`. Links are followed. */
    const inMemory = (call: GateCall, absolute: string): boolean =>
        (options.memory ?? []).some(folder => createJail(folder).allows(absolute, true))
        && (call.what === "command" ? onlyReads(call.command ?? "") : call.what === "read" || (call.what === "edit" && call.acpKind !== "move"));

    /**
     * Whether the call reads or changes files in these folders and nowhere
     * else - see `GateOptions.free`. Links are followed, so a link in the
     * folder frees nothing it points to. Two calls always ask: a move,
     * whose other end may not be among its paths, and a path with ", " in
     * it, which can be several joined into one.
     */
    const onlyIn = (folders: readonly string[], call: GateCall): boolean => {

        const files = call.paths ?? [];

        if ((call.what !== "edit" && call.what !== "read") || call.acpKind === "move" || !files.length)
            return false;

        return files.every(one => typeof one === "string" && one.length > 0 && !one.includes(", ")
            && folders.some(folder => createJail(folder).allows(path.resolve(options.workingFolder, one), true)));
    };

    /** The first path the call names outside the chat's folders, resolved. */
    const outside = (call: GateCall, jail: PathJail): string | undefined => {

        for (const asked of call.paths ?? []) {

            if (typeof asked !== "string" || !asked)
                continue;

            const escape = jail.escape({ paths: [asked] }, undefined, call.writes !== false);

            if (escape && !inAdded(escape.resolved) && !inMemory(call, escape.resolved))
                return escape.resolved;
        }

        return undefined;
    };

    /**
     * A protected place a shell command writes out in its text, outside
     * the chat's folders: the path and why, or nothing. Without this a
     * command such as `cat ~/.ssh/id_rsa` ran with no card on Auto, as
     * only a tool's path fields and `cd` were checked.
     */
    const secretInCommand = (call: GateCall, jail: PathJail): { path: string; reason: string } | undefined => {

        if (call.what !== "command" || !call.command)
            return undefined;

        for (const named of pathsNamedIn(call.command, home)) {

            const resolved = path.resolve(named);

            // The chat's own scratch folder and worktree sit under the profile folder.
            if (jail.allows(resolved, false) || inAdded(resolved) || inMemory(call, resolved))
                continue;

            const reason = secretPlaceReason(resolved, home);

            if (reason)
                return { path: resolved, reason };
        }

        return undefined;
    };

    /** Whether the level asks about this call. */
    const levelAsks = (call: GateCall, level: PermissionLevel): boolean => {

        if (options.acp) {

            if (level === "agent")
                return true;

            return level === "semi"
                && (!call.acpKind || call.acpKind === "execute" || call.acpKind === "other");
        }

        if (level === "manual")
            return call.what !== "read" && call.what !== "housekeeping";

        return level === "semi" && call.what === "command";
    };

    /**
     * The saved answer that covers this call: one answer, `"silent"` for a
     * chained command whose every part is covered, or nothing.
     */
    const savedFor = (call: GateCall, jail: PathJail): SavedAnswer | "silent" | undefined => {

        const answers = options.book.applying(options.chatId, options.workingFolder);

        if (!answers.length && call.what !== "command")
            return undefined;

        const ofKind = (kind: SavedAnswer["kind"]): SavedAnswer[] => answers.filter(answer => answer.kind === kind);

        switch (call.what) {

            case "command": {

                const cleaned = cleanCommand(call.command ?? "");

                if (!cleaned.text)
                    return undefined;

                const commands = ofKind("command");

                // The whole text, exactly - how a chained command is saved.
                const whole = commands.find(answer => answer.pattern === cleaned.text);

                if (whole)
                    return whole;

                if (cleaned.onceOnly || call.onceOnly)
                    return undefined;

                if (cleaned.parts.length === 1)
                    return commands.find(answer => commandMatches(answer.pattern, cleaned.parts[0]));

                // A chain: every part covered, a `cd` into the chat's
                // folders included, and it runs with no note at all.
                let at = options.workingFolder;

                for (const part of cleaned.parts) {

                    const target = cdTarget(part, at, (from, to) => path.resolve(from, to));

                    if (target !== undefined) {

                        if (!insideChat(target, jail))
                            return undefined;

                        at = target;

                        continue;
                    }

                    if (!commands.some(answer => commandMatches(answer.pattern, part)))
                        return undefined;
                }

                return "silent";
            }

            case "edit":
            case "read": {

                const files = (call.paths ?? []).filter(one => typeof one === "string" && one.length > 0);

                if (!files.length)
                    return undefined;

                const kind = ofKind(call.what);

                let found: SavedAnswer | undefined;

                for (const file of files) {

                    const absolute = path.resolve(options.workingFolder, file);

                    const match = kind.find(answer => fileMatches(answer.pattern, absolute));

                    if (!match)
                        return undefined;

                    found ??= match;
                }

                return found;
            }

            case "mcp": {

                if (!call.server || !call.mcpTool)
                    return undefined;

                const own = `${call.server}/${call.mcpTool}`;

                return ofKind("mcp").find(answer => answer.pattern === own || answer.pattern === `${call.server}/*`);
            }

            case "web": {

                if (call.search !== undefined && !call.url)
                    return ofKind("web").find(answer => answer.pattern === WEB_SEARCH);

                if (!call.url)
                    return undefined;

                return ofKind("web").find(answer => urlMatches(answer.pattern, call.url!));
            }

            case "tool":

                return call.name ? ofKind("tool").find(answer => answer.pattern === call.name) : undefined;

            default:

                return undefined;
        }
    };

    /** A saved pattern as a person reads it - a file pattern relative to the working folder. */
    const shownPattern = (answer: SavedAnswer): string =>
        answer.kind === "edit" || answer.kind === "read" ? relativeShown(answer.pattern, options.workingFolder) : answer.pattern;

    const cardFor = (call: GateCall, level: PermissionLevel): PermissionCard => {

        const base = {
            level: LEVEL_NAMES[level],
            ...(options.acp ? { noReason: true } : {})
        };

        const once = (title: string, shown: string, why?: string): PermissionCard => ({
            ...base,
            type: "once",
            title,
            shown,
            scopes: [],
            ...(why ? { lines: [`It can only be allowed once: ${why}.`] } : {})
        });

        switch (call.what) {

            case "command": {

                const raw = call.command ?? "";
                const cleaned = cleanCommand(raw);
                const title = `${who} wants to run a command`;
                const sentAs = {
                    where: options.workingFolder,
                    ...(raw.trim() !== cleaned.text ? { sentAs: raw.trim() } : {})
                };

                if (!cleaned.text)
                    return once(title, "(an empty command)", "the agent sent no command text");

                if (call.onceOnly)
                    return { ...once(title, cleaned.text, "it asks to run outside Copilot's sandbox"), ...sentAs };

                if (cleaned.onceOnly)
                    return { ...once(title, cleaned.text, cleaned.onceOnly), ...sentAs };

                if (cleaned.parts.length > 1)
                    return {
                        ...base,
                        ...sentAs,
                        type: "chained",
                        title,
                        shown: cleaned.text,
                        lines: [
                            "This runs several commands in one go. It is asked as one command, exactly as written.",
                            "Only this exact command can be saved. A chained command gets no wildcard choices."
                        ],
                        remember: [{ pattern: cleaned.text }],
                        pick: 0,
                        scopes: ["session", "folder", "always"],
                        kind: "command"
                    };

                const { choices, pick } = commandChoices(cleaned.parts[0]);

                return {
                    ...base,
                    ...sentAs,
                    type: "command",
                    title,
                    shown: cleaned.text,
                    remember: choices,
                    pick,
                    scopes: ["session", "folder", "always"],
                    kind: "command"
                };
            }

            case "edit":
            case "read": {

                const files = (call.paths ?? []).filter(one => typeof one === "string" && one.length > 0)
                    .map(one => path.resolve(options.workingFolder, one));

                const verb = call.what === "edit" ? "edit" : "read";

                if (!files.length)
                    return call.name
                        ? toolCard(call.name, `${who} wants to ${verb} a file`)
                        : once(`${who} wants to ${verb} a file`, call.tool, "the agent did not say which file");

                const first = files[0];
                const folder = path.dirname(first);

                const choices: RememberChoice[] = [
                    { pattern: slashes(first), shown: relativeShown(slashes(first), options.workingFolder), hint: "only this file" },
                    { pattern: `${slashes(folder)}/**`, shown: relativeShown(`${slashes(folder)}/**`, options.workingFolder), hint: "this folder and below" },
                    { pattern: ANY_FILE, hint: "every file in the chat's folders" }
                ];

                return {
                    ...base,
                    type: call.what,
                    title: `${who} wants to ${verb} ${files.length > 1 ? `${files.length} files` : "a file"}`,
                    shown: files.map(one => relativeShown(slashes(one), options.workingFolder)).join("\n"),
                    remember: choices,
                    pick: 1,
                    // No Always for edits.
                    scopes: call.what === "edit" ? ["session", "folder"] : ["session", "folder", "always"],
                    kind: call.what
                };
            }

            case "mcp": {

                if (!call.server || !call.mcpTool)
                    return call.name
                        ? toolCard(call.name, `${who} wants to use an MCP tool`)
                        : once(`${who} wants to use an MCP tool`, call.tool, "the agent did not say which server");

                return {
                    ...base,
                    type: "mcp",
                    title: `${who} wants to use an MCP tool`,
                    shown: `${call.server}/${call.mcpTool}`,
                    remember: [
                        { pattern: `${call.server}/${call.mcpTool}`, hint: "only this tool" },
                        { pattern: `${call.server}/*`, hint: `every tool of ${call.server}` }
                    ],
                    pick: 0,
                    scopes: ["session", "folder", "always"],
                    kind: "mcp"
                };
            }

            case "web": {

                if (!call.url)
                    return {
                        ...base,
                        type: "web",
                        title: `${who} wants to search the web`,
                        shown: call.search?.trim() || "(no search words)",
                        remember: [{ pattern: WEB_SEARCH, hint: "every web search" }],
                        pick: 0,
                        scopes: ["session", "folder", "always"],
                        kind: "web"
                    };

                const site = siteOf(call.url);

                return {
                    ...base,
                    type: "web",
                    title: `${who} wants to fetch from the web`,
                    shown: call.url,
                    remember: [
                        { pattern: call.url, hint: "only this address" },
                        ...(site ? [{ pattern: `${site.origin}/*`, hint: `every address on ${site.host}` }] : [])
                    ],
                    pick: site ? 1 : 0,
                    scopes: ["session", "folder", "always"],
                    kind: "web"
                };
            }

            case "tool":

                return call.name
                    ? toolCard(call.name, `${who} wants to use a tool`)
                    : once(`${who} wants to use a tool`, call.tool, "the tool has no name to remember it by");

            default:

                return once(`${who} wants to use a tool`, call.tool || "(no name)", "the agent said nothing about what it is");
        }

        function toolCard(name: string, title: string): PermissionCard {

            return {
                ...base,
                type: "tool",
                title,
                shown: name,
                remember: [{ pattern: name, hint: "only this tool" }],
                pick: 0,
                scopes: ["session", "folder", "always"],
                kind: "tool"
            };
        }
    };

    /** The refusal for a protected place: no card, at any level. */
    const refusedPlace = (far: string, reason: string, jail: PathJail): GateDecision => ({
        verdict: "deny",
        note: `refused: ${reason} is never allowed, in any mode`,
        reason: `Denied: ${far} is in ${reason}, which this chat never allows, at any permission level.`
            + ` Work only inside the chat's folders: ${[...jail.roots, ...added].join(", ") || "(none)"}.`
            + " Do not look for another way to reach it."
    });

    const outsideCard = (call: GateCall, absolute: string, jail: PathJail): PermissionCard => {

        const doing = call.what === "command"
            ? "run a command that reaches"
            : call.writes === false ? "read a file" : "change a file";

        return {
            level: "asked in every mode",
            ...(options.acp ? { noReason: true } : {}),
            type: "outside",
            title: `${who} wants to ${doing} outside this chat's folders`,
            shown: absolute,
            scopes: [],
            outside: {
                path: absolute,
                chatFolders: [...jail.roots, ...added],
                folders: folderChoices(absolute, home)
            }
        };
    };

    return {

        level: () => options.level(),

        ...(options.readOnly ? { readOnly: true } : {}),

        outside,

        ...(options.beforeTool ? { beforeTool: options.beforeTool } : {}),

        // A broken hook must never reach the runtime's event stream.
        ...(options.afterTool
            ? {
                afterTool: (call: GateCall, outcome: "done" | "failed") => {

                    try {

                        options.afterTool!(call, outcome);

                    } catch (error) {

                        logger.warning(`Eesha Code: the afterTool hooks for ${call.tool} failed: ${(error as Error).message}`);
                    }
                }
            }
            : {}),

        decide(call: GateCall, jail: PathJail): GateDecision {

            const secret = secretInCommand(call, jail);

            if (secret)
                return refusedPlace(secret.path, secret.reason, jail);

            // Outside the chat's folders: asked at every level, or never
            // allowed at all.
            const far = outside(call, jail);

            if (far) {

                const reason = protectedReason(far, home);

                if (reason)
                    return refusedPlace(far, reason, jail);

                if (options.unattended)
                    return {
                        verdict: "deny",
                        note: "refused: outside this session's folders, and nobody is asked",
                        reason: `Denied: ${far} is outside this session's folders, and nobody can be asked to allow it.`
                            + ` Work only inside: ${[...jail.roots, ...added].join(", ") || "(none)"}.`
                            + " Do not look for another way to reach it."
                    };

                return { verdict: "ask", card: outsideCard(call, far, jail) };
            }

            if (call.what === "housekeeping")
                return { verdict: "allow" };

            if (options.readOnly)
                return call.writes === false
                    ? { verdict: "allow", note: "ran without asking: a side chat's read" }
                    : {
                        verdict: "deny",
                        note: READ_ONLY_NOTE,
                        reason: "Denied: this is a side chat. It can read files and search, but it cannot change files, run commands or use other tools. Answer from what you can read."
                    };

            if (onlyIn(options.free ?? [], call))
                return { verdict: "allow", note: FREE_NOTE };

            if (onlyIn(options.memory ?? [], call))
                return { verdict: "allow", note: MEMORY_NOTE };

            const level = options.level();

            if (level === "auto")
                return { verdict: "allow", note: "auto-allowed (Auto)" };

            const saved = savedFor(call, jail);

            if (saved === "silent")
                return { verdict: "allow" };

            if (saved)
                return { verdict: "allow", note: `allowed by your answer \`${shownPattern(saved)}\` (${SCOPE_NAMES[saved.scope]})` };

            if (!levelAsks(call, level))
                return { verdict: "allow", note: call.what === "read" ? READ_NOTE : `auto-allowed (${LEVEL_NAMES[level]})` };

            return { verdict: "ask", card: cardFor(call, level) };
        },

        answer(_call: GateCall, card: PermissionCard, text: string): GateAnswer {

            const answer = readAnswer(text);

            switch (answer.choice) {

                case "once":
                    return { allow: true, note: "allowed once by you" };

                case "deny":
                    return answer.reason
                        ? { allow: false, note: `denied by you: "${answer.reason}"`, reason: answer.reason }
                        : { allow: false, note: "denied by you" };

                case "addFolder": {

                    // Only a folder the card offered: the answer comes from a page.
                    const offered = card.outside?.folders.find(folder => samePath(folder.path, answer.folder));

                    if (!offered)
                        return { allow: false, note: "denied: that folder was not one the card offered" };

                    if (!added.some(folder => samePath(folder, offered.path)))
                        added.push(offered.path);

                    options.addFolder(offered.path);

                    return { allow: true, note: `allowed by you, and ${offered.path} was added to this chat` };
                }

                default: {

                    const scope: AnswerScope = answer.choice;

                    // A yes the card did not offer to save is a yes once:
                    // nothing reaches the file the card did not show.
                    const choice = card.scopes.includes(scope) && card.kind
                        ? card.remember?.find(one => one.pattern === answer.pattern)
                        : undefined;

                    if (!choice || !card.kind)
                        return { allow: true, note: "allowed once by you" };

                    const saved = options.book.add({
                        kind: card.kind,
                        pattern: choice.pattern,
                        scope,
                        ...(scope === "session" ? { chatId: options.chatId } : {}),
                        ...(scope === "folder" ? { folder: options.workingFolder } : {}),
                        agent: options.provider
                    });

                    if (!saved)
                        return { allow: true, note: "allowed once by you" };

                    return { allow: true, note: `allowed by your answer \`${choice.shown ?? choice.pattern}\` (${SCOPE_NAMES[scope]})` };
                }
            }
        }
    };
}
