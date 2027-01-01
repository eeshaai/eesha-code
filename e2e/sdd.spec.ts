import * as fs from "fs";
import * as path from "path";

import { expect, type Page, test } from "@playwright/test";

import { addWorkspace, consoleErrors, type Eesha, newSpec, openSection, pickPlaceItem, sessions, sessionWithSpec, specsView, startEesha } from "./eesha";

/*
 * A spec run end to end on the fake runtime: every drafting phase runs
 * in a chat of its own, asks its one question there, and writes its
 * document; the implement phase ticks the plan's tasks. Each document
 * opens as a tab of its own when it is written, and the session says
 * which stage comes next.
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

/** The spec folder of `name`. */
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

/** Sets the Permissions level of the chat's runtime, in the chat's box. */
async function setLevel(page: Page, level: RegExp): Promise<void> {

    await page.getByRole("button", { name: /^Permissions:/ }).click();
    await page.getByRole("menuitemradio", { name: level }).click();
}

/** Answers the fake's one question with Answer A. */
async function answerQuestion(page: Page): Promise<void> {

    await page.getByRole("radio", { name: "Answer A" }).check();
    await page.getByRole("button", { name: "Submit" }).click();
}

test("a spec runs every phase on the fake runtime", async ({ page }) => {

    test.setTimeout(180_000);

    const errors = consoleErrors(page);

    await page.goto(eesha.url);
    await pickPlaceItem(page, "Workspace page");
    await newSpec(page, "greeting");

    // No session yet: the page is the stage's own, and nothing runs until Start.
    await expect(page.getByRole("heading", { name: "New requirements session" })).toBeVisible();
    await expect(page).toHaveURL(/[?&]spec=greeting&stage=requirements/);
    await page.screenshot({ path: test.info().outputPath("new-session.png") });

    await start(page, "greeting", "Requirements");

    // Not written yet: no tab, so the session has the whole width.
    await expect(page.getByRole("radio", { name: "Answer A" })).toBeVisible();
    await expect(editor(page)).toHaveCount(0);

    // Written: its tab opens with no click.
    const doc = editor(page).getByRole("region", { name: "Document" });

    await answerQuestion(page);
    await expect(page.getByText("Requirements is done. Design is next.")).toBeVisible({ timeout: 30_000 });
    await expect(editor(page).getByRole("tab", { name: "requirements.md · greeting" })).toBeVisible();
    await expect(doc.getByRole("heading", { name: /Requirement 1: Sample behaviour/ })).toBeVisible();
    await page.screenshot({ path: test.info().outputPath("requirements.png") });

    // The same top bar as any Markdown file: Outline, the path, Edit and the File/Doc switch.
    const bar = editor(page).locator(".ee-editor-view__head");

    await expect(bar.getByRole("navigation", { name: "Path" })).toContainText("requirements.md");
    await expect(bar.getByRole("button", { name: "Outline", exact: true })).toBeVisible();
    await expect(bar.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
    await expect(bar.getByRole("group", { name: "Show" }).getByRole("button", { name: "Doc", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(bar.getByRole("button", { name: /^Review notes/ })).toBeVisible();

    await expect(editor(page).locator(".phase-panel__footer")).toHaveCount(0);

    // The top bar has no Full screen, text size or Reload: the file is read again when it changes.
    await expect(editor(page).getByRole("button", { name: "Full screen" })).toHaveCount(0);
    await expect(editor(page).getByRole("button", { name: "Reload" })).toHaveCount(0);
    await expect(editor(page).getByRole("button", { name: "Bigger text" })).toHaveCount(0);

    const requirements = fs.readFileSync(path.join(specFolder("greeting"), "requirements.md"), "utf8");

    expect(requirements).toContain("### Requirement 1: Sample behaviour");
    expect(requirements).toContain("The person answered the fake question: Answer A.");

    // A file that changes on disk is read again by its tab, with no Reload button.
    fs.appendFileSync(path.join(specFolder("greeting"), "requirements.md"), "\nA line added on disk by the test.\n");
    await expect(doc.getByText("A line added on disk by the test.")).toBeVisible();

    // Design and Tasks: each on its own page first, then in a session of
    // its own. The tabs that are open stay open.
    for (const [title, after] of [["Design", "Tasks"], ["Tasks", "Implementation"]] as const) {

        await start(page, "greeting", title);
        await answerQuestion(page);
        await expect(page.getByText(`${title} is done. ${after} is next.`)).toBeVisible({ timeout: 30_000 });
    }

    for (const name of ["requirements.md · greeting", "design.md · greeting", "tasks.md · greeting"])
        await expect(editor(page).getByRole("tab", { name, exact: true })).toBeVisible();

    expect(fs.existsSync(path.join(specFolder("greeting"), "design.md"))).toBe(true);
    expect(fs.readFileSync(path.join(specFolder("greeting"), "tasks.md"), "utf8")).toContain("## Task Dependency Graph");

    // A citation in the design opens the requirements and scrolls to the cited place: with the tab
    // open already, and with the tab closed first. A long text before the place needs a scroll.
    const reqFile = path.join(specFolder("greeting"), "requirements.md");
    const filler = Array.from({ length: 80 }, (_, line) => `Filler line ${line} of the requirements.`).join("\n\n");

    fs.writeFileSync(reqFile, fs.readFileSync(reqFile, "utf8").replace("### Requirement 1", `${filler}\n\n### Requirement 1`));

    for (const closeFirst of [false, true]) {

        await editor(page).getByRole("tab", { name: "design.md · greeting", exact: true }).click();

        if (closeFirst) {

            await editor(page).getByRole("tab", { name: "requirements.md · greeting", exact: true }).hover();
            await editor(page).getByRole("button", { name: /^Close requirements\.md/ }).first().click();
            await expect(editor(page).getByRole("tab", { name: "requirements.md · greeting", exact: true })).toHaveCount(0);
        }

        await editor(page).getByRole("button", { name: /^Requirements : 1\.1/ }).first().click();
        await expect(editor(page).getByRole("tab", { name: "requirements.md · greeting", exact: true })).toHaveAttribute("aria-selected", "true");
        await expect(editor(page).getByText("Requirement 1: Sample behaviour").first()).toBeInViewport({ timeout: 10_000 });
    }

    // A long tab name stops at a width, and the whole name is in its hover text.
    const longTab = await editor(page).getByRole("tab", { name: "requirements.md · greeting", exact: true }).boundingBox();

    expect(longTab!.width).toBeLessThanOrEqual(201);

    // Implementation: both waves run, one after the other, in the one
    // Implementation chat, and tick their tasks. Its page opens tasks.md,
    // and has the plan's Start button. The page moves to the session.
    await page.getByRole("button", { name: "Go to Implementation" }).click();
    await expect(editor(page).getByRole("tab", { name: "tasks.md · greeting (Implementation)" })).toBeVisible();
    await page.screenshot({ path: test.info().outputPath("implementation.png") });
    await page.locator(".eesha-stage-page").getByRole("button", { name: /^Start Implementation/ }).click();
    await expect(page).toHaveTitle(/greeting · Implementation/);

    const tasks = path.join(specFolder("greeting"), "tasks.md");

    await expect.poll(() => fs.readFileSync(tasks, "utf8"), { timeout: 90_000 }).toContain("- [x] 2. Last sample task");

    const ticked = fs.readFileSync(tasks, "utf8");

    expect(ticked).toContain("- [x] 1.1 First sample task");
    expect(ticked).toContain("- [x] 1.2 Second sample task");

    // A message typed into the Implementation chat runs there - once the
    // spec has stopped working: while a wave runs, SDD refuses it.
    await expect(page.locator(".eesha-next-stage").getByRole("button", { name: "Stop", exact: true })).toBeHidden({ timeout: 30_000 });

    // The Implementation chat runs on the spec's AI: its box has no Model button.
    await expect(page.getByRole("main").getByRole("button", { name: /^Model:/ })).toHaveCount(0);

    const reply = page.getByRole("textbox", { name: /^Reply/ });

    await reply.fill("hello");
    await reply.press("Enter");

    await expect(page.getByText("No tasks were handed over")).toBeVisible();

    // The Spec explorer is a tree: spec, repo, stages, sessions. After a
    // reload with a spec's session open, the lines to that session are open.
    // A phase chat's address is `/<workspace>/<spec>/<session>`.
    await page.reload();

    // A spec's session starts on the Spec explorer after a reload, with no click.
    await expect(page.getByRole("navigation", { name: "Views" }).getByRole("button", { name: "Spec explorer", exact: true })).toHaveAttribute("aria-pressed", "true");

    const tree = specsView(page);
    const spec = tree.getByRole("button", { name: /^greeting/ });

    await expect(spec).toHaveAttribute("aria-expanded", "true");
    await expect(tree.getByRole("link", { name: /^greeting · Implementation/ })).toHaveAttribute("aria-current", "page");
    await expect(tree.getByRole("link", { name: "Design" })).toHaveAttribute("href", /^\/[^/?]+\/greeting\/[^/?]+$/);

    // From here on, each frame drawn: whether the panel is there, has the stages, and marks the one on screen.
    await page.evaluate(() => {

        const seen: string[] = (window as unknown as { seen: string[] }).seen = [];
        const look = (): void => {

            const view = document.querySelector(".eesha-view--specs");

            seen.push(!view ? "no panel" : !view.textContent!.includes("Requirements") ? "no stages" : view.querySelector(".eesha-tree__row--here") ? "stages" : "no line marked");
            requestAnimationFrame(look);
        };

        look();
    });

    // A click on a stage opens its newest session. The tree stays as it is, and the stage's file is in front.
    await tree.getByRole("link", { name: "Design" }).click();
    await expect(page).toHaveTitle(/greeting · Design/);
    await expect(tree.getByRole("link", { name: "Design" })).toHaveAttribute("aria-current", "page");
    await expect(editor(page).getByRole("tab", { name: "design.md · greeting", exact: true })).toHaveAttribute("aria-selected", "true");

    // The panel did not blink: no frame without it, or without its lines.
    expect(await page.evaluate(() => [...new Set((window as unknown as { seen: string[] }).seen)])).toEqual(["stages"]);

    // Its sessions, under it.
    await tree.getByRole("button", { name: "Sessions of Design" }).click();
    await expect(tree.getByRole("link", { name: /^greeting · Design/ })).toHaveAttribute("aria-current", "page");
    await page.screenshot({ path: test.info().outputPath("tree.png") });

    // Search, and Collapse all.
    await tree.getByRole("textbox", { name: "Search specs" }).fill("zzz");
    await expect(tree.getByText("No spec has this word in its name.")).toBeVisible();
    await tree.getByRole("button", { name: "Clear the search" }).click();
    await expect(tree.getByRole("link", { name: "Design", exact: true })).toBeVisible();
    await tree.getByRole("button", { name: "Collapse all" }).click();
    await expect(tree.getByRole("link")).toHaveCount(0);

    // The order: most recent first until A to Z is picked, which stays.
    await tree.getByRole("button", { name: "Sort" }).click();
    await page.screenshot({ path: test.info().outputPath("sort.png") });
    await page.getByRole("menuitem", { name: "A to Z" }).click();
    await expect(tree.getByRole("button", { name: "Sort" })).toHaveAttribute("title", "Sort: A to Z");

    // A pin stays after a reload, and so does the order.
    await spec.hover();
    await tree.getByRole("button", { name: "Pin greeting" }).click();
    await page.reload();
    await openSection(page, "Spec explorer");
    await expect(tree.getByRole("button", { name: "Unpin greeting" })).toBeVisible();
    await expect(tree.getByRole("button", { name: "Sort" })).toHaveAttribute("title", "Sort: A to Z");

    // The Idea has no session: its page says so, and opens its document.
    await tree.getByRole("link", { name: "Idea" }).click();
    await expect(page.getByText("idea.md was written by New spec. It has no session.")).toBeVisible();
    await expect(editor(page).getByRole("tab", { name: "idea.md · greeting" })).toBeVisible();
    await tree.getByRole("link", { name: "Implementation" }).click();
    await expect(page).toHaveTitle(/greeting · Implementation/);

    // The Session explorer lists no session of a spec.
    await openSection(page, "Session explorer");
    await expect(sessions(page).getByText("No sessions here yet.")).toBeVisible();
    await expect(sessions(page).getByRole("link", { name: /^greeting · / })).toHaveCount(0);

    // The session's ⋯ menu opens the wave graph as a tab.
    await page.getByRole("button", { name: "Session actions" }).click();
    await page.getByRole("menuitem", { name: "Wave graph" }).click();
    await expect(editor(page).getByRole("tab", { name: "Wave graph · greeting" })).toHaveAttribute("aria-selected", "true");
    await page.screenshot({ path: test.info().outputPath("waves.png") });

    // The stage's file is not in front now: a button in the session's head shows it.
    await page.locator(".eesha-agent__head").getByRole("button", { name: "tasks.md" }).click();
    await expect(editor(page).getByRole("tab", { name: "tasks.md · greeting (Implementation)" })).toHaveAttribute("aria-selected", "true");

    // The editor area moves to the middle and back.
    const left = async (selector: string) => (await page.locator(selector).first().boundingBox())!.x;

    expect(await left(".eesha-agent__head")).toBeLessThan(await left(".eesha-editor-side"));
    await page.getByRole("button", { name: "Move the editor area to the center" }).click();
    await expect.poll(async () => await left(".eesha-agent__head") > await left(".phase-panel")).toBe(true);
    await page.screenshot({ path: test.info().outputPath("center.png") });
    await page.getByRole("button", { name: "Move the editor area to the right" }).click();
    await expect.poll(async () => await left(".eesha-agent__head") < await left(".phase-panel")).toBe(true);

    // The spec's own lines are in the drawer's Logs, under the spec's name.
    await page.getByRole("button", { name: "Logs of this session" }).click();
    await expect(page.locator(".eesha-logs")).toContainText("greeting · Implementation");
    await page.screenshot({ path: test.info().outputPath("logs.png") });
    await page.getByRole("button", { name: "Logs of this session" }).click();

    // Maximize: the spec takes the row - the chat and the panel on the left
    // hide - until the same button gives them back as they were. There is
    // no row with a button to show the chat: that button is enough.
    const panel = page.locator(".eesha-nav-panel");

    await expect(panel).toBeVisible();

    await editor(page).getByRole("button", { name: "Maximize the editor" }).click();
    await expect(reply).toBeHidden();
    await expect(panel).toBeHidden();
    await page.screenshot({ path: test.info().outputPath("maximized.png") });

    await expect(page.getByRole("button", { name: "Show the chat" })).toHaveCount(0);

    await editor(page).getByRole("button", { name: "Restore the editor" }).click();
    await expect(reply).toBeVisible();
    await expect(panel).toBeVisible();

    // A section's key while maximized ends it and shows the panel with
    // that section open - here Files.
    await editor(page).getByRole("button", { name: "Maximize the editor" }).click();
    await page.keyboard.press("ControlOrMeta+Shift+E");
    await expect(reply).toBeVisible();
    await expect(panel).toBeVisible();
    await openSection(page, "Files");

    expect(errors).toEqual([]);
});

test("at Agent's Choice a phase's write asks with a card in the phase chat", async ({ page }) => {

    test.setTimeout(120_000);

    await page.goto(eesha.url);
    await pickPlaceItem(page, "Workspace page");
    await newSpec(page, "asking");

    // Requirements at Auto: it writes with no card.
    await start(page, "asking", "Requirements");
    await answerQuestion(page);
    await expect(page.getByRole("button", { name: "Go to Design" })).toBeVisible({ timeout: 30_000 });

    // The level is per runtime, for every session on the server: set in
    // this phase chat's box, it holds for the next phase's chat too.
    await setLevel(page, /^Agent's Choice/);
    await expect(page.getByRole("button", { name: /^Permissions: Agent's Choice/ })).toBeVisible();

    await start(page, "asking", "Design");
    await answerQuestion(page);

    const allow = page.getByRole("button", { name: "Allow once" });

    await expect(allow).toBeVisible();
    expect(fs.existsSync(path.join(specFolder("asking"), "design.md"))).toBe(false);

    await allow.click();

    await expect(page.getByRole("button", { name: "Go to Tasks" })).toBeVisible({ timeout: 30_000 });
    expect(fs.existsSync(path.join(specFolder("asking"), "design.md"))).toBe(true);

    // Back to Auto, for whatever runs on this server next.
    await setLevel(page, /^Auto/);
});

test("specs with no change in 28 days wait behind Load older specs", async ({ page }) => {

    const old = path.join(specFolder("ancient-spec"), "idea.md");

    fs.mkdirSync(path.dirname(old), { recursive: true });
    fs.writeFileSync(old, "# Idea\n\nAn old idea.\n");

    const longAgo = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000);

    fs.utimesSync(old, longAgo, longAgo);
    fs.utimesSync(path.dirname(old), longAgo, longAgo);

    await page.goto(eesha.url);
    await pickPlaceItem(page, "Workspace page");
    await openSection(page, "Spec explorer");

    const tree = specsView(page);
    const more = tree.getByRole("button", { name: /^Load older specs/ });

    // The spec of the other test is recent, so it shows; the old one waits.
    await expect(tree.getByRole("button", { name: /^greeting/ })).toBeVisible();
    await expect(more).toBeVisible();
    await expect(tree.getByRole("button", { name: /^ancient-spec/ })).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath("older-hidden.png") });

    // A search looks in all of them.
    await tree.getByRole("textbox", { name: "Search specs" }).fill("ancient");
    await expect(tree.getByRole("button", { name: /^ancient-spec/ })).toBeVisible();
    await tree.getByRole("button", { name: "Clear the search" }).click();
    await expect(tree.getByRole("button", { name: /^ancient-spec/ })).toHaveCount(0);

    await more.click();
    await expect(tree.getByRole("button", { name: /^ancient-spec/ })).toBeVisible();
    await expect(more).toHaveCount(0);

    // The choice is not kept: a reload hides them again.
    await page.reload();
    await openSection(page, "Spec explorer");
    await expect(tree.getByRole("button", { name: /^Load older specs/ })).toBeVisible();
    await expect(tree.getByRole("button", { name: /^ancient-spec/ })).toHaveCount(0);
});
