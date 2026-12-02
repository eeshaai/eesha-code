// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DESCRIPTION_LIMIT, FILE_LIMIT, FILES_LISTED, findSkills, parseSkillHeader, readSkillFile, skillFiles, skillsFolders } from "../skills/skillFolders";
import { FROM_REPO_NOTE, SKILLS_TOLD, Skills } from "../skills/Skills";

/*
 * Skills: which folders are read, which skills are used, which are left
 * out and why, and reading a skill's files. Every folder is made in the
 * OS temp folder; `home` is a temp folder too.
 */

let root: string;
let home: string;
let repo: string;

beforeEach(() => {

    root = fs.mkdtempSync(path.join(os.tmpdir(), "eesha-skills-"));
    home = path.join(root, "home");
    repo = path.join(root, "repo");
    fs.mkdirSync(home);
    fs.mkdirSync(repo);
});

afterEach(() => {

    fs.rmSync(root, { recursive: true, force: true });
});

/** Writes a skill folder with a SKILL.md and, if given, other files. Returns its folder. */
function writeSkill(base: string, kind: ".agents" | ".claude", folder: string, skillText: string | undefined, files: Record<string, string> = {}): string {

    const full = path.join(base, kind, "skills", folder);
    fs.mkdirSync(full, { recursive: true });

    if (skillText !== undefined)
        fs.writeFileSync(path.join(full, "SKILL.md"), skillText);

    for (const [name, text] of Object.entries(files)) {

        fs.mkdirSync(path.dirname(path.join(full, name)), { recursive: true });
        fs.writeFileSync(path.join(full, name), text);
    }

    return full;
}

function header(name: string, description: string, body = "Steps."): string {

    return `---\nname: ${name}\ndescription: ${description}\n---\n${body}\n`;
}

describe("skillsFolders", () => {

    it("lists the session's folders first, then the home folder, .agents before .claude", () => {

        const other = path.join(root, "other");

        expect(skillsFolders([repo, other], home)).toEqual([
            { path: path.join(repo, ".agents", "skills"), fromRepo: true },
            { path: path.join(repo, ".claude", "skills"), fromRepo: true },
            { path: path.join(other, ".agents", "skills"), fromRepo: true },
            { path: path.join(other, ".claude", "skills"), fromRepo: true },
            { path: path.join(home, ".agents", "skills"), fromRepo: false },
            { path: path.join(home, ".claude", "skills"), fromRepo: false }
        ]);
    });

    it("keeps a folder only once when the session's folder is the home folder", () => {

        expect(skillsFolders([home], home)).toEqual([
            { path: path.join(home, ".agents", "skills"), fromRepo: true },
            { path: path.join(home, ".claude", "skills"), fromRepo: true }
        ]);
    });
});

describe("parseSkillHeader", () => {

    it("reads name and description", () => {

        expect(parseSkillHeader(header("deploy", "Ships the app."))).toEqual({ name: "deploy", description: "Ships the app." });
    });

    it("puts a description of several lines on one line", () => {

        const text = "---\nname: deploy\ndescription: |\n  Ships the app.\n  Use when asked to deploy.\n---\nSteps.\n";

        expect(parseSkillHeader(text).description).toBe("Ships the app. Use when asked to deploy.");
    });

    it("cuts a long description to the open format's limit", () => {

        const text = header("long", "x".repeat(DESCRIPTION_LIMIT + 50));

        expect(parseSkillHeader(text).description).toHaveLength(DESCRIPTION_LIMIT);
    });

    it("reads a header after a byte order mark and with Windows line ends", () => {

        expect(parseSkillHeader("﻿---\r\nname: a\r\ndescription: b\r\n---\r\nSteps.")).toEqual({ name: "a", description: "b" });
    });

    it("refuses a text with no header, no name, no description, or a bad header", () => {

        expect(() => parseSkillHeader("Just steps.")).toThrow("has no header");
        expect(() => parseSkillHeader("---\ndescription: b\n---\n")).toThrow("has no 'name'");
        expect(() => parseSkillHeader("---\nname: a\n---\n")).toThrow("has no 'description'");
        expect(() => parseSkillHeader("---\nname: [a\n---\n")).toThrow("not valid YAML");
        expect(() => parseSkillHeader("---\n- a\n---\n")).toThrow("not a list of keys");
        expect(() => parseSkillHeader("---\nname: \"a\\nb\"\ndescription: c\n---\n")).toThrow("more than one line");
    });
});

