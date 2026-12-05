import * as fs from "fs";
import * as path from "path";

import { expect, test } from "@playwright/test";

import { consoleErrors, type Eesha, startEesha } from "./eesha";

/*
 * The settings pages. Only what is saved in the throwaway home is
 * changed. The Connect windows are not opened: they would sign in with
 * this machine's real az and gh accounts.
 */

let eesha: Eesha;

test.beforeAll(async () => {

    eesha = await startEesha();
});

test.afterAll(async () => {

    await eesha?.stop();
});

/** The saved settings file, read again. */
function saved(): { eesha?: { theme?: string; fontSize?: number } } {

    return JSON.parse(fs.readFileSync(path.join(eesha.home, ".eesha", "settings.json"), "utf8"));
}

test("General saves the look and the text size", async ({ page }) => {

    const errors = consoleErrors(page);

    await page.goto(eesha.url);
    await page.goto(`${eesha.origin}/settings/general`);

    await page.getByText("Light", { exact: true }).click();
    await expect.poll(() => saved().eesha?.theme).toBe("light");

    await page.getByText("A+", { exact: true }).click();
    await expect.poll(() => saved().eesha?.fontSize).toBe(17);

    await page.getByText("Reset to 16px").click();
    await expect.poll(() => saved().eesha?.fontSize ?? 16).toBe(16);

    expect(errors).toEqual([]);
});

test("every settings section opens", async ({ page }) => {

    test.setTimeout(120_000);

    const errors = consoleErrors(page);

    await page.goto(eesha.url);

    // Features opens only with ?showFF typed in the address.
    await page.goto(`${eesha.origin}/settings/features?showFF`);
    await expect(page).toHaveURL(/\/settings\/features\?showFF$/);
    await expect(page.getByRole("main").getByText(/Features/).first()).toBeVisible();

    // The menu has no Features item, not even on the Features page.
    await expect(page.getByRole("link", { name: "Features (Experimental)", exact: true })).toHaveCount(0);

    // Without it, its address opens General and the menu has no Features.
    await page.goto(`${eesha.origin}/settings/features`);
    await expect(page).toHaveURL(/\/settings\/general$/);
    await expect(page.getByRole("link", { name: "Features (Experimental)", exact: true })).toHaveCount(0);

    for (const [link, address] of [
        ["Runtimes", "/settings/runtimes"],
        ["Storage", "/settings/storage"],
        ["Connectors", "/settings/connectors"]
    ] as const) {

        // The icon bar has a Connectors link too: click the one in the settings menu.
        await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: link, exact: true }).click();
        await expect(page).toHaveURL(new RegExp(`${address}$`));
        await expect(page.getByRole("main").getByText(link).first()).toBeVisible();
    }

    // The connectors page checks the az and gh sign-ins first, which can take a while.
    await expect(page.getByRole("main").getByText("Azure DevOps").first()).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole("main").getByText("GitHub").first()).toBeVisible({ timeout: 60_000 });

    expect(errors).toEqual([]);
});
