import * as path from "path";

import { expect, type Page, test } from "@playwright/test";

import { addWorkspace, consoleErrors, type Eesha, headerPlace, newSpec, openSection, pickPlaceItem, pickRuntime, SESSION_ADDRESS, sessions, specsView, startEesha } from "./eesha";

/*
 * A workspace's own page: opened from the workspace picker in the
 * header, it survives a reload and starts a session in the workspace. It
 * has no heading of its own: the header names the workspace. A spec made
 * from it opens beside the page, which then keeps only the box and
 * Resume, and the spec shows in the Sessions view.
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

/** The pane beside a spec no chat has worked on yet: a note for its next phase. */
const specBox = (page: Page) => page.getByRole("region", { name: "Start the spec" });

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

test("a spec made from the page opens beside it, and shows in the Sessions view", async ({ page }) => {

    await page.goto(eesha.url);
    await pickPlaceItem(page, "Workspace page");
    await expect(box(page)).toBeVisible();

    await newSpec(page, "greeting");

    // The spec opens as a tab; beside it the page shows only the box for
    // the spec's next phase, and the panel stays too.
    await expect(page.getByRole("region", { name: "Editor" }).getByRole("tab", { name: /greeting/ })).toBeVisible();
    await expect(specBox(page)).toBeVisible();
    await expect(page.locator(".eesha-main").getByRole("button", { name: /^Next work item/ })).toHaveCount(0);
    await expect(page.locator(".eesha-main").getByRole("button", { name: /^New spec/ })).toHaveCount(0);
    await expect(sessions(page)).toBeVisible();

    // No chat has started yet: the Specs view's card opens the spec as a
    // tab on this workspace's page: `/<workspace>?spec=<name>`.
    await openSection(page, "Specs");
    await expect(specsView(page).getByRole("article", { name: "greeting" }).getByRole("link", { name: "Open", exact: true }))
        .toHaveAttribute("href", /^\/[^/?]+\?spec=greeting$/);
    await openSection(page, "Sessions");

    // Maximize: the page and the panel hide, until the same button gives
    // them back. There is no row with a Show the page button.
    await page.getByRole("region", { name: "Editor" }).getByRole("button", { name: "Maximize the editor" }).click();
    await expect(specBox(page)).toBeHidden();
    await expect(sessions(page)).toBeHidden();
    await expect(page.getByRole("button", { name: "Show the page" })).toHaveCount(0);

    await page.getByRole("region", { name: "Editor" }).getByRole("button", { name: "Restore the editor" }).click();
    await expect(specBox(page)).toBeVisible();
    await expect(sessions(page)).toBeVisible();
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
