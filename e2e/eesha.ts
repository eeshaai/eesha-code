import { type ChildProcess, execFileSync, spawn } from "child_process";
import * as crypto from "crypto";
import * as fs from "fs";
import * as net from "net";
import * as os from "os";
import * as path from "path";

import { expect, type Page } from "@playwright/test";

/*
 * Starts Eesha Code for a test file.
 *
 * The server runs from dist/ on a throwaway home folder: its own
 * ~/.eesha with settings that turn on the fake runtime, and a
 * fixed key so the page can be opened with ?key=. A small git repository
 * in that home is the folder the tests work in.
 */

/** The repository root - where dist/cli.js is. */
const ROOT = path.resolve(__dirname, "..");

export interface Eesha {

    /** The page's address with the key, for the first visit. */
    url: string;

    /** The server's address, no key. */
    origin: string;

    /** The throwaway home folder. */
    home: string;

    /** A git repository with one commit, for workspaces. */
    work: string;

    /** Everything the server printed so far. */
    output(): string;

    stop(): Promise<void>;
}

/** A port nothing listens on now. */
async function freePort(): Promise<number> {

    return new Promise((resolve, reject) => {

        const server = net.createServer();

        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {

            const port = (server.address() as net.AddressInfo).port;

            server.close(() => resolve(port));
        });
    });
}

/** A folder with a git repository and one commit. */
function makeRepository(folder: string): void {

    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "readme.txt"), "A test repository.\n");

    const git = (...args: string[]) => execFileSync("git", args, { cwd: folder, stdio: "ignore" });

    git("init", "-q", "-b", "master");

    // The throwaway home has no git name or email, so the repository has its own.
    git("config", "user.name", "Test");
    git("config", "user.email", "test@example.com");

    git("add", ".");
    git("commit", "-q", "-m", "First commit");
}

/** Starts the server and waits until it listens. */
export async function startEesha(settings: Record<string, unknown> = {}): Promise<Eesha> {

    if (!fs.existsSync(path.join(ROOT, "dist", "cli.js")))
        throw new Error("dist/cli.js is missing. Run `npm run build` first.");

    const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "eesha-e2e-")));
    const profile = path.join(home, ".eesha");
    const work = path.join(home, "work");
    const port = await freePort();
    const key = crypto.randomBytes(24).toString("hex");

    fs.mkdirSync(profile, { recursive: true });
    fs.writeFileSync(path.join(profile, "key"), key + "\n");
    fs.writeFileSync(path.join(profile, "settings.json"), JSON.stringify({
        eesha: { port },
        features: { fakeRuntime: true },
        ...settings
    }, null, 2));

    makeRepository(work);

    const child: ChildProcess = spawn(process.execPath, [path.join(ROOT, "dist", "cli.js"), "run"], {
        cwd: os.tmpdir(),
        env: { ...process.env, HOME: home, USERPROFILE: home },
        stdio: ["ignore", "pipe", "pipe"]
    });

    let printed = "";

    child.stdout?.on("data", chunk => printed += String(chunk));
    child.stderr?.on("data", chunk => printed += String(chunk));

    await new Promise<void>((resolve, reject) => {

        const timer = setTimeout(() => reject(new Error(`Eesha Code did not start in time:\n${printed}`)), 30_000);

        const check = () => {

            if (printed.includes("listening on")) {

                clearTimeout(timer);
                resolve();
            }
        };

        child.stdout?.on("data", check);
        child.on("exit", code => {

            clearTimeout(timer);
            reject(new Error(`Eesha Code stopped (exit code ${code}):\n${printed}`));
        });
    });

    const origin = `http://127.0.0.1:${port}`;

    return {
        url: `${origin}/?key=${key}`,
        origin,
        home,
        work,
        output: () => printed,
        stop: async () => {

            if (child.exitCode === null) {

                const exited = new Promise(resolve => child.once("exit", resolve));

                // The server and every program it started (git, runtimes):
                // on Windows a plain kill leaves the children holding the folder.
                if (process.platform === "win32" && child.pid)
                    try { execFileSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch { child.kill(); }
                else
                    child.kill();

                await exited;
            }

            try {

                fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });

            } catch (error) {

                // A folder still held open is left in the temp folder; the test result stands.
                console.warn(`Could not remove ${home}: ${(error as Error).message}`);
            }
        }
    };
}

