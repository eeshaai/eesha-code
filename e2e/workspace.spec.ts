import * as path from "path";

import { expect, type Page, test } from "@playwright/test";

import { addWorkspace, consoleErrors, type Eesha, headerPlace, newSpec, openSection, pickPlaceItem, pickRuntime, SESSION_ADDRESS, sessions, specsView, startEesha } from "./eesha";

/*
 * A workspace's own page: opened from the workspace picker in the
 * header, it survives a reload and starts a session in the workspace. It
 * has no heading of its own: the header names the workspace. A spec made
 * from it opens beside the page, which then keeps only the box and
 * Resume, and the spec shows in the Spec explorer.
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

/** The workspace page's box. */
const box = (page: Page) => page.getByRole("region", { name: "Start a session" });

/** The page of a spec's stage that has no session yet: a note for the agent, and Start. */
const specBox = (page: Page) => page.getByRole("textbox", { name: "Optional: anything the agent should know" });

test("the header's workspace menu opens its page, which survives a reload", async ({ page }) => {

    const errors = consoleErrors(page);
    const name = path.basename(eesha.work);

    await page.goto(eesha.url);

    // The header names the only workspace, and the panel lists its sessions.
    await expect(headerPlace(page)).toContainText(name);
    await expect(sessions(page).getByRole("navigation", { name: `Sessions in ${name}` })).toBeVisible();

    await pickPlaceItem(page, "Workspace page");
    // A workspace page is the workspace's name alone: one part, no session.
    await expect(page).toHaveURL(/^https?:\/\/[^/]+\/[a-z0-9-]+(\?|$)/);
    await expect(box(page)).toContainText(`New session in ${name}`);

    await page.reload();
    await expect(box(page)).toBeVisible();
    await expect(headerPlace(page)).toContainText(name);

    // No heading, no Edit or Archive: the header has them. No lists: the panel has them.
    await expect(page.getByRole("heading", { level: 1, name })).toHaveCount(0);
    await expect(page.locator(".eesha-main").getByRole("button", { name: "Edit workspace" })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Recent sessions" })).toHaveCount(0);
    await expect(page.locator(".eesha-main").getByRole("button", { name: /^New spec/ })).toBeVisible();
    await expect(page.locator(".eesha-main").getByRole("button", { name: /^Next work item/ })).toBeVisible();

    expect(errors).toEqual([]);
});

test("a spec made from the page opens at its first stage, and shows in the Spec explorer", async ({ page }) => {

    await page.goto(eesha.url);
    await pickPlaceItem(page, "Workspace page");
    await expect(box(page)).toBeVisible();

    await newSpec(page, "greeting");

    // The page is the first stage's, with only the box for it, and the
    // panel stays. Nothing is written by an agent yet, so no file opens.
    await expect(specBox(page)).toBeVisible();
    await expect(page.getByRole("region", { name: "Editor" })).toHaveCount(0);
    await expect(page.locator(".eesha-main").getByRole("button", { name: /^Next work item/ })).toHaveCount(0);
    await expect(page.locator(".eesha-main").getByRole("button", { name: /^New spec/ })).toHaveCount(0);
    await expect(sessions(page)).toBeVisible();

    // No chat has started yet: a stage in the Spec explorer opens its own
    // page: `/<workspace>?spec=<name>&stage=<stage>`.
    await openSection(page, "Spec explorer");

    const idea = specsView(page).getByRole("link", { name: "Idea" });

    await expect(idea).toHaveAttribute("href", /^\/[^/?]+\?spec=greeting&stage=idea$/);
    await idea.click();

    // Its document shows beside the page.
    const editor = page.getByRole("region", { name: "Editor" });
    const words = page.getByText("idea.md was written by New spec. It has no session.");

    await expect(editor.getByRole("tab", { name: "idea.md · greeting" })).toBeVisible();
    await expect(words).toBeVisible();

    // Maximize: the page and the panel hide, until the same button gives
    // them back. There is no row with a Show the page button.
    await editor.getByRole("button", { name: "Maximize the editor" }).click();
    await expect(words).toBeHidden();
    await expect(specsView(page)).toBeHidden();
    await expect(page.getByRole("button", { name: "Show the page" })).toHaveCount(0);

    await editor.getByRole("button", { name: "Restore the editor" }).click();
    await expect(words).toBeVisible();
    await expect(specsView(page)).toBeVisible();
});

test("the box starts a session in the workspace", async ({ page }) => {

    const name = path.basename(eesha.work);

    await page.goto(eesha.url);
    await pickPlaceItem(page, "Workspace page");
    await expect(page.getByText(`New session in ${name}`)).toBeVisible();

    await pickRuntime(page, "Fake");
    await page.getByRole("textbox", { name: "What do you want to do?" }).fill("hello");
    await box(page).getByRole("button", { name: "Start session", exact: true }).click();

    await expect(page).toHaveURL(SESSION_ADDRESS);
    await expect(headerPlace(page)).toContainText(name);
});
