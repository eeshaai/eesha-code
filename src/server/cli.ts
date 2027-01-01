// Must come first: it hides Node's SQLite warning before SQLite is loaded.
import "./hideSqliteWarning";

import { spawn, spawnSync } from "child_process";
import * as fs from "fs";
import * as http from "http";
import * as path from "path";
import * as readline from "readline";

import { reachOf, remoteUrls } from "./connectors/base/Connectors";
import { joined } from "./connectors/base/names";
import { isOn, readChoices, saveChoices, saveOn } from "./connectors/base/settings";
import { findCli, signInCommand, signedInAs, startSignIn } from "./connectors/base/signIn";
import { SIGN_IN_CONNECTORS } from "./connectors/list";
import { ASK_FLAG, runMcpBridge } from "./connectors/mcpBridge";
import { checkThisMachine, doctorLine, doctorReport } from "./doctor";
import { openAppWindow } from "../core/process/appWindow";
import { openInBrowser } from "../core/process/openInBrowser";
import { EXPLORER_PATH } from "../shared/explorerAddress";
import { nodeTooOld } from "./nodeVersion";
import { eeshaHome, eeshaPath } from "./paths";
import { ensureKey, KEY_HEADER, resetKey } from "./security";
import { relayCommand } from "./relay/relayCommand";
import { relayFlagOffText, relayFlagOn } from "./relay/relayFlag";
import { readServerFile, removeServerFile } from "./serverFile";
import { readServerSettings } from "./settings";
import { packageVersion } from "./version";

/*
 * The `eesha` command.
 *
 *   eesha start [--no-open]  starts the server in the background and opens the page in an app window
 *   eesha stop [--force]     stops it; while a turn or a background job runs, asks first, unless --force
 *   eesha restart [--open] [--force]  stops it and starts it again; while a turn or a background job runs, asks first, unless --force
 *   eesha status             says whether it runs, and prints the link again
 *   eesha open [folder]      opens the page in an app window; with a folder, File explorer opened down to it
 *   eesha run                runs the server in this terminal; Ctrl+C stops it
 *   eesha doctor             says which runtimes' programs are on this machine
 *   eesha connect <ado|github>  signs in through az or gh, and connects
 *   eesha key reset          makes a new key, so old links and page cookies stop working - server stopped only
 *   eesha relay ...          use Eesha Code from a phone, through a relay - see relay/relayCommand.ts
 *   eesha mcp --chat <id>          the connector tools for a runtime - started by the runtime, not by hand
 *   eesha --version          prints the version
 */

const USAGE = `Eesha Code - a session with AI coding agents in its own window.

  eesha start [--no-open]  Start the server in the background and open the page.
  eesha stop [--force]     Stop the server. While a session works or a background
                           job runs, asks first, unless --force.
  eesha restart [--open] [--force]
                           Stop the server and start it again. Open tabs reconnect.
                           While a session works or a background job runs,
                           asks first, unless --force.
  eesha status             Say whether the server runs, and print its link.
  eesha open [folder]      Open the page in its own window. With a folder: open
                           File explorer at that folder, to read its files
                           with no session. Starts the server when needed.
  eesha run                Run the server in this terminal. Ctrl+C stops it.
  eesha doctor             Say which runtimes' programs are on this machine.
  eesha connect ado        Sign in to Azure DevOps through az, and connect it.
  eesha connect github     Sign in to GitHub through gh, and connect it.
  eesha key reset          Make a new key: every old link and open page stops
                           working. Stop the server first.
  eesha relay              Use Eesha Code from your phone, through a relay you
                           run. A preview: needs the phoneRelay feature flag.
                           See eesha relay help.
  eesha --version          Print the version.

Files: ${eeshaHome()}
Settings: ${eeshaPath("settings.json")} - "eesha": { "port": 7420, "theme": "dark", "fontSize": 16, "windows": "app" }`;

/** What the server said about itself, or nothing when it does not answer. */
interface Status {

