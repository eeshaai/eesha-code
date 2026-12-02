import * as fs from "fs";
import { logger } from "../logging/logger";

/**
 * Whether a path holds real content - the existence check every
 * document gate uses.
 *
 * A zero-byte or whitespace-only file passes `existsSync` but gives the
 * next phase nothing to work from, so "exists" here means "exists and
 * says something". A directory counts by presence alone.
 *
 * Only small files are read for the whitespace check: past a few KB
 * the file has content, and discovery asks this once per artifact per
 * refresh.
 */
export function hasContent(absolute: string): boolean {

    try {

        const stat = fs.statSync(absolute);

        if (stat.isDirectory())
            return true;

        if (stat.size === 0)
            return false;

        if (stat.size > 4096)
            return true;

        return fs.readFileSync(absolute, "utf8").trim().length > 0;

    } catch (error) {

        // Not there is the usual answer and stays quiet. Any other reason -
        // a program holding the file, no permission - is logged: the file
        // counts as missing, and a spec whose idea.md it is drops out of
        // the spec list.
        if ((error as NodeJS.ErrnoException).code !== "ENOENT")
            logger.warning(`Could not read ${absolute}, so it counts as missing: ${(error as Error).message}`);

        return false;
    }
}
