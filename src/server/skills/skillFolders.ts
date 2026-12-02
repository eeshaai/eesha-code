import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { parse } from "yaml";

import { MEMORY_LIMIT } from "../../core/agent/providers/projectMemory";

/*
 * Skills: folders with a `SKILL.md` file, found on disk and read for a
 * session. See docs/phase-2/3-skills.md.
 *
 * This file only finds and reads. Telling a session about the skills
 * and the `skill_read` tool are in Skills.ts, on top of it.
 *
 * A skill is one folder directly under a skills folder. Its `SKILL.md`
 * opens with a header (the `---` block) that gives `name` and
 * `description`; the steps come after it. The folder may hold other
 * files the steps use.
 */

/** The open format's own limit for a description, in characters. */
export const DESCRIPTION_LIMIT = 1024;

/** The most of one file a session reads - the same as `CLAUDE.md`. */
export const FILE_LIMIT = MEMORY_LIMIT;

/** The most files listed for one skill. */
export const FILES_LISTED = 200;

/** The file that makes a folder a skill. */
export const SKILL_FILE = "SKILL.md";

/** Folders never listed inside a skill. */
const SKIPPED_FOLDERS = new Set([".git", "node_modules"]);

/** A folder that holds skills, one skill per folder inside it. */
export interface SkillsFolder {

    /** Full path. */
    path: string;

    /** True when it is inside one of the session's folders, so it came with the repository. */
    fromRepo: boolean;
}

/** One skill that can be used. */
export interface Skill {

    name: string;

    /** One line, at most {@link DESCRIPTION_LIMIT} characters. */
    description: string;

    /** The skill's own folder, full path. */
    folder: string;

    /** The skills folder it was found in. */
    from: SkillsFolder;
}

/** A skill folder that was left out, and why. For the server log. */
export interface SkillProblem {

    folder: string;

    problem: string;
}

/** What {@link findSkills} found. */
export interface FoundSkills {

    /** In the order they were found: closest first. Names are unique. */
    skills: Skill[];

    problems: SkillProblem[];
}

/**
 * The folders skills are read from, closest first: in each of the
 * session's folders `.agents/skills` then `.claude/skills`, then the
 * same two in the home folder. A folder that shows up twice is kept
 * only the first time.
 */
export function skillsFolders(sessionFolders: readonly string[], home: string = os.homedir()): SkillsFolder[] {

    const list: SkillsFolder[] = [];
    const seen = new Set<string>();

    const add = (base: string, fromRepo: boolean) => {

        for (const one of [".agents", ".claude"]) {

            const full = path.resolve(base, one, "skills");
            const key = process.platform === "win32" ? full.toLowerCase() : full;

            if (seen.has(key))
                continue;

            seen.add(key);
            list.push({ path: full, fromRepo });
        }
    };

    for (const folder of sessionFolders)
        add(folder, true);

    add(home, false);

    return list;
}

/**
 * Every skill the session can use. When two skills have the same name,
 * the one found first (the closest) is used and the others are left out.
 * A skill that cannot be used is left out and named in `problems`; it
 * never stops the others.
 */
export function findSkills(sessionFolders: readonly string[], home: string = os.homedir()): FoundSkills {

    const skills: Skill[] = [];
    const problems: SkillProblem[] = [];
    const names = new Set<string>();

    for (const from of skillsFolders(sessionFolders, home)) {

        let entries: fs.Dirent[];

        try {

            entries = fs.readdirSync(from.path, { withFileTypes: true });

        } catch (error) {

            // Most folders have no skills folder at all. Anything else is worth saying.
            if ((error as NodeJS.ErrnoException).code !== "ENOENT" && (error as NodeJS.ErrnoException).code !== "ENOTDIR")
                problems.push({ folder: from.path, problem: `cannot be read (${messageOf(error)})` });

            continue;
        }

        const folders = entries
            .filter(entry => !entry.name.startsWith(".") && isFolder(path.join(from.path, entry.name)))
            .map(entry => entry.name)
            .sort();

        for (const name of folders) {

            const folder = path.join(from.path, name);
            const read = readSkill(folder);

            if ("problem" in read) {

                problems.push({ folder, problem: read.problem });
                continue;
            }

            if (names.has(read.name))
                continue;

            names.add(read.name);
            skills.push({ name: read.name, description: read.description, folder, from });
        }
    }

    return { skills, problems };
}

/** The name and description of the skill in `folder`, or why it cannot be used. */
function readSkill(folder: string): { name: string; description: string } | { problem: string } {

    let text: string;

    try {

        text = fs.readFileSync(path.join(folder, SKILL_FILE), "utf8");

    } catch (error) {

        return (error as NodeJS.ErrnoException).code === "ENOENT"
            ? { problem: `it has no ${SKILL_FILE}` }
            : { problem: `its ${SKILL_FILE} cannot be read (${messageOf(error)})` };
    }

    try {

        return parseSkillHeader(text);

    } catch (error) {

        return { problem: `its ${SKILL_FILE} ${messageOf(error)}` };
    }
}

