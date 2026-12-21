import * as fs from "fs";
import * as path from "path";

import { expect, type Page, test } from "@playwright/test";

import { addWorkspace, consoleErrors, type Eesha, newSpec, pickPlaceItem, pickRuntime, SESSION_ADDRESS, sessionWithSpec, startEesha } from "./eesha";

/*
 * A spec's sessions, on the fake runtime: a stage's file as a tab beside
 * its session, a stage whose turn has not come, the button that brings a
 * file back, and `>spec` in the message box - its lists, its actions, and
 * a normal chat tied to a spec.
 */

let eesha: Eesha;

test.beforeAll(async ({ browser }) => {

    // Fake is the default runtime: a spec's phases run on the default,
    // since the built-in styles name no runtime and the spec page has no
    // runtime picker.
    eesha = await startEesha({ ai: { "ai@1": { provider: "fake" } } });

    const page = await browser.newPage();

    await page.goto(eesha.url);
    await addWorkspace(page, eesha.work);
    await page.close();
});

test.afterAll(async () => {

    await eesha?.stop();
});

function specFolder(name: string): string {

    return path.join(eesha.work, ".eesha", "specs", name);
}

/** The editor area: the spec's files, and any other open file. */
function editor(page: Page) {

    return page.getByRole("region", { name: "Editor" });
}

/**
 * Starts a stage from its own page. From the session of the stage before
 * it, "Go to <stage>" leads there. The page then moves to the new session.
 */
async function start(page: Page, spec: string, stage: string): Promise<void> {

    const go = page.getByRole("button", { name: `Go to ${stage}` });
    const begin = page.getByRole("button", { name: `Start ${stage}` });

    await expect(go.or(begin)).toBeVisible({ timeout: 30_000 });

    if (await go.isVisible())
        await go.click();

    await begin.click();
    await expect(page).toHaveTitle(new RegExp(`${spec} · ${stage}`));
    await expect(page).toHaveURL(sessionWithSpec(spec));
}

/**
 * Types an action's whole path and runs it. With the path typed out the
 * list still offers its row, so the first Enter picks the row and the
 * second runs it - as after picking it from the list by hand.
 */
async function runAction(page: Page, text: string): Promise<void> {

    const reply = page.getByRole("textbox", { name: /^Reply/ });

    await reply.fill(text);
    await expect(page.getByRole("option", { name: new RegExp(`^${text.split(">").pop()}`) })).toBeVisible();

    // Until the box is empty: the action ran. An Enter that comes while
    // the list is still settling does nothing, so it is pressed again.
    for (let press = 0; press < 4; press++) {

        await reply.press("Enter");
        await page.waitForTimeout(400);

        if (await reply.inputValue().catch(() => "") === "")
            return;
    }

    throw new Error(`'${text}' did not run.`);
}

/** Answers the fake's one question with Answer A. */
async function answerQuestion(page: Page): Promise<void> {

    await page.getByRole("radio", { name: "Answer A" }).check();
    await page.getByRole("button", { name: "Submit" }).click();
}

test("a stage's file opens beside its session, and comes back with one click", async ({ page }) => {

    test.setTimeout(180_000);

    const errors = consoleErrors(page);
    const reply = page.getByRole("textbox", { name: /^Reply/ });

    await page.goto(eesha.url);
    await pickPlaceItem(page, "Workspace page");
    await newSpec(page, "greeting");

    // A stage whose turn has not come has no box, only the way to the one that comes first.
    const stage = new URL(page.url());

    await expect(page.getByRole("button", { name: "Start Requirements" })).toBeVisible();
    stage.search = "?spec=greeting&stage=tasks";
    await page.goto(stage.toString());
    await expect(page.getByRole("heading", { name: "Requirements comes first" })).toBeVisible();
    await expect(page.locator(".eesha-stage-page").getByRole("textbox")).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath("comes-first.png") });
    await page.getByRole("button", { name: "Go to Requirements" }).click();

    // What is typed goes with the first message.
    await page.getByRole("textbox", { name: "Optional: anything the agent should know" }).fill("Keep it short");
    await start(page, "greeting", "Requirements");
    await expect(page.getByRole("main").getByText("Keep it short").first()).toBeVisible();
    await answerQuestion(page);

    await start(page, "greeting", "Design");
    await answerQuestion(page);
    await expect(page.getByRole("button", { name: "Go to Tasks" })).toBeVisible({ timeout: 30_000 });
    expect(fs.existsSync(path.join(specFolder("greeting"), "design.md"))).toBe(true);

    // The head names the spec, the repo and the stage.
    await expect(page.getByText(`greeting / ${path.basename(eesha.work)} / Design`)).toBeVisible();

    // A phase chat opened with no spec in its address opens its file by
    // itself: `/<workspace>/<spec>/<session>` made `/<workspace>/<session>`.
    const address = new URL(page.url());
    const [place, , session] = address.pathname.split("/").filter(Boolean);

    address.pathname = `/${place}/${session}`;
    await page.goto(address.toString());

    const design = editor(page).getByRole("tab", { name: "design.md · greeting" });

    await expect(design).toBeVisible();

    // The file's button shows only while the file is not in front, and brings it back.
    const back = page.locator(".eesha-agent__head").getByRole("button", { name: "design.md" });

    await expect(back).toHaveCount(0);
    await page.getByRole("button", { name: "Hide editor" }).click();
    await expect(back).toBeVisible();
    await back.click();
    await expect(design).toBeVisible();
    await expect(back).toHaveCount(0);

    // Closed, with no tab left: the same button opens it. The ⋯ menu opens another stage's file.
    await design.hover();
    await editor(page).getByRole("button", { name: /^Close / }).first().click();
    await expect(editor(page)).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath("closed.png") });
    await back.click();
    await expect(design).toBeVisible();
    await expect(editor(page).getByText("A sample design document")).toBeVisible();
    await expect(editor(page).getByText("Not written yet")).toHaveCount(0);

    // Loaded again with the file closed: nothing runs, so nothing says "working", and the next stage is still offered.
    await design.hover();
    await editor(page).getByRole("button", { name: /^Close / }).first().click();
    await expect(editor(page)).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("region", { name: "Spec explorer" }).getByRole("link", { name: "Tasks" })).toContainText("now");
    await expect(page.getByRole("button", { name: "Go to Tasks" })).toBeVisible();
    await back.click();
    await expect(editor(page).getByText("A sample design document")).toBeVisible();

    await page.getByRole("button", { name: "Session actions" }).click();
    await page.screenshot({ path: test.info().outputPath("menu.png") });
    await expect(page.getByRole("menuitem", { name: /^Open / })).toHaveText([/idea\.md/, /requirements\.md/, /design\.md/]);
    await page.getByRole("menuitem", { name: "Open requirements.md" }).click();
    await expect(editor(page).getByRole("tab", { name: "requirements.md · greeting" })).toHaveAttribute("aria-selected", "true");

    // >spec>new in the message box opens New spec with the text, and sends nothing.
    await reply.fill(">spec>new Say goodbye too");
    await reply.press("Enter");

    const dialog = page.getByRole("dialog");

    await expect(dialog.getByRole("textbox", { name: "The ask" })).toHaveValue("Say goodbye too");
    await expect(page.getByRole("main").getByText(">spec>new Say goodbye too")).toHaveCount(0);

    await dialog.getByRole("textbox", { name: "Spec name" }).fill("goodbye");
    await dialog.getByRole("button", { name: "Create" }).click();

    await expect(page).toHaveURL(/\/goodbye\/[^/?]+(\?|$)|[?&]spec=goodbye/);
    expect(fs.readFileSync(path.join(specFolder("goodbye"), "idea.md"), "utf8")).toContain("Say goodbye too");

    expect(errors).toEqual([]);
});

