import * as fs from "fs";
import * as os from "os";
import * as path from "path";

/*
 * A stand-in `az` and `gh` for the tests: small programs in a folder of
 * their own, put on PATH in place of the real ones. So no test signs in,
 * or reads who is signed in on this computer.
 *
 * What they answer is in a JSON file the test writes. Each start is
 * written down, so a test can say how often the CLI was asked.
 */

export interface FakeState {

    /** Who az is signed in as. Absent: not signed in. */
    az?: string;

    /** Who gh is signed in as. Absent: not signed in. */
    gh?: string;

    /** How many seconds az's token lasts. An hour when not given. */
    azTokenSeconds?: number;

    /** The sign-in fails with this text. */
    signInFails?: string;

    /** The sign-in waits until it is stopped. */
    signInWaits?: boolean;
}

const SCRIPT = `
const fs = require("fs");
const path = require("path");
const [name, ...args] = process.argv.slice(2);
const file = path.join(__dirname, "state.json");
const state = JSON.parse(fs.readFileSync(file, "utf8"));
const line = args.join(" ");
fs.appendFileSync(path.join(__dirname, "calls.txt"), name + " " + line + "\\n");
const fail = text => { process.stderr.write(text + "\\n"); process.exitCode = 1; };
const signedIn = who => { state[name] = who; fs.writeFileSync(file, JSON.stringify(state)); };

if (/^login|^auth login/.test(line)) {
    if (state.signInWaits) { console.log("Waiting for the browser"); setInterval(() => undefined, 1000); }
    else if (state.signInFails) fail(state.signInFails);
    else if (name === "az") signedIn("sj@contoso.com");
    else {
        process.stdout.write("! First copy your one-time code: AB12-CD34\\n");
        process.stdout.write("Press Enter to open https://github.com/login/device in your browser...\\n");
        process.stdin.once("data", () => { signedIn("octocat"); process.exit(0); });
    }
}
else if (!state[name]) fail("Please sign in.");
else if (line.startsWith("account show")) console.log(state.az);
else if (line.startsWith("account get-access-token"))
    console.log(JSON.stringify({ accessToken: "az-token", expires_on: Math.floor(Date.now() / 1000) + (state.azTokenSeconds ?? 3600) }));
else if (line.startsWith("auth status")) console.log("github.com\\n  Logged in to github.com account " + state.gh + " (keyring)");
else if (line.startsWith("auth token")) console.log("gh-token");
else fail("unknown: " + line);
`;

export interface FakeClis {

    set(state: FakeState): void;

    /** Every start so far, like "az account show --query user.name -o tsv". */
    calls(): string[];

    /** Puts PATH back as it was. */
    stop(): void;
}

/** Puts the stand-ins on PATH. `only`: the CLIs that are installed; the other is not there at all. */
export function fakeClis(state: FakeState = {}, only: readonly ("az" | "gh")[] = ["az", "gh"]): FakeClis {

    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "eesha clis-"));
    const before = process.env.PATH;

    fs.writeFileSync(path.join(folder, "fake.js"), SCRIPT);

    const set = (next: FakeState) => fs.writeFileSync(path.join(folder, "state.json"), JSON.stringify(next));

    set(state);

    for (const name of only) {

        fs.writeFileSync(path.join(folder, `${name}.cmd`), `@"${process.execPath}" "%~dp0fake.js" ${name} %*\r\n`);
        // The full path of fake.js is written in, so the script needs no other program from PATH.
        fs.writeFileSync(path.join(folder, name), `#!/bin/sh\nexec "${process.execPath}" "${path.join(folder, "fake.js")}" ${name} "$@"\n`, { mode: 0o755 });
    }

    const hasRealCli = (one: string) => ["az", "gh"].some(name =>
        ["", ".cmd", ".exe", ".bat"].some(end => fs.existsSync(path.join(one, name + end))));

    // A folder with a real az or gh must not be on PATH, so the one that is "not installed" is really not found.
    // On Windows that folder is left out. On Linux and macOS it is often /usr/bin, which the tests
    // also need for git and sh, so it is swapped for a folder of links to everything in it but az and gh.
    const rest = (before ?? "").split(path.delimiter).filter(one => one).flatMap(one => {

        if (!hasRealCli(one))
            return [one];

        if (process.platform === "win32")
            return [];

        const copy = fs.mkdtempSync(path.join(os.tmpdir(), "eesha path-"));

        for (const entry of fs.readdirSync(one))
            if (entry !== "az" && entry !== "gh")
                fs.symlinkSync(path.join(one, entry), path.join(copy, entry));

        return [copy];
    });

    process.env.PATH = [folder, ...rest].join(path.delimiter);

    return {
        set,
        calls: () => {

            try {

                return fs.readFileSync(path.join(folder, "calls.txt"), "utf8").trim().split("\n");

            } catch {

                return [];
            }
        },
        stop: () => { process.env.PATH = before; }
    };
}
