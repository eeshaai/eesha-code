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

    // The cards come at once. Who is signed in to az and gh follows.
    await expect(page.getByRole("main").getByText("Azure DevOps").first()).toBeVisible();
    await expect(page.getByRole("main").getByText("GitHub").first()).toBeVisible();

    expect(errors).toEqual([]);
});

test("the Connectors page has a switch for each connector, and one turned off stays off", async ({ page }) => {

    const errors = consoleErrors(page);

    await page.goto(eesha.url);
    await page.goto(`${eesha.origin}/settings/connectors`);

    for (const title of ["Azure DevOps", "GitHub", "Memory", "Background jobs", "Skills", "Designs"])
        await expect(page.getByLabel(`Use ${title}`, { exact: true })).toHaveCount(1);

    const saved = () => JSON.parse(fs.readFileSync(path.join(eesha.home, ".eesha", "settings.json"), "utf8")).eesha?.connectors;
    const github = page.getByLabel("Use GitHub", { exact: true });
    const card = page.getByRole("listitem", { name: "GitHub", exact: true });

    // Off: only the switch. On, before it is connected: it says so, and what to do next.
    await expect(github).not.toBeChecked();
    await expect(card.getByText("Not connected")).toHaveCount(0);

    await github.dispatchEvent("click");
    await expect(github).toBeChecked();
    await expect(card.getByText("Not connected")).toBeVisible();
    expect(saved()).toEqual({ github: { enabled: true } });

    await github.dispatchEvent("click");
    await expect(github).not.toBeChecked();
    await expect(card.getByText("Not connected")).toHaveCount(0);
    expect(saved()).toBeUndefined();

    const designs = page.getByLabel("Use Designs", { exact: true });

    await expect(designs).toBeChecked();

    // The switch is drawn over a hidden checkbox, so it is clicked as an event.
    await designs.dispatchEvent("click");
    await expect(designs).not.toBeChecked();
    expect(saved()).toEqual({ design: { enabled: false } });

    await page.reload();
    await expect(designs).not.toBeChecked();
    await expect(designs).toBeEnabled();

    await designs.dispatchEvent("click");
    await expect(designs).toBeChecked();
    expect(saved()).toBeUndefined();

    expect(errors).toEqual([]);
});