/** Collects the page's console errors, to check none came. */
/**
 * A session's address: `/<workspace>/<session>`, or `/<workspace>/<spec>/<session>`
 * with a spec beside it, or `/no-workspace/<session>` - the session's
 * part ends with the last part of its id (shared/pageAddress.ts).
 */
export const SESSION_ADDRESS = /\/[a-z0-9-]+\/(?:[^/?]+\/)?[a-z0-9-]*[a-z0-9]{6}(?:\?|$)/;

/** A session's address with `spec` open beside it. */
export function sessionWithSpec(spec: string): RegExp {

    return new RegExp(`/[a-z0-9-]+/${spec}/[^/?]+(\\?|$)`);
}

export function consoleErrors(page: Page): string[] {

    const errors: string[] = [];

    page.on("console", message => {

        if (message.type() === "error")
            errors.push(message.text());
    });

    page.on("pageerror", error => errors.push(error.message));

    return errors;
}

/** Picks a runtime in the compose row's Runtime menu, by the name it shows: "Fake", "Copilot". */
export async function pickRuntime(page: Page, runtime: string): Promise<void> {

    await page.getByRole("button", { name: /^Runtime:/ }).click();
    // An item reads the runtime's name, then a line on what it is.
    await page.getByRole("menuitemradio").filter({ has: page.getByText(runtime, { exact: true }) }).click();
    await expect(page.getByRole("button", { name: `Runtime: ${runtime}` })).toBeVisible();
}

/** Adds a workspace through the Add workspace window, by typing its folder. */
export async function addWorkspace(page: Page, folder: string): Promise<void> {

    await page.getByRole("button", { name: "Add workspace" }).last().click();

    const dialog = page.getByRole("dialog");

    await dialog.getByRole("combobox", { name: "Main folder" }).click();
    // The folder list opens outside the window.
    await page.getByText(/Browse for another/).click();

    // Typed at once, before the first folder list comes: the list must not wipe it.
    await dialog.getByRole("textbox", { name: "Folder path" }).fill(folder);
    await dialog.getByRole("textbox", { name: "Folder path" }).press("Enter");
    await dialog.getByRole("button", { name: "Use this folder" }).click();
    await dialog.getByRole("button", { name: "Add workspace" }).click();

    await expect(dialog).toBeHidden();
}

/** The Session explorer, a view of the panel on the left. */
export function sessions(page: Page) {

    return page.getByRole("region", { name: "Session explorer", exact: true });
}

/** Shows a view of the panel on the left - Git, Files - with its icon on the icon bar, and waits until it shows. */
export async function openSection(page: Page, title: string): Promise<void> {

    const icon = page.getByRole("navigation", { name: "Views" }).getByRole("button", { name: title, exact: true });

    await expect(icon).toBeVisible();

    if (await icon.getAttribute("aria-pressed") !== "true")
        await icon.click();

    await expect(icon).toHaveAttribute("aria-pressed", "true");
}

/** The workspace picker in the header: the workspace's name, and its menu. */
export function headerPlace(page: Page) {

    return page.locator(".eesha-header-place");
}

/** Opens the header's workspace menu, and picks an item. */
export async function pickPlaceItem(page: Page, item: string): Promise<void> {

    await headerPlace(page).click();
    await page.getByRole("menuitem", { name: item, exact: true }).click();
}

/** The Spec explorer, a view of the panel on the left. */
export function specsView(page: Page) {

    return page.getByRole("region", { name: "Spec explorer", exact: true });
}

/**
 * Makes a spec with New spec on the Spec explorer's title row, on the page
 * shown now, then shows the Session explorer again. The spec opens as a tab.
 */
export async function newSpec(page: Page, name: string, ask = "Add a greeting"): Promise<void> {

    await openSection(page, "Spec explorer");
    await specsView(page).getByRole("button", { name: "New spec" }).click();

    const dialog = page.getByRole("dialog");

    await dialog.getByRole("textbox", { name: "The ask" }).fill(ask);
    await dialog.getByRole("textbox", { name: "Spec name" }).fill(name);
    await dialog.getByRole("button", { name: "Create" }).click();

    // The address carries the spec: beside a session in the path, on a
    // workspace page in the query. There the page moves on by itself, to the
    // spec's first stage, and is drawn again on the Spec explorer - so wait
    // for the stage: a click before that is lost.
    await expect(page).toHaveURL(new RegExp(`/${name}/[^/?]+(\\?|$)|[?&]spec=${name}&stage=`));

    await openSection(page, "Session explorer");
}
