import * as fs from "fs";
import * as path from "path";

import type { PathMatch } from "../../shared/composeFiles";
import { ARTIFACTS_END, designName, isSystemPath } from "../../shared/design";
import { artifactsDir, designPages } from "../artifacts";
import type { Connector, Context, Session, ToolDef } from "../connectors/base/connector";
import { matches, pathKey, pathName } from "../connectors/base/names";
import { capped, schema, text, ToolError } from "../connectors/base/toolInput";
import { eeshaPath } from "../paths";
import { readSession } from "../sessions";
import { designGuide, designNote } from "./guide";

/*
 * Designs, as a connector: the guide the AI reads before it makes one,
 * and the designs there are - this session's, and the ones of the other
 * sessions in the same workspace. A session in no workspace sees only
 * its own. There is no tool that writes: the AI writes a design with its
 * own file tool, in its artifacts folder only.
 *
 * Off: a new session is told nothing about designs and may not write in
 * its artifacts folder, unless it has designs already - see
 * ServerChatHost.artifactsFolder. The Design tab, the saved designs,
 * their versions and changes by hand do not need the connector.
 */

export interface DesignDeps {

    /** Every session's title, by its id. */
    titles(): ReadonlyMap<string, string>;
}

/** One session's designs. */
interface Owner {

    /** The session, or the one it is a copy of. */
    chatId: string;

    /** The session that asks. */
    own: boolean;

    /** Full paths, the design system first. */
    files: string[];
}

/** How much of a design one call gives. One with pictures in it can be far larger. */
const READ_MAX = 200_000;

/**
 * How many letters at the end of a session's id name it in a path. The
 * end is the random part; the front is the date and time it started, the
 * same for every session of a month - see newChatId.
 */
const SHORT_ID = 6;

/** The path level that names another session: the end of its id, or the whole id when two have the same end. */
function sessionLevel(owner: Owner, others: readonly Owner[]): string {

    const end = (one: Owner) => one.chatId.slice(-SHORT_ID).toLowerCase();

    return others.some(one => one !== owner && end(one) === end(owner)) ? owner.chatId.toLowerCase() : end(owner);
}

/** The other session a path level names. Its whole id works too. */
function sessionAt(level: string, others: readonly Owner[]): Owner | undefined {

    const asked = level.toLowerCase();

    return others.find(one => sessionLevel(one, others) === asked || one.chatId.toLowerCase() === asked);
}

/** A design's name as a path level: `login-page.html` is "login-page". */
const levelOf = (file: string) => pathName(path.basename(file).replace(/\.html?$/i, ""));

const filesIn = (folder: string) => designPages(path.join(folder, "any.html")).map(page => page.path);

/** The designs a session may see: its own first, then those of its workspace's other sessions, the newest session first. */
function ownersFor(session: Session): Owner[] {

    const own = session.artifacts;
    const workspace = session.place.workspace?.key;
    const owners: Owner[] = own ? [{ chatId: path.basename(own).slice(0, -ARTIFACTS_END.length), own: true, files: filesIn(own) }] : [];

    if (workspace) {

        const others = foldersOfDesigns()
            .filter(chatId => chatId !== owners[0]?.chatId && readSession(chatId)?.workspace === workspace)
            .map(chatId => ({ chatId, own: false, files: filesIn(artifactsDir(chatId)) }));

        owners.push(...others.sort((a, b) => newest(b.files) - newest(a.files)));
    }

    return owners.filter(one => one.files.length);
}

function newest(files: readonly string[]): number {

    return Math.max(0, ...files.map(file => fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0));
}

/** The sessions with an artifacts folder. */
function foldersOfDesigns(): string[] {

    try {

        return fs.readdirSync(eeshaPath("sessions")).filter(name => name.endsWith(ARTIFACTS_END)).map(name => name.slice(0, -ARTIFACTS_END.length));

    } catch {

        return [];
    }
}

/** The session a call came from. */
function sessionOf(context: Context): Session {

    if (!context.session)
        throw new ToolError("This session is not open in Eesha Code any more, so its designs cannot be reached.");

    return context.session;
}

