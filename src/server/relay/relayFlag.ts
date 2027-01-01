import { logger, messageOf } from "../../core/logging/logger";
import { loadEngineSettings } from "../../core/settings/engineSettings";
import { eeshaHome, eeshaPath } from "../paths";

/*
 * The feature flag that turns the phone relay on: `features.phoneRelay`
 * in the profile's settings.json (~/.eesha/settings.json). Off by
 * default.
 *
 * Off, `eesha relay` only says how to turn it on, and the server never
 * connects to a relay, even when relay.json says on. Only the profile's
 * file counts: a workspace's settings.json is not read here, so a
 * folder you open can never turn the relay on.
 */

/** What `eesha relay` says when the flag is off. */
export function relayFlagOffText(): string {

    return `The phone relay is a preview and is off. To turn it on, add this to ${eeshaPath("settings.json")}:

    "features": { "phoneRelay": true }

Then run eesha relay again. A running Eesha Code picks it up at eesha relay on or setup, or at its next start.`;
}

/** Whether `features.phoneRelay` is on. False when it is off or the settings file cannot be read. */
export async function relayFlagOn(profileDir: string = eeshaHome()): Promise<boolean> {

    try {

        return (await loadEngineSettings(undefined, { profileDir })).features.phoneRelay === true;

    } catch (error) {

        logger.warning(`Eesha Code: settings.json could not be read, so the phone relay stays off. ${messageOf(error)}`);

        return false;
    }
}
