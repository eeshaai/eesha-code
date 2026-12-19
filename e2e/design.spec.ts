import * as fs from "fs";
import * as path from "path";

import { expect, type Page, test } from "@playwright/test";

import { addWorkspace, consoleErrors, type Eesha, pickRuntime, SESSION_ADDRESS, startEesha } from "./eesha";

/*
 * Designs, on the fake runtime: "fake design" makes it write
 * fake-design.html in the session's artifacts folder. A comment on it
 * makes it write the file again, with the next turn's number in it.
 * Changes by hand go to the file with no turn.
 */

let eesha: Eesha;

test.beforeAll(async ({ browser }) => {

    eesha = await startEesha();

    const page = await browser.newPage();

    await page.goto(eesha.url);
    await addWorkspace(page, eesha.work);
    await page.close();
});

test.afterAll(async () => {

    await eesha?.stop();
});

/** A design's frame. While it is drawn again there are two, and the new one does not show yet. */
const SHOWN = "iframe.eesha-design__frame:not(.eesha-design__frame--next)";

const design = (page: Page) => page.frameLocator(SHOWN).first();

/** Clicks the middle of a part, where it is drawn on the canvas. By place: Playwright's own click does not know the canvas's zoom, and the sheet over the design takes the click. */
async function clickOn(page: Page, part: string, times: 1 | 2 = 1): Promise<void> {

    const frame = (await page.locator(SHOWN).first().boundingBox())!;
    const inside = await design(page).locator(part).first().evaluate(el => {

        const at = el.getBoundingClientRect();

        return { x: (at.left + at.width / 2) / innerWidth, y: (at.top + at.height / 2) / innerHeight };
    });

    await page.mouse.click(frame.x + inside.x * frame.width, frame.y + inside.y * frame.height, { clickCount: times });
}

/** Picks from one of the lists in the head: the page, the version or the screen. */
async function choose(page: Page, list: "Page" | "Version" | "Screen", option: string | RegExp): Promise<void> {

    await page.getByRole("combobox", { name: list, exact: true }).click();
    await page.getByRole("option", { name: option, exact: true }).click();
}

const list = (page: Page, name: string) => page.getByRole("combobox", { name, exact: true });

/** The session's fake design, as it is on disk. */
function onDisk(): string {

    const sessions = path.join(eesha.home, ".eesha", "sessions");

    return fs.readdirSync(sessions).map(name => path.join(sessions, name, "fake-design.html")).filter(file => fs.existsSync(file))
        .map(file => fs.readFileSync(file, "utf8")).join("");
}

