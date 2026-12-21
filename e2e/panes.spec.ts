import { execFileSync } from "child_process";
import * as fs from "fs";
import * as path from "path";

import { expect, type Page, test } from "@playwright/test";

import { addWorkspace, type Eesha, headerPlace, openSection, startEesha } from "./eesha";

/*
 * The Git and Files views of the panel on the left, on a
 * session in a workspace whose folder is a git repository.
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

/**
 * Starts an empty session in the workspace. Nothing is sent, so it is not
 * listed yet and keeps its `/?chat=` address: wait for its Reply box.
 */
async function openSession(page: Page): Promise<void> {

    await page.goto(eesha.url);
    await page.locator("select").filter({ has: page.locator("option", { hasText: "No workspace" }) }).selectOption({ label: "work" });
    await page.getByRole("button", { name: "Start session" }).click();
    await expect(page.getByRole("textbox", { name: /^Reply/ })).toBeVisible();
    await expect(headerPlace(page)).toContainText("work");
}

test("the Git view lists a new file, shows its diff, and commits it", async ({ page }) => {

    fs.writeFileSync(path.join(eesha.work, "hello.txt"), "Hello from the test.\n");

    await openSession(page);
    await openSection(page, "Git");

    const file = page.getByRole("listitem", { name: /hello\.txt/ }).first();

    await expect(file).toBeVisible();

    await file.click();
    await expect(page.getByText("Hello from the test.").first()).toBeVisible();

    await page.getByRole("textbox", { name: "Commit message for work" }).fill("Add hello");
    await page.getByRole("button", { name: "Commit", exact: true }).click();
    await page.getByRole("dialog", { name: "Confirm" }).getByRole("button", { name: "Stage all and commit" }).click();

    await expect.poll(() => execFileSync("git", ["log", "-1", "--format=%s"], { cwd: eesha.work, encoding: "utf8" }).trim()).toBe("Add hello");

    // Nothing is left to commit, and the section says so.
    expect(execFileSync("git", ["status", "--porcelain"], { cwd: eesha.work, encoding: "utf8" })).toBe("");
    await expect(page.getByText("Staged")).toHaveCount(0);
});

test("the Files view opens a file", async ({ page }) => {

    await openSession(page);
    await openSection(page, "Files");

    await page.getByText("readme.txt", { exact: true }).first().click();

    await expect(page.getByText("A test repository.").first()).toBeVisible();
});

test("a Markdown file opens on its Doc view: it is read again when it changes on disk, and it can be edited and saved", async ({ page }) => {

    const notes = path.join(eesha.work, "notes.md");

    fs.writeFileSync(notes, "# Notes\n\nThe first line.\n\n## Part two\n\nThe second line.\n");

    await openSession(page);
    await openSection(page, "Files");

    await page.getByText("notes.md", { exact: true }).first().click();

    // The same view a spec's documents have, with nothing only a spec has.
    const doc = page.getByRole("region", { name: "Document" });

    await expect(doc.getByRole("heading", { name: "Part two" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Leave a note on this block" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Review notes/ })).toHaveCount(0);

    // Changed on disk: shown with no Reload.
    fs.writeFileSync(notes, "# Notes\n\nChanged on disk.\n");
    await expect(doc.getByText("Changed on disk.")).toBeVisible();

    // The Outline button is in the top bar, and shows and hides the outline. No file name or copy button under the document.
    const tools = page.locator(".ee-editor-view__head");
    const outline = page.getByRole("complementary", { name: "Outline" });

    // It starts closed in a narrow editor area.
    await expect(outline).toHaveCount(0);
    await tools.getByRole("button", { name: "Outline", exact: true }).click();
    await expect(outline).toBeVisible();
    await tools.getByRole("button", { name: "Outline", exact: true }).click();
    await expect(outline).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Copy full path" })).toHaveCount(0);
    await expect(page.locator(".phase-panel__footer")).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath("doc-view.png") });

    // Edit, beside the File/Doc switch, then Save writes the file.

    await tools.getByRole("button", { name: "Edit", exact: true }).click();
    await page.screenshot({ path: test.info().outputPath("doc-edit.png") });
    await page.locator(".sdd-doc__editor").fill("# Notes\n\nSaved from the Doc view.\n");
    await tools.getByRole("button", { name: "Save", exact: true }).click();

    await expect.poll(() => fs.readFileSync(notes, "utf8")).toBe("# Notes\n\nSaved from the Doc view.\n");
    await expect(doc.getByText("Saved from the Doc view.")).toBeVisible();
});
