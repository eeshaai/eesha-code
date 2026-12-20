import * as fs from "fs";
import * as path from "path";

import { expect, type Page, test } from "@playwright/test";

import { type Eesha, startEesha } from "./eesha";

/*
 * The drawer's Shell tab: pick one of the session's folders, start a shell, type commands. It
 * keeps running over a reload.
 */

let eesha: Eesha;

test.beforeAll(async () => {

    eesha = await startEesha();
});

test.afterAll(async () => {

    await eesha?.stop();
});

const screen = (page: Page) => page.locator(".eesha-shell__screen");

test("a shell starts in the folder picked, takes commands, and is still there after a reload", async ({ page }) => {

    const other = path.join(eesha.home, "other-folder");

    fs.mkdirSync(other);
    fs.writeFileSync(path.join(other, "only-here.txt"), "");

    await page.goto(eesha.url);

    // A session with two folders.
    const { chatId } = await page.evaluate(async folders => (await fetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folders })
    })).json(), [eesha.work, other]);

    await page.goto(`${eesha.origin}/?chat=${chatId}`);

    await page.getByRole("button", { name: "Shell of this session" }).click();

    // Only the session's two folders are offered, the first one picked.
    const folder = page.getByRole("combobox", { name: "Folder of the shell" });

    await expect(folder).toContainText(eesha.work);
    await folder.click();
    await expect(page.getByRole("option")).toHaveText([eesha.work, other]);
    await page.getByRole("option", { name: other }).click();
    await expect(folder).toContainText(other);

    await page.getByRole("button", { name: "Start", exact: true }).click();
    await expect(page.getByText("started in")).toBeVisible();
    await expect(screen(page)).toContainText(/[>$#]/);

    await page.keyboard.type("ls");
    await page.keyboard.press("Enter");
    await expect(screen(page)).toContainText("only-here.txt");

    await page.reload();
    await expect(screen(page)).toContainText("only-here.txt");

    // Ctrl+K and Esc are the shell's while you type in it; Ctrl+J closes the drawer. On a Mac: Cmd.
    await page.keyboard.press("ControlOrMeta+k");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+j");
    await expect(screen(page)).toHaveCount(0);

    await page.getByRole("button", { name: "Shell of this session" }).click();
    await expect(screen(page)).toContainText("only-here.txt");

    await page.getByRole("button", { name: "End shell" }).click();
    await expect(page.getByText(/Ended, exit code/)).toBeVisible();
});