test("a design opens as a tab with no card at the level that asks every time, takes a comment on a part, and is drawn again", async ({ page }) => {

    const errors = consoleErrors(page);

    await page.goto(eesha.url);
    await page.locator("select").filter({ has: page.locator("option", { hasText: "No workspace" }) }).selectOption({ label: "work" });
    await pickRuntime(page, "Fake");
    await page.getByRole("button", { name: /^Permissions:/ }).click();
    await page.getByRole("menuitemradio").first().click();
    await page.getByRole("textbox", { name: "What do you want to do?" }).fill("fake design");
    await page.getByRole("button", { name: "Start session" }).click();
    await expect(page).toHaveURL(SESSION_ADDRESS);

    await expect(design(page).getByRole("heading", { name: "Version 1" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Allow once" })).toHaveCount(0);

    // Played, its own scripts run and a click picks nothing.
    const box = page.getByPlaceholder("What should change here?");

    await page.getByRole("button", { name: "Play" }).click();
    await expect(page.locator(".eesha-design__layer--there")).toHaveCount(1);
    await clickOn(page, "button");
    await expect(design(page).getByRole("button", { name: "Clicked" })).toBeVisible();
    await expect(box).toHaveCount(0);

    // On the canvas again, the sheet that takes clicks lies over it.
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await expect(design(page).locator("html > div")).not.toHaveCount(0);

    // Otherwise a click picks the part, and the comment box is ready.
    await clickOn(page, "h1");
    await expect(box).toBeFocused();
    await box.fill("Make it smaller");
    await box.press("Control+Enter");

    const thread = page.getByRole("main");

    await expect(thread.getByText("Make it smaller")).toBeVisible();
    await expect(thread.getByText("main > h1").first()).toBeVisible();
    await expect(design(page).getByRole("heading", { name: "Version 2" })).toBeVisible();

    // After a reload the design is still there, drawn.
    await page.reload();
    await expect(design(page).getByRole("heading", { name: "Version 2" })).toBeVisible();

    // A double-click retypes a text, in the file and with no turn.
    await clickOn(page, "h1", 2);
    await page.keyboard.type("Welcome <back>");
    await page.keyboard.press("Enter");
    await expect.poll(onDisk).toContain("<h1>Welcome &lt;back&gt;</h1>");
    await expect(design(page).getByRole("heading", { name: "Welcome <back>" })).toBeVisible();

    // Then controls on the same part and on one after it, whose place moved.
    await page.getByRole("spinbutton", { name: "Size" }).fill("20");
    await expect.poll(onDisk).toContain(`<h1 style="font-size: 20px">`);
    await clickOn(page, "button");
    await page.getByLabel("Background colour").fill("#7c5cff");
    await expect.poll(onDisk).toContain(`<button style="background-color: #7c5cff" id="sign-in"`);

    const undo = page.getByRole("button", { name: "Undo your last change" });

    await undo.click();
    await expect.poll(onDisk).toContain(`<button id="sign-in"`);
    await undo.click();
    await expect.poll(onDisk).toContain("<h1>Welcome");
    await undo.click();
    await expect.poll(onDisk).toContain("<h1>Version 2</h1>");
    await expect(undo).toBeDisabled();
    await expect(thread.getByText(/Fake runtime, turn 3\./)).toHaveCount(0);

    // The other screens are really that wide.
    for (const [name, width] of [["Phone", 390], ["Tablet", 768], ["Desktop", 1280]] as const) {

        await choose(page, "Screen", name);
        await expect.poll(() => design(page).locator("body").evaluate(() => innerWidth)).toBe(width);
    }

    expect(errors).toEqual([]);
});

/** Clicks the middle of a part of the page on top in the prototype. */
async function play(page: Page, part: string): Promise<void> {

    const top = page.locator(".eesha-design__layer--there").last().locator(SHOWN);

    await expect(page.locator(".eesha-design__layer--in, .eesha-design__layer--out, .eesha-design__layer--waits")).toHaveCount(0);

    const frame = (await top.boundingBox())!;
    const inside = await top.contentFrame().locator(part).first().evaluate(el => {

        const at = el.getBoundingClientRect();

        return { x: (at.left + at.width / 2) / innerWidth, y: (at.top + at.height / 2) / innerHeight };
    });

    await page.mouse.click(frame.x + inside.x * frame.width, frame.y + inside.y * frame.height);
}

test("linked pages lie side by side with arrows, play as a prototype, and can be linked by hand", async ({ page }) => {

    const errors = consoleErrors(page);

    await page.goto(eesha.url);
    await page.locator("select").filter({ has: page.locator("option", { hasText: "No workspace" }) }).selectOption({ label: "work" });
    await pickRuntime(page, "Fake");
    await page.getByRole("textbox", { name: "What do you want to do?" }).fill("fake prototype");
    await page.getByRole("button", { name: "Start session" }).click();

    // Both pages in one tab, at the size they are made for, with an arrow from the first to the second.
    const boards = page.locator(".eesha-design__board");

    await expect(boards).toHaveCount(2);
    await expect(list(page, "Screen")).toContainText("Phone");
    await expect(page.locator(".eesha-design__arrow")).toHaveCount(1);
    await expect(page.getByRole("tab", { name: /Design/ })).toHaveCount(1);
    await expect(boards.nth(1).locator(SHOWN).contentFrame().getByRole("heading", { name: "Home" })).toBeVisible();

    // The form is checked before the next page opens, and Back finds what was typed.
    const there = page.locator(".eesha-design__layer--there");
    const top = there.last().locator(SHOWN).contentFrame();

    await page.getByRole("button", { name: "Play" }).click();
    await expect(there).toHaveCount(1);
    await play(page, "button");
    await expect(top.locator("input:invalid")).toBeFocused();
    await page.keyboard.type("me");
    await play(page, "button");
    await expect(there).toHaveCount(2);
    await expect(top.getByRole("heading", { name: "Home" })).toBeVisible();

    // A link to a page that is not there says so, and stays.
    await play(page, "a");
    await expect(page.getByText(/There is no page "Fake reports" yet/)).toBeVisible();

    // A click beside every link shows where they are.
    await play(page, "h1");
    await expect(top.locator("html > div")).toHaveCount(2);
    await play(page, "button");
    await expect(there).toHaveCount(1);
    await expect(top.locator("input")).toHaveValue("me");

    // Linked by hand on the canvas: the second page's title goes to the first.
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await choose(page, "Page", "Fake home");
    await expect(boards).toHaveCount(1);
    await expect(design(page).locator("html > div")).not.toHaveCount(0);
    await clickOn(page, "h1");
    await page.getByRole("combobox", { name: "Click opens" }).click();
    await page.getByRole("option", { name: "Fake login" }).click();

    const home = () => {

        const sessions = path.join(eesha.home, ".eesha", "sessions");

        return fs.readdirSync(sessions).map(name => path.join(sessions, name, "fake-home.html")).filter(file => fs.existsSync(file)).map(file => fs.readFileSync(file, "utf8")).join("");
    };

    await expect.poll(home).toContain(`<h1 data-go="fake-login.html">Home</h1>`);
    await page.getByRole("combobox", { name: "Comes in" }).click();
    await page.getByRole("option", { name: "From below" }).click();
    await expect.poll(home).toContain(`<h1 data-go-with="from-bottom" data-go="fake-login.html">Home</h1>`);
    await page.getByRole("button", { name: "Play" }).click();
    await play(page, "h1");
    await expect(there).toHaveCount(2);
    await expect(top.getByRole("heading", { name: "Log in" })).toBeVisible();

    // The same page at every size, really that wide. A change on one shows on the others.
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await choose(page, "Screen", "All sizes");
    await expect(boards).toHaveCount(3);

    for (const [at, width] of [1280, 768, 390].entries())
        await expect.poll(() => boards.nth(at).locator(SHOWN).contentFrame().locator("body").evaluate(() => innerWidth)).toBe(width);

    await expect(design(page).locator("html > div")).not.toHaveCount(0);
    await clickOn(page, "h1", 2);
    await page.keyboard.type("Start");
    await page.keyboard.press("Enter");

    for (const at of [0, 1, 2])
        await expect(boards.nth(at).locator(SHOWN).contentFrame().getByRole("heading", { name: "Start" })).toBeVisible();


    // Every page at every size.
    await choose(page, "Page", "All pages");
    await expect(boards).toHaveCount(6);
    await expect(page.locator(".eesha-design__arrow")).toHaveCount(6);

    expect(errors).toEqual([]);
});

test("a design system is shared by its pages: changed everywhere or only here, and what is not in it is listed", async ({ page }) => {

    const errors = consoleErrors(page);

    await page.goto(eesha.url);
    await page.locator("select").filter({ has: page.locator("option", { hasText: "No workspace" }) }).selectOption({ label: "work" });
    await pickRuntime(page, "Fake");
    await page.getByRole("textbox", { name: "What do you want to do?" }).fill("fake system");
    await page.getByRole("button", { name: "Start session" }).click();

    const read = (name: string) => {

        const sessions = path.join(eesha.home, ".eesha", "sessions");

        return fs.readdirSync(sessions).map(one => path.join(sessions, one, name)).filter(file => fs.existsSync(file)).map(file => fs.readFileSync(file, "utf8")).join("");
    };

    const boards = page.locator(".eesha-design__board");
    const color = (board: number, part: string, style = "backgroundColor") =>
        boards.nth(board).locator(SHOWN).contentFrame().locator(part).first().evaluate((el, name) => getComputedStyle(el)[name as "color"], style);

    // The buttons stay in one row beside the names of the pages.
    await expect(list(page, "Page")).toContainText("All pages");
    expect(Math.abs((await page.getByRole("button", { name: "Play" }).boundingBox())!.y - (await list(page, "Page").boundingBox())!.y)).toBeLessThan(12);

    // The pages show side by side without the system, each with the shared menu bar.
    await list(page, "Page").click();
    await expect(page.getByRole("option")).toHaveText(["Design system", "All pages", "Sign in", "Account"]);
    await page.keyboard.press("Escape");
    await expect(boards).toHaveCount(2);

    for (const at of [0, 1])
        await expect(boards.nth(at).locator(SHOWN).contentFrame().getByRole("link", { name: "Start" })).toBeVisible();

    // Everywhere: the button changes on both pages, and in the system's file alone.
    await expect(design(page).locator("html > div")).not.toHaveCount(0);
    await clickOn(page, "main .button");
    await expect(page.getByText("Used 5 times on 2 pages")).toBeVisible();
    await page.getByLabel("Background colour", { exact: true }).fill("#117733");
    await expect.poll(() => read("design-system.html")).toContain("background-color: #117733;");
    await expect.poll(() => color(1, "main .button")).toBe("rgb(17, 119, 51)");
    expect(read("sign-in.html")).not.toContain("#117733");

    // Only here: one button, with a value of the system. Then a change everywhere would not show on it, until Reset.
    await page.getByRole("button", { name: "Only here" }).click();
    await page.getByRole("combobox", { name: "Background colour from the system" }).click();
    await page.getByRole("option", { name: /^Text/ }).click();
    await expect.poll(() => read("sign-in.html")).toContain("background-color: var(--color-text)");
    await expect.poll(() => color(0, "main .button")).toBe("rgb(31, 36, 48)");
    expect(await color(1, "main .button")).toBe("rgb(17, 119, 51)");
    await page.getByRole("button", { name: "Everywhere" }).click();
    await page.getByLabel("Background colour", { exact: true }).fill("#aa0000");
    await expect(page.getByText(/Press Reset first/)).toBeVisible();
    await page.getByRole("button", { name: "Reset" }).click();
    await expect.poll(() => read("sign-in.html")).not.toContain("style=\"");
    await expect.poll(() => color(0, "main .button")).toBe("rgb(17, 119, 51)");

    // A text in the shared menu bar changes on both pages.
    await clickOn(page, "nav a", 2);
    await page.keyboard.type("Home");
    await page.keyboard.press("Enter");
    await expect.poll(() => read("design-system.html")).toContain(">Home</a>");
    await expect(boards.nth(1).locator(SHOWN).contentFrame().getByRole("link", { name: "Home" })).toBeVisible();

    // Undo takes the changes back, the latest first, in whichever file. Also when the answer is slow: the next click must not go to the file of the one before.
    await page.route("**/api/design/undo", async route => {

        const response = await route.fetch();

        await new Promise(resolve => { setTimeout(resolve, 500); });
        await route.fulfill({ response });
    });

    const undo = page.getByRole("button", { name: "Undo your last change" });

    await undo.click();
    await expect.poll(() => read("design-system.html")).toContain(">Start</a>");
    await undo.click();
    await expect.poll(() => read("sign-in.html")).toContain("var(--color-text)");
    await undo.click();
    await expect.poll(() => read("sign-in.html")).not.toContain("var(--color-text)");
    await undo.click();
    await expect.poll(() => read("design-system.html")).not.toContain("#117733");
    await expect(undo).toBeDisabled();
    await expect.poll(() => color(1, "main .button")).toBe("rgb(59, 91, 219)");

    // Its own page: every value, and the two on the pages that are not among them.
    await choose(page, "Page", "Design system");
    await expect(boards).toHaveCount(1);
    await expect(design(page).locator("[data-eesha-token]")).toHaveCount(8);
    await expect(page.locator(".eesha-design__loose button")).toHaveText([/#cc3300.*Sign in · Text/, /13px.*Sign in · Text/]);

    // A named value changes on every page.
    await expect(design(page).locator("html > div")).not.toHaveCount(0);
    await clickOn(page, "[data-eesha-token='--color-primary']");
    await page.getByLabel("Value", { exact: true }).fill("#cc3300");
    await expect.poll(() => read("design-system.html")).toContain("--color-primary: #cc3300;");
    await page.getByRole("button", { name: "Cancel" }).click();

    // The same colour is in the system now, so only the size is left. A click goes to it.
    await expect(page.locator(".eesha-design__loose button")).toHaveText([/13px.*Sign in · Text/]);
    await page.locator(".eesha-design__loose button").click();
    await expect(list(page, "Page")).toContainText("Sign in");
    await expect(page.locator(".eesha-design__panel").getByText("Use your work email.")).toBeVisible();
    expect(await color(0, "main .button")).toBe("rgb(204, 51, 0)");

    expect(errors).toEqual([]);
});

test("each change makes a version, which can be looked at, compared and brought back", async ({ page }) => {

    const errors = consoleErrors(page);
    const boards = page.locator(".eesha-design__board");
    const heading = (board: number, name: string) => boards.nth(board).locator(SHOWN).contentFrame().getByRole("heading", { name });

    await page.goto(eesha.url);
    await page.locator("select").filter({ has: page.locator("option", { hasText: "No workspace" }) }).selectOption({ label: "work" });
    await pickRuntime(page, "Fake");
    await page.getByRole("textbox", { name: "What do you want to do?" }).fill("fake design");
    await page.getByRole("button", { name: "Start session" }).click();
    await expect(heading(0, "Version 1")).toBeVisible();

    // One version is no choice. A change by hand makes the second one.
    await expect(list(page, "Version")).toHaveCount(0);
    await expect(design(page).locator("html > div")).not.toHaveCount(0);
    await clickOn(page, "h1", 2);
    await page.keyboard.type("Mine");
    await page.keyboard.press("Enter");
    await expect(list(page, "Version")).toContainText("2 · Now");

    // The AI's change is the third, named by the comment.
    await clickOn(page, "h1");
    await page.getByPlaceholder("What should change here?").fill("Make it smaller");
    await page.getByPlaceholder("What should change here?").press("Control+Enter");
    await expect(heading(0, "Version 2")).toBeVisible();
    await expect(list(page, "Version")).toContainText("3 · Now");
    await list(page, "Version").click();
    await expect(page.getByRole("option")).toHaveText(["3 · Now", "2 · Your changes", "1 · fake design"]);

    // An older one shows, and nothing in it can be picked.
    await page.getByRole("option", { name: "2 · Your changes" }).click();
    await expect(heading(0, "Mine")).toBeVisible();
    await expect(page.locator(".eesha-design__panel").getByText("Version 2")).toBeVisible();
    await expect(page.getByRole("button", { name: "Play" })).toHaveCount(0);
    await expect(design(page).locator("html > div")).not.toHaveCount(0);
    await clickOn(page, "h1");
    await expect(page.getByPlaceholder("What should change here?")).toHaveCount(0);

    // Beside what is there now.
    await page.getByRole("button", { name: "Compare with now" }).click();
    await expect(boards).toHaveCount(2);
    await expect(heading(0, "Mine")).toBeVisible();
    await expect(heading(1, "Version 2")).toBeVisible();
    await expect(page.locator(".eesha-design__name")).toHaveText(["Version 2", "Now"]);
    await page.screenshot({ path: test.info().outputPath("compare.png") });

    // Brought back: it is the design again, and the one before it is kept.
    await page.getByRole("button", { name: "Bring back" }).click();
    await expect(boards).toHaveCount(1);
    await expect(heading(0, "Mine")).toBeVisible();
    await expect(list(page, "Version")).toContainText("4 · Now");
    expect(onDisk()).toContain("<h1>Mine</h1>");

    // It can be changed as before, and the versions are there after a reload.
    await expect(design(page).locator("html > div")).not.toHaveCount(0);
    await clickOn(page, "h1", 2);
    await page.keyboard.type("Again");
    await page.keyboard.press("Enter");
    await expect(list(page, "Version")).toContainText("5 · Now");
    await page.reload();
    await choose(page, "Version", "3 · Make it smaller");
    await expect(heading(0, "Version 2")).toBeVisible();

    expect(errors).toEqual([]);
});

test("a design reaches neither the server nor the chat", async ({ page }) => {

    await page.goto(eesha.url);
    await page.locator("select").filter({ has: page.locator("option", { hasText: "No workspace" }) }).selectOption({ label: "work" });
    await pickRuntime(page, "Fake");
    await page.getByRole("textbox", { name: "What do you want to do?" }).fill("hello");
    await page.getByRole("button", { name: "Start session" }).click();
    await expect(page.getByRole("main").getByText(/Fake answer/)).toBeVisible();

    // Tries the server and the cookie, then acts as the server towards the page.
    const file = path.join(eesha.home, ".eesha", "sessions", "bad-artifacts", "bad.html");

    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `<!DOCTYPE html><h1>Bad</h1><p id="said"></p><script>
        let cookie = "none";
        try { cookie = document.cookie || "empty"; } catch { cookie = "refused"; }
        parent.postMessage({ type: "sendText", text: "SENT BY THE DESIGN" }, "*");
        fetch("/api/chats", { method: "POST", body: "{}" }).then(() => "reached", () => "refused")
            .then(server => { document.getElementById("said").textContent = "cookie " + cookie + ", server " + server; });
    </script>`);

    await page.evaluate(address => {

        const frame = document.createElement("iframe");

        frame.className = "eesha-design__frame";
        frame.src = address;
        frame.style.cssText = "position:fixed;inset:0;width:100%;height:100%;z-index:9";
        document.body.append(frame);
    }, `/api/design?path=${encodeURIComponent(file)}`);

    await expect(design(page).getByText("cookie refused, server refused")).toBeVisible();

    // A message typed after it is answered: the design's would be in the thread by then.
    await page.evaluate(() => document.querySelector("body > iframe.eesha-design__frame")?.remove());
    await page.getByRole("textbox", { name: /^Reply/ }).fill("typed by the person");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("main").getByText(/Fake runtime, turn 2\./)).toBeVisible();
    await expect(page.getByText("SENT BY THE DESIGN")).toHaveCount(0);
});

test("`>design` in the message box lists this session's design and sends it", async ({ page }) => {

    const errors = consoleErrors(page);

    await page.goto(eesha.url);
    await page.locator("select").filter({ has: page.locator("option", { hasText: "No workspace" }) }).selectOption({ label: "No workspace" });
    await pickRuntime(page, "Fake");
    await page.getByRole("textbox", { name: "What do you want to do?" }).fill("fake design");
    await page.getByRole("button", { name: "Start session" }).click();
    await expect(page).toHaveURL(SESSION_ADDRESS);
    await expect(design(page).getByRole("heading", { name: "Version 1" })).toBeVisible();

    const reply = page.getByRole("textbox", { name: /^Reply/ });

    // In no workspace, so the designs of the other tests' sessions are not listed.
    await reply.pressSequentially(">design>");
    await expect(page.getByRole("option")).toHaveCount(1);
    await reply.press("Enter");
    await expect(reply).toHaveValue(/>design>fake-design/);

    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByRole("main").getByText("Also sent to the agent")).toBeVisible();

    expect(errors).toEqual([]);
});