describe("findSkills", () => {

    it("finds skills in every folder, closest first", () => {

        writeSkill(repo, ".agents", "one", header("one", "From the repo."));
        writeSkill(repo, ".claude", "two", header("two", "From the repo's .claude."));
        writeSkill(home, ".agents", "three", header("three", "Yours."));
        writeSkill(home, ".claude", "four", header("four", "Yours, from .claude."));

        const found = findSkills([repo], home);

        expect(found.problems).toEqual([]);
        expect(found.skills.map(skill => [skill.name, skill.from.fromRepo])).toEqual([
            ["one", true], ["two", true], ["three", false], ["four", false]
        ]);
        expect(found.skills[0].folder).toBe(path.join(repo, ".agents", "skills", "one"));
    });

    it("uses the closest skill when two have the same name", () => {

        writeSkill(home, ".agents", "deploy", header("deploy", "Yours."));
        writeSkill(repo, ".claude", "deploy", header("deploy", "The repo's .claude one."));
        writeSkill(repo, ".agents", "deploy", header("deploy", "The repo's .agents one."));

        const found = findSkills([repo], home);

        expect(found.skills).toHaveLength(1);
        expect(found.skills[0].description).toBe("The repo's .agents one.");
    });

    it("goes by the name in the header, not the folder's name", () => {

        writeSkill(repo, ".agents", "a-folder", header("deploy", "First."));
        writeSkill(repo, ".agents", "b-folder", header("deploy", "Second."));

        const found = findSkills([repo], home);

        expect(found.skills.map(skill => skill.description)).toEqual(["First."]);
    });

    it("leaves out a bad skill, says why, and keeps the others", () => {

        writeSkill(repo, ".agents", "good", header("good", "Works."));
        const noFile = writeSkill(repo, ".agents", "no-file", undefined, { "notes.md": "x" });
        const noHeader = writeSkill(repo, ".agents", "no-header", "Just steps.");

        const found = findSkills([repo], home);

        expect(found.skills.map(skill => skill.name)).toEqual(["good"]);
        expect(found.problems).toEqual([
            { folder: noFile, problem: "it has no SKILL.md" },
            { folder: noHeader, problem: "its SKILL.md has no header (a --- block at the top)" }
        ]);
    });

    it("skips loose files and folders starting with a dot in a skills folder", () => {

        writeSkill(repo, ".agents", "good", header("good", "Works."));
        writeSkill(repo, ".agents", ".hidden", header("hidden", "Not read."));
        fs.writeFileSync(path.join(repo, ".agents", "skills", "README.md"), "Not a skill.");

        const found = findSkills([repo], home);

        expect(found.skills.map(skill => skill.name)).toEqual(["good"]);
        expect(found.problems).toEqual([]);
    });

    it("finds nothing, and no problem, when there are no skills folders", () => {

        expect(findSkills([repo], home)).toEqual({ skills: [], problems: [] });
    });

    it("reads a skill added after an earlier search", () => {

        expect(findSkills([repo], home).skills).toEqual([]);

        writeSkill(home, ".agents", "new", header("new", "Added later."));

        expect(findSkills([repo], home).skills.map(skill => skill.name)).toEqual(["new"]);
    });
});

