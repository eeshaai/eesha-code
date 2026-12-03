import { EnvService } from "../core/env/envService";
import { profileDenied } from "../core/settings/engineSettings";

/**
 * The environment every shell Eesha Code starts gets - Run on a command
 * block, a background job, a worktree's setup command, a plan's command,
 * a hook: the server's own environment without the names `env.denied` in
 * ~/.eesha/settings.json lists. The same rule the agents get.
 *
 * Read fresh at every start, so a name unticked on the settings page
 * holds from the next command. Throws, saying so, when settings.json
 * cannot be read: a deny list nobody can read must not let every name
 * through.
 */
export function shellEnv(): Record<string, string> {

    let denied: string[];

    try {

        denied = profileDenied();

    } catch (error) {

        throw new Error(`Nothing was started: the environment variables settings.json keeps away from commands could not be read. ${(error as Error).message}`);
    }

    return new EnvService({ denied }).spawnEnv();
}