/**
 * The `name` and `description` from a `SKILL.md` text. The description
 * is put on one line and cut to {@link DESCRIPTION_LIMIT}.
 *
 * Throws, with the end of a sentence that starts "its SKILL.md", when
 * the header is missing or cannot be used.
 */
export function parseSkillHeader(text: string): { name: string; description: string } {

    // A byte order mark some editors write is not part of the header.
    const start = text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;

    // The header must open on the very first line.
    const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(start);

    if (!match)
        throw new Error("has no header (a --- block at the top)");

    let value: unknown;

    try {

        value = parse(match[1]);

    } catch (error) {

        throw new Error(`has a header that is not valid YAML (${messageOf(error)})`);
    }

    if (!value || typeof value !== "object" || Array.isArray(value))
        throw new Error("has a header that is not a list of keys");

    const { name, description } = value as Record<string, unknown>;

    if (typeof name !== "string" || !name.trim())
        throw new Error("has no 'name' in its header");

    if (/[\r\n]/.test(name.trim()))
        throw new Error("has a 'name' that is more than one line");

    if (typeof description !== "string" || !description.trim())
        throw new Error("has no 'description' in its header");

    const line = description.replace(/\s+/g, " ").trim();

    return {
        name: name.trim(),
        description: line.length > DESCRIPTION_LIMIT ? line.slice(0, DESCRIPTION_LIMIT) : line
    };
}

/**
 * The files in a skill's folder other than its `SKILL.md`, relative to
 * the folder, with forward slashes, sorted. At most {@link FILES_LISTED};
 * `more` is true when there were more.
 */
export function skillFiles(skill: Skill): { files: string[]; more: boolean } {

    const files: string[] = [];
    let more = false;

    const walk = (folder: string, relative: string) => {

        let entries: fs.Dirent[];

        try {

            entries = fs.readdirSync(folder, { withFileTypes: true });

        } catch {

            return;
        }

        for (const entry of [...entries].sort((a, b) => a.name.localeCompare(b.name))) {

            if (more)
                return;

            const full = path.join(folder, entry.name);
            const shown = relative ? `${relative}/${entry.name}` : entry.name;

            if (isFolder(full)) {

                if (!SKIPPED_FOLDERS.has(entry.name))
                    walk(full, shown);

                continue;
            }

            if (!relative && entry.name === SKILL_FILE)
                continue;

            if (files.length === FILES_LISTED) {

                more = true;
                return;
            }

            files.push(shown);
        }
    };

    walk(skill.folder, "");

    return { files, more };
}

/**
 * The text of a skill's `SKILL.md`, or of one of its other files when
 * `file` is given, cut to {@link FILE_LIMIT} with the cut said in the
 * text.
 *
 * Throws, with a reason the agent can be told, when the file is not
 * inside the skill's folder (after links are followed), is missing, or
 * is not a text file.
 */
export function readSkillFile(skill: Skill, file?: string): string {

    const wanted = path.resolve(skill.folder, file ?? SKILL_FILE);

    let real: string;
    let realFolder: string;

    try {

        realFolder = fs.realpathSync(skill.folder);
        real = fs.realpathSync(wanted);

    } catch {

        throw new Error(`There is no file '${file ?? SKILL_FILE}' in the skill '${skill.name}'.`);
    }

    if (!isInside(realFolder, real))
        throw new Error(`'${file}' is not inside the skill '${skill.name}'. Only files in the skill's own folder can be read.`);

    if (isFolder(real))
        throw new Error(`'${file}' is a folder, not a file.`);

    let bytes: Buffer;

    try {

        bytes = fs.readFileSync(real);

    } catch (error) {

        throw new Error(`'${file ?? SKILL_FILE}' in the skill '${skill.name}' cannot be read (${messageOf(error)}).`);
    }

    // A zero byte near the start: an image, an archive, a program.
    if (bytes.subarray(0, 8000).includes(0))
        throw new Error(`'${file}' is not a text file.`);

    const text = bytes.toString("utf8");

    return text.length > FILE_LIMIT
        ? `${text.slice(0, FILE_LIMIT)}\n\n[cut here - the file is longer than this session reads]`
        : text;
}

/** Whether `child` is `parent` itself or below it. */
function isInside(parent: string, child: string): boolean {

    const relative = path.relative(parent, child);

    return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

/** Whether `full` is a folder, following links. */
function isFolder(full: string): boolean {

    try {

        return fs.statSync(full).isDirectory();

    } catch {

        return false;
    }
}

function messageOf(error: unknown): string {

    return error instanceof Error ? error.message : String(error);
}