describe("skillFiles", () => {

    it("lists the other files, below folders too, with forward slashes, without SKILL.md", () => {

        writeSkill(home, ".agents", "deploy", header("deploy", "Ships."), {
            "scripts/run.sh": "echo hi",
            "reference.md": "More.",
            "node_modules/x/index.js": "skipped"
        });

        const [skill] = findSkills([], home).skills;

        expect(skillFiles(skill)).toEqual({ files: ["reference.md", "scripts/run.sh"], more: false });
    });

    it("stops at the limit and says there were more", () => {

        const many: Record<string, string> = {};

        for (let index = 0; index <= FILES_LISTED; index++)
            many[`f${String(index).padStart(4, "0")}.txt`] = "x";

        writeSkill(home, ".agents", "big", header("big", "Many files."), many);

        const [skill] = findSkills([], home).skills;
        const listed = skillFiles(skill);

        expect(listed.files).toHaveLength(FILES_LISTED);
        expect(listed.more).toBe(true);
    });
});

describe("readSkillFile", () => {

    it("reads SKILL.md, and another file of the skill", () => {

        const text = header("deploy", "Ships.");
        writeSkill(home, ".agents", "deploy", text, { "scripts/run.sh": "echo hi" });

        const [skill] = findSkills([], home).skills;

        expect(readSkillFile(skill)).toBe(text);
        expect(readSkillFile(skill, "scripts/run.sh")).toBe("echo hi");
    });

    it("refuses a file outside the skill's folder", () => {

        writeSkill(home, ".agents", "deploy", header("deploy", "Ships."));
        writeSkill(home, ".agents", "other", header("other", "Another."), { "secret.txt": "no" });
        fs.writeFileSync(path.join(home, "outside.txt"), "no");

        const [skill] = findSkills([], home).skills;

        expect(() => readSkillFile(skill, "../other/secret.txt")).toThrow("is not inside the skill 'deploy'");
        expect(() => readSkillFile(skill, path.join(home, "outside.txt"))).toThrow("is not inside the skill 'deploy'");
    });

    it("refuses a link that leads out of the skill's folder", () => {

        const folder = writeSkill(home, ".agents", "deploy", header("deploy", "Ships."));
        fs.writeFileSync(path.join(home, "outside.txt"), "no");

        try {

            fs.symlinkSync(path.join(home, "outside.txt"), path.join(folder, "link.txt"));

        } catch {

            // Making a link needs extra rights on Windows. Without them there is nothing to test.
            return;
        }

        const [skill] = findSkills([], home).skills;

        expect(() => readSkillFile(skill, "link.txt")).toThrow("is not inside the skill 'deploy'");
    });

    it("refuses a missing file, a folder and a file that is not text", () => {

        writeSkill(home, ".agents", "deploy", header("deploy", "Ships."), { "scripts/run.sh": "x" });
        const folder = path.join(home, ".agents", "skills", "deploy");
        fs.writeFileSync(path.join(folder, "image.png"), Buffer.from([0x89, 0x50, 0x00, 0x01]));

        const [skill] = findSkills([], home).skills;

        expect(() => readSkillFile(skill, "missing.md")).toThrow("There is no file 'missing.md'");
        expect(() => readSkillFile(skill, "scripts")).toThrow("is a folder");
        expect(() => readSkillFile(skill, "image.png")).toThrow("is not a text file");
    });

    it("cuts a long file and says so", () => {

        writeSkill(home, ".agents", "deploy", header("deploy", "Ships."), { "big.md": "y".repeat(FILE_LIMIT + 10) });

        const [skill] = findSkills([], home).skills;
        const text = readSkillFile(skill, "big.md");

        expect(text.startsWith("y".repeat(FILE_LIMIT))).toBe(true);
        expect(text).toContain("[cut here - the file is longer than this session reads]");
        expect(text.length).toBeLessThan(FILE_LIMIT + 100);
    });
});