    pid: number;

    port: number;

    tabs: number;

    chats: number;

    working: number;

    /** Spec runs in flight. Missing from a server older than `eesha restart`. */
    specsWorking?: number;

    /** Background jobs running. Missing from a server without background work. */
    jobs?: number;
}

/** The terminal output of a server started in the background - where a crash before logging starts lands. */
function outputFile(): string {

    return eeshaPath("logs", "server-output.txt");
}

function link(port: number, key: string): string {

    return `http://127.0.0.1:${port}/?key=${key}`;
}

/** File explorer's link, with the key, the tree opened down to `folder`. */
function explorerLink(port: number, key: string, folder: string): string {

    return `http://127.0.0.1:${port}${EXPLORER_PATH}?${new URLSearchParams({ key, path: folder })}`;
}

/** One request to the server's control address, with the key. */
function control(port: number, key: string, method: "GET" | "POST", route: string): Promise<unknown> {

    return new Promise((resolve, reject) => {

        const request = http.request({
            host: "127.0.0.1",
            port,
            method,
            path: route,
            headers: { [KEY_HEADER]: key },
            timeout: 3000
        }, response => {

            const parts: Buffer[] = [];

            response.on("data", (part: Buffer) => parts.push(part));
            response.on("end", () => {

                if (response.statusCode !== 200)
                    return reject(new Error(`The server answered ${response.statusCode}.`));

                try {

                    resolve(JSON.parse(Buffer.concat(parts).toString("utf8")));

                } catch {

                    reject(new Error("The server's answer was not JSON."));
                }
            });
        });

        request.on("timeout", () => request.destroy(new Error("The server did not answer.")));
        request.on("error", reject);
        request.end();
    });
}

/** The running server's status, or nothing. A server.json left by a crash is removed. */
async function running(key: string): Promise<Status | undefined> {

    const saved = readServerFile();

    if (!saved)
        return undefined;

    try {

        return await control(saved.port, key, "GET", "/control/status") as Status;

    } catch {

        if (!alive(saved.pid))
            removeServerFile(saved.pid);

        return undefined;
    }
}

function alive(pid: number): boolean {

    try {

        process.kill(pid, 0);

        return true;

    } catch (error) {

        // EPERM: it runs, as someone else.
        return (error as NodeJS.ErrnoException).code === "EPERM";
    }
}