test(">spec in a normal chat lists the specs, runs their actions, and ties the chat to a spec", async ({ page }) => {

    test.setTimeout(120_000);

    const errors = consoleErrors(page);

    // A normal session in the workspace, on the fake runtime.
    await page.goto(eesha.url);
    await pickPlaceItem(page, "Workspace page");
    await pickRuntime(page, "Fake");
    await page.getByRole("textbox", { name: "What do you want to do?" }).fill("hello");
    await page.getByRole("button", { name: "Start session" }).click();
    await expect(page).toHaveURL(SESSION_ADDRESS);

    const normal = page.url();
    const reply = page.getByRole("textbox", { name: /^Reply/ });
    const tied = page.getByText("Tied to spec");

    // Not tied to a spec yet: no line.
    await expect(tied).toHaveCount(0);

    // The list: spec at the first level, then the specs, then one spec's rows.
    await reply.fill(">spec>");

    const list = page.getByRole("listbox").last();

    await expect(list.getByRole("option", { name: /^new/ })).toBeVisible();
    await expect(list.getByRole("option", { name: /^greeting/ })).toBeVisible();

    await reply.fill(">spec>greeting>");
    await expect(list.getByRole("option", { name: /^requirements/ })).toBeVisible();
    await expect(list.getByRole("option", { name: /^resume/ })).toBeVisible();
    await page.screenshot({ path: test.info().outputPath("picker.png") });
    await reply.press("Escape");

    // watch: the chat is tied, and its line says so. Nothing is sent.
    await runAction(page, ">spec>greeting>watch");

    await expect(tied).toBeVisible();
    await expect(page.getByRole("main").getByText(">spec>greeting>watch")).toHaveCount(0);

    // It is still tied after a reload, and has no untie button.
    await page.reload();
    await expect(tied).toBeVisible();
    await expect(page.getByRole("button", { name: "Untie this chat from the spec" })).toHaveCount(0);

    // open: the spec as a tab beside this chat - still tied, and Open spec
    // shows once the spec is not beside the chat.
    const openSpec = page.getByRole("button", { name: "Open spec", exact: true });

    await runAction(page, ">spec>greeting>open");
    await expect(editor(page).getByRole("tab", { name: /greeting/ })).toBeVisible();
    await expect(tied).toBeVisible();
    await expect(openSpec).toHaveCount(0);
    await page.getByRole("button", { name: "Hide editor" }).click();
    await expect(openSpec).toBeVisible();

    // A document goes to the agent with the message.
    await reply.fill("Read >spec>greeting>design and say hello");
    await reply.press("Enter");
    await expect(page.getByRole("main").getByText("Read >spec>greeting>design and say hello")).toBeVisible();

    // resume: the page goes to the spec's newest phase chat.
    await expect(reply).toBeEnabled({ timeout: 30_000 });
    await runAction(page, ">spec>greeting>resume");
    await expect(page).toHaveTitle(/greeting · Requirements|greeting · Design/);
    expect(page.url()).not.toBe(normal);

    expect(errors).toEqual([]);
});