describe("Skills: what a session is told", () => {

    function service(): { skills: Skills; warned: string[] } {

        const warned: string[] = [];

        return { skills: new Skills({ home, warn: line => { warned.push(line); } }), warned };
    }

    it("tells nothing when there are no skills", () => {

        const { skills } = service();

        expect(skills.instructions([repo])).toBeUndefined();
        expect(skills.any([repo])).toBe(false);
    });

    it("lists each skill on one line, marks the repo's, and says how to treat them", () => {

        writeSkill(repo, ".agents", "review", header("review", "Reviews a change."));
        writeSkill(home, ".agents", "deploy", header("deploy", "Ships the app."));

        const { skills } = service();
        const told = skills.instructions([repo])!;

        expect(skills.any([repo])).toBe(true);
        expect(told).toContain("read it with skill_read first");
        expect(told).toContain("- review (repo): Reviews a change.\n- deploy: Ships the app.");
        expect(told).toContain("Skills marked (repo) come with the project's repository.");
    });

    it("leaves out the repo line when no skill came with the repository", () => {

        writeSkill(home, ".agents", "deploy", header("deploy", "Ships the app."));

        expect(service().skills.instructions([repo])).not.toContain("(repo)");
    });

    it("tells at most the limit and says how many more there are", () => {

        for (let index = 0; index < SKILLS_TOLD + 3; index++)
            writeSkill(home, ".agents", `s${String(index).padStart(3, "0")}`, header(`s${index}`, "One."));

        const told = service().skills.instructions([repo])!;

        expect(told.split("\n").filter(line => /^- s\d+:/.test(line))).toHaveLength(SKILLS_TOLD);
        expect(told).toContain("- and 3 more - list them with skill_read.");
    });

    it("says each left-out skill in the log", () => {

        const bad = writeSkill(home, ".agents", "bad", "No header.");
        const { skills, warned } = service();

        skills.instructions([repo]);

        expect(warned).toEqual([`Eesha Code: the skill in ${bad} is left out: its SKILL.md has no header (a --- block at the top).`]);
    });
});

describe("Skills: the skill_read tool", () => {

    const skills = () => new Skills({ home, warn: () => undefined });

    it("lists the skills with no name, and says there are none when so", () => {

        expect(skills().call({}, [repo]).text).toContain("There are no skills.");

        writeSkill(home, ".agents", "deploy", header("deploy", "Ships the app."));

        expect(skills().call({}, [repo])).toEqual({ text: "Skills you can use, as name: what it is for:\n- deploy: Ships the app." });
    });

    it("gives a skill's folder, files and text", () => {

        const folder = writeSkill(home, ".agents", "deploy", header("deploy", "Ships the app.", "Run it."), { "scripts/run.sh": "echo" });
        const result = skills().call({ name: "deploy" }, [repo]);

        expect(result.isError).toBeUndefined();
        expect(result.text).toBe([
            "Skill: deploy",
            `Folder: ${folder}`,
            "Other files (read one with skill_read, name and file):",
            "- scripts/run.sh",
            "",
            "SKILL.md:",
            "",
            header("deploy", "Ships the app.", "Run it.")
        ].join("\n"));
    });

    it("gives one of a skill's other files", () => {

        writeSkill(home, ".agents", "deploy", header("deploy", "Ships."), { "scripts/run.sh": "echo" });

        expect(skills().call({ name: "deploy", file: "scripts/run.sh" }, [repo])).toEqual({ text: "echo" });
    });

    it("puts the repo note before a skill from the repository, and before its files", () => {

        writeSkill(repo, ".agents", "deploy", header("deploy", "Ships."), { "run.sh": "echo" });

        expect(skills().call({ name: "deploy" }, [repo]).text.startsWith(`${FROM_REPO_NOTE}\n\nSkill: deploy`)).toBe(true);
        expect(skills().call({ name: "deploy", file: "run.sh" }, [repo]).text).toBe(`${FROM_REPO_NOTE}\n\necho`);
    });

    it("refuses an unknown name, a file with no name, and a file outside the skill", () => {

        writeSkill(home, ".agents", "deploy", header("deploy", "Ships."));

        expect(skills().call({ name: "nope" }, [repo])).toEqual({ text: "There is no skill 'nope'. List them with skill_read and no name.", isError: true });
        expect(skills().call({ file: "run.sh" }, [repo])).toEqual({ text: "Give the skill's name with the file.", isError: true });
        expect(skills().call({ name: "deploy", file: "../../x" }, [repo]).isError).toBe(true);
    });
});