function wait(ms: number): Promise<void> {

    return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Opens the link in an app window: Chrome or Edge with no address bar
 * or tabs. With neither on this machine, in the default browser. With
 * `eesha.windows` set to "tab", always in the default browser.
 */
function openWindow(url: string): void {

    const failed = () => console.log("Could not open the browser - open the link above yourself.");
    const open = readServerSettings().windows === "tab" ? openInBrowser : openAppWindow;

    if (!open(url, failed))
        failed();
}

function printRunning(status: Status, key: string): void {

    console.log(`Eesha Code is running (pid ${status.pid}).`);
    console.log(`  Open:  ${link(status.port, key)}`);
    console.log(`  Sessions: ${status.chats} open, ${status.working} working, ${status.tabs} browser tab(s).`);
    console.log(`  Log:   ${eeshaPath("logs")}`);
    console.log("  Stop:  eesha stop");
}

async function start(open: boolean): Promise<number> {

    const key = ensureKey();

    const already = await running(key);

    if (already) {

        console.log("Already running.");
        printRunning(already, key);

        if (open)
            openWindow(link(already.port, key));

        return 0;
    }

    const settings = readServerSettings();

    for (const problem of settings.problems)
        console.log(`settings.json: ${problem}`);

    // A first start: which runtimes can run here at all, before a turn
    // fails on a program that is not installed.
    if (!fs.existsSync(eeshaPath("settings.json"))) {

        console.log(`No ${eeshaPath("settings.json")} yet - the runtimes use their built-in defaults.`);
        console.log(doctorLine((await checkThisMachine()).checks));
    }

    fs.mkdirSync(path.dirname(outputFile()), { recursive: true });

    const output = fs.openSync(outputFile(), "w");

    const child = spawn(process.execPath, [path.join(__dirname, "server.js")], {
        detached: true,
        stdio: ["ignore", output, output],
        windowsHide: true,
        cwd: eeshaHome()
    });

    fs.closeSync(output);

    let exited: number | null | undefined;

    child.on("exit", code => { exited = code; });
    child.unref();

    // Up to 20 seconds for it to answer.
    for (let tries = 0; tries < 100; tries++) {

        await wait(200);

        if (exited !== undefined) {

            console.error(`Eesha Code did not start (exit ${exited}).`);

            const said = fs.existsSync(outputFile()) ? fs.readFileSync(outputFile(), "utf8").trim() : "";

            if (said)
                console.error(said);

            console.error(`More in ${eeshaPath("logs")}.`);

            return 1;
        }

        const status = await running(key);

        if (status) {

            printRunning(status, key);

            if (open)
                openWindow(link(status.port, key));

            return 0;
        }
    }

    console.error(`Eesha Code started but does not answer. See ${eeshaPath("logs")}.`);

    return 1;
}

/** A yes or no typed in this terminal. No when nobody can answer (not a terminal). */
function askYes(question: string): Promise<boolean> {

    if (!process.stdin.isTTY)
        return Promise.resolve(false);

    const lines = readline.createInterface({ input: process.stdin, output: process.stdout });

    return new Promise(resolve => lines.question(`${question} [y/N] `, answer => {

        lines.close();
        resolve(/^y(es)?$/i.test(answer.trim()));
    }));
}

/**
 * Before `stop` or `restart`: when sessions work or background jobs run,
 * says so and asks whether to go on. True to go on. `--force` goes on
 * without asking. With no terminal to ask in, it does not go on.
 */
async function goOnWhileBusy(key: string, action: "stop" | "restart", force: boolean): Promise<boolean> {

    const found = await running(key);

    const working = found ? found.working + (found.specsWorking ?? 0) : 0;
    const jobs = found?.jobs ?? 0;

    if (!working && !jobs)
        return true;

    const parts = [
        ...(working ? [`${working} session(s) are working`] : []),
        ...(jobs ? [`${jobs} background job(s) are running`] : [])
    ];

    const busy = `${parts.join(" and ")}. ${action === "stop" ? "Stopping" : "Restarting"} ends them.`;

    if (force) {

        console.log(`--force: ${busy}`);

        return true;
    }

    console.log(busy);

    if (await askYes(`Do you still want to ${action}?`))
        return true;

    console.log(process.stdin.isTTY ? "Not done." : `Not done. To ${action} anyway: eesha ${action} --force`);

    return false;
}

async function stop(force: boolean): Promise<number> {

    const key = ensureKey();

    if (!await goOnWhileBusy(key, "stop", force))
        return 1;

    return stopNow();
}

/** Stops the server with no question asked. */
async function stopNow(): Promise<number> {

    const key = ensureKey();

    const saved = readServerFile();

    if (!saved) {

        console.log("Not running.");

        return 0;
    }

    try {

        await control(saved.port, key, "POST", "/control/stop");

    } catch {

        // Not answering: a hung process is ended below.
    }

    for (let tries = 0; tries < 50 && alive(saved.pid); tries++)
        await wait(200);

    if (alive(saved.pid)) {

        console.log("The server did not stop by itself - ending its process.");

        try {

            process.kill(saved.pid);

        } catch (error) {

            console.error(`Could not end process ${saved.pid}: ${(error as Error).message}`);

            return 1;
        }
    }

    removeServerFile(saved.pid);

    console.log("Stopped.");

    return 0;
}

/**
 * Stops the server and starts it again - after a settings.json change, say.
 * Open tabs reconnect by themselves, so no new tab unless `open`. A turn in
 * flight or a background job running would be stopped, so it asks first
 * unless `force`. A server that
 * does not answer is ended by `stop` the same way.
 */
async function restart(open: boolean, force: boolean): Promise<number> {

    const key = ensureKey();

    if (!await goOnWhileBusy(key, "restart", force))
        return 1;

    if (!readServerFile())
        console.log("Not running - starting it.");
    else {

        const stopped = await stopNow();

        if (stopped !== 0)
            return stopped;
    }

    return start(open);
}

async function status(): Promise<number> {

    const key = ensureKey();

    const found = await running(key);

    if (!found) {

        console.log("Not running. Start it with: eesha start");

        return 1;
    }

    printRunning(found, key);

    return 0;
}

/**
 * Opens the page. With a folder (a relative one is from here): File
 * explorer, with the tree opened down to it, and the server started
 * first when it is not running.
 */
async function openPage(folder?: string): Promise<number> {

    const key = ensureKey();

    if (folder === undefined) {

        const found = await running(key);

        if (!found) {

            console.log("Not running. Start it with: eesha start");

            return 1;
        }

        openWindow(link(found.port, key));

        return 0;
    }

    const full = path.resolve(folder);

    if (!fs.statSync(full, { throwIfNoEntry: false })?.isDirectory()) {

        console.error(`No folder ${full}. Nothing opened.`);

        return 1;
    }

    let found = await running(key);

    if (!found) {

        console.log("Eesha Code was not running. Starting it.");

        const started = await start(false);

        if (started !== 0)
            return started;

        found = await running(key);

        if (!found)
            return 1;
    }

    openWindow(explorerLink(found.port, key, full));

    console.log(`Opened ${full} in File explorer.`);

    return 0;
}

/** The server in this terminal, logging here too. Its exit code is this command's. */
function runHere(): number {

    const key = ensureKey();
    const settings = readServerSettings();

    console.log(`Eesha Code on ${link(settings.port, key)} - Ctrl+C stops it.`);

    const result = spawnSync(process.execPath, [path.join(__dirname, "server.js"), "--foreground"], { stdio: "inherit" });

    return result.status ?? 1;
}

/**
 * `eesha key reset`. Refused while the server runs: it keeps the key it
 * started with, and `eesha stop` would then send the new one and be
 * refused.
 */
function keyReset(): number {

    const saved = readServerFile();

    if (saved && alive(saved.pid)) {

        console.error("The server is running. Stop it first: eesha stop - then eesha key reset, then eesha start.");

        return 1;
    }

    resetKey();

    console.log("A new key is made. Old links and open pages no longer work - eesha start prints the new link.");

    return 0;
}

/**
 * `eesha connect ado|github`: signs in through the
 * CLI when it is not signed in yet, then connects. With no choices saved
 * yet, what this folder's git remotes point to is put in reach, every
 * source on Read. Write access and more reach are chosen on the settings
 * page, Connectors.
 */
async function connect(id: string | undefined): Promise<number> {

    const connector = SIGN_IN_CONNECTORS.find(one => one.id === id);
    const way = connector?.signIn;

    if (!connector || !way) {

        console.error(`Say which: ${joined(SIGN_IN_CONNECTORS.map(one => `eesha connect ${one.id}`)).replace(" or ", ", or ")}.`);

        return 2;
    }

    if (!findCli(way)) {

        console.error(way.install);

        return 1;
    }

    let account = await signedInAs(way);

    if (account)
        console.log(`Already signed in as ${account}.`);
    else {

        console.log(`Signing in with ${signInCommand(way)} - a browser window opens.`);

        const signIn = startSignIn(way, progress => {

            if (progress.code)
                console.log(`One-time code: ${progress.code}${progress.url ? ` - enter it at ${progress.url}` : ""}`);
            else if (progress.line)
                console.log(`  ${progress.line}`);
        });

        const done = await signIn.done;

        if ("problem" in done) {

            console.error(done.problem);

            return 1;
        }

        account = done.account;
        console.log(`Signed in${account ? ` as ${account}` : ""}.`);
    }

    const choices = readChoices(SIGN_IN_CONNECTORS);

    if (choices[connector.id]) {

        if (!isOn(connector, choices)) {

            const turned = await saveOn(connector, true);

            if ("problem" in turned) {

                console.error(turned.problem);

                return 1;
            }

            console.log("It was off. Now it is on.");
        }

        console.log("Connected already. Change what is in reach and allowed on the Connectors page.");

        return 0;
    }

    const reach = reachOf(connector, await remoteUrls([process.cwd()]));
    const startOff = (connector.sources ?? []).filter(source => source.startsOff).map(source => source.label);

    const saved = await saveChoices(connector, {
        reach,
        sources: Object.fromEntries((connector.sources ?? []).map(source => [source.id, source.startsOff ? "off" : "read"]))
    });

    if ("problem" in saved) {

        console.error(saved.problem);

        return 1;
    }

    console.log(`Connected, every source on Read${startOff.length ? ` but ${joined(startOff, "and")}, which is off` : ""}. `
        + `In reach: ${reach.length ? reach.map(item => connector.reach!.label(item)).join(", ") : "nothing yet - add it on the Connectors page"}.`);
    console.log("Sessions started from now on get the connector tools.");

    return 0;
}

async function main(): Promise<number> {

    const [command, ...rest] = process.argv.slice(2);

    // The version and the help still print on an old Node; nothing else runs.
    const tooOld = nodeTooOld(process.version);

    if (tooOld && !["--version", "-v", "version", "help", "--help", "-h", undefined].includes(command)) {

        console.error(tooOld);

        return 1;
    }

    switch (command) {

        case "start":
            return start(!rest.includes("--no-open"));

        case "stop":
            return stop(rest.includes("--force"));

        case "restart":
            return restart(rest.includes("--open"), rest.includes("--force"));

        case "status":
            return status();

        case "open":
            return openPage(rest[0]);

        case "run":
            return runHere();

        case "doctor": {

            const result = await checkThisMachine();

            console.log(doctorReport(result));

            // Fails when nothing can run, so a script can tell.
            return result.checks.some(check => check.found) ? 0 : 1;
        }

        case "connect":
            return connect(rest[0]);

        case "relay": {

            // A preview behind the phoneRelay feature flag: off, only how to turn it on.
            if (!await relayFlagOn()) {

                // A running server that still has a relay link drops it: its control route checks the flag too.
                const running = readServerFile();

                if (running)
                    await control(running.port, ensureKey(), "POST", "/control/relay/reload").catch(() => undefined);

                console.log(relayFlagOffText());

                return ["help", "--help", undefined].includes(rest[0]) ? 0 : 1;
            }

            const key = ensureKey();
            const saved = readServerFile();

            // Undefined when no server runs: each relay command says what to do then.
            return relayCommand(rest, (method, route) => saved ? control(saved.port, key, method, route) : undefined);
        }

        case "key":
            if (rest[0] !== "reset") {

                console.error("eesha key reset makes a new key. Nothing else is done with the key.");

                return 2;
            }

            return keyReset();

        case "mcp": {

            const at = rest.indexOf("--chat");
            const chatId = at >= 0 ? rest[at + 1] : undefined;

            if (!chatId) {

                console.error("eesha mcp --chat <id> is started by a runtime for the connector tools.");

                return 2;
            }

            return runMcpBridge(chatId, { ask: rest.includes(ASK_FLAG) });
        }

        case "--version":
        case "-v":
        case "version":
            console.log(packageVersion());
            return 0;

        case undefined:
        case "help":
        case "--help":
        case "-h":
            console.log(USAGE);
            return 0;

        default:
            console.error(`Unknown command: ${command}\n`);
            console.error(USAGE);
            return 2;
    }
}

main().then(code => process.exit(code), error => {

    console.error((error as Error).message);
    process.exit(1);
});
