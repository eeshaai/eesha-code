/*
 * Finds the CI run (ci.yml) of one commit, waits for it to finish, and fails
 * unless it passed. release.yml uses it, so that only a commit whose checks
 * passed is published, and so that it can take the dist/ that run built.
 *
 * Settings, from the environment:
 *   SHA           the commit
 *   EVENTS        the kinds of run that count, comma separated
 *                 (push,workflow_dispatch for master; pull_request for a trial run)
 *   GITHUB_TOKEN  a token that can read the repository's Actions runs
 *
 * Writes the run's id to $GITHUB_OUTPUT as run-id.
 *
 * Run from the repository root: node .github/scripts/ci-run.js
 */

const fs = require("fs");

const sha = need("SHA");
const events = need("EVENTS").split(",").map(text => text.trim()).filter(Boolean);
const token = need("GITHUB_TOKEN");
const repository = need("GITHUB_REPOSITORY");
const api = process.env.GITHUB_API_URL || "https://api.github.com";
const server = process.env.GITHUB_SERVER_URL || "https://github.com";

// How long to wait for a run that has not finished, and for one that has not started yet.
const WAIT_FOR_FINISH_MS = 60 * 60 * 1000;
const WAIT_FOR_START_MS = 3 * 60 * 1000;
const LOOK_EVERY_MS = 30 * 1000;

function need(name) {
    const value = process.env[name];
    if (!value) throw new Error("The setting " + name + " is missing.");
    return value;
}

function sleep(ms) {
    return new Promise(done => setTimeout(done, ms));
}

/** The newest ci.yml run of this commit, from one of the events that count. */
async function newestRun() {
    const url = `${api}/repos/${repository}/actions/workflows/ci.yml/runs?head_sha=${sha}&per_page=100`;
    const response = await fetch(url, {
        headers: {
            Authorization: "Bearer " + token,
            Accept: "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28"
        }
    });
    if (!response.ok) throw new Error(`GitHub answered ${response.status} for the CI runs: ${await response.text()}`);
    const { workflow_runs: runs } = await response.json();
    return runs
        .filter(run => run.head_sha === sha && events.includes(run.event))
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
}

async function main() {
    const started = Date.now();
    for (;;) {
        const run = await newestRun();
        const waited = Date.now() - started;

        if (!run) {
            if (waited > WAIT_FOR_START_MS) {
                console.error(`::error::CI has not run on ${sha}. ` +
                    "Run it on master (Actions > CI > Run workflow), then start the release again.");
                process.exit(1);
            }
            console.log("No CI run for this commit yet. Looking again in 30 seconds.");
        } else if (run.status !== "completed") {
            if (waited > WAIT_FOR_FINISH_MS) {
                console.error(`::error::The CI run ${run.html_url} did not finish within an hour.`);
                process.exit(1);
            }
            console.log(`The CI run ${run.html_url} is ${run.status}. Looking again in 30 seconds.`);
        } else if (run.conclusion !== "success") {
            console.error(`::error::The CI run of ${sha} did not pass (${run.conclusion}): ${run.html_url}`);
            process.exit(1);
        } else {
            console.log(`The CI run of ${sha} passed: ${run.html_url}`);
            if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `run-id=${run.id}\n`);
            return;
        }
        await sleep(LOOK_EVERY_MS);
    }
}

main().catch(error => {
    console.error(`::error::${error.message} (${server}/${repository}/actions)`);
    process.exit(1);
});