export function designConnector({ titles }: DesignDeps): Connector {

    /** What each session is called. Read once per call: it goes through every chat. */
    const namer = () => {

        const names = titles();

        return (chatId: string) => names.get(chatId) ?? "Untitled session";
    };

    const tools: ToolDef[] = [
        {
            name: "design_guide",
            description: "How to make a design in Eesha Code: a mockup or a clickable prototype of a page or a screen, as HTML files the user sees on a design canvas. Read it before you write or change a design.",
            inputSchema: schema({}),
            write: false,
            plainText: true,
            run: async (_args, context) => {

                const { artifacts, noFolder } = sessionOf(context);

                if (!artifacts)
                    throw new ToolError("This session makes no designs.");

                return designGuide(artifacts, !!noFolder);
            }
        },
        {
            name: "design_list",
            description: "The designs there are: this session's own, then those of the other sessions in the same workspace. Each with its name, its file, and the session it is from.",
            inputSchema: schema({}),
            write: false,
            run: async (_args, context) => {

                const owners = ownersFor(sessionOf(context));
                const titleOf = namer();

                return owners.flatMap(owner => owner.files.map(file => ({
                    name: designName(file),
                    file,
                    session: owner.own ? "this session" : titleOf(owner.chatId),
                    ...(isSystemPath(file) ? { designSystem: true } : {})
                })));
            }
        },
        {
            name: "design_read",
            description: "One design's HTML, from this session or from another one in the same workspace. Only to read: make a change in this session's own artifacts folder.",
            inputSchema: schema({ file: { type: "string", description: "The design's file, as design_list gives it." } }, ["file"]),
            write: false,
            plainText: true,
            run: async (args, context) => {

                const asked = path.resolve(text(args, "file", true)).toLowerCase();
                const file = ownersFor(sessionOf(context)).flatMap(owner => owner.files).find(one => path.resolve(one).toLowerCase() === asked);

                // Only the files this session may see are ever read: no path from outside gets here.
                if (!file)
                    throw new ToolError("There is no such design in this session or its workspace. List them with design_list.");

                return capped(fs.readFileSync(file, "utf8"), READ_MAX);
            }
        }
    ];

    const designRows = (files: readonly string[], query: string): PathMatch[] => files
        .filter(file => matches(levelOf(file), query) || matches(designName(file), query))
        .map(file => ({ name: levelOf(file), detail: designName(file), leaf: true }));

    return {

        id: "design",
        title: "Designs",
        about: "The AI draws pages and screens on a design canvas beside the chat.",
        onFromStart: true,

        fits: session => !!session.artifacts && !session.readOnly,

        tools,

        note: session => session.artifacts && designNote(session.artifacts, !!session.noFolder),

        paths: {

            ofSession: true,

            rows: ({ session }, levels, query) => {

                const owners = ownersFor(session!);
                const others = owners.filter(one => !one.own);

                if (levels.length) {

                    const owner = levels.length === 1 ? sessionAt(levels[0]!, others) : undefined;

                    return owner ? designRows(owner.files, query) : [];
                }

                if (!owners.length)
                    return [{ name: "none", detail: "No designs in this session or its workspace yet.", disabled: true }];

                const titleOf = namer();

                return [
                    ...designRows(owners.find(one => one.own)?.files ?? [], query),
                    ...others
                        .map(one => ({ name: sessionLevel(one, others), detail: `${titleOf(one.chatId)} - ${one.files.length === 1 ? "1 design" : `${one.files.length} designs`}` }))
                        .filter(row => matches(row.name, query) || matches(row.detail, query))
                ];
            },

            item: ({ session }, levels) => {

                const [first = "", second] = levels;
                const owners = ownersFor(session!);
                const owner = second === undefined ? owners.find(one => one.own) : sessionAt(first, owners.filter(one => !one.own));
                const name = second ?? first;
                const file = levels.length <= 2 ? owner?.files.find(one => pathKey(levelOf(one)) === pathKey(name)) : undefined;

                if (!owner || !file)
                    return { problem: "no such design in this session or its workspace" };

                return {
                    line: `Design "${designName(file)}" ${owner.own ? "of this session" : `from the session "${namer()(owner.chatId)}"`} - ${file} - read it with design_read.`
                };
            }
        }
    };
}
