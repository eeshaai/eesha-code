/*
 * The oldest Node that runs Eesha Code. The server uses the SQLite that
 * comes with Node: Node 20 does not have it, and before 22.13 it needs a
 * flag to turn it on. Without this check the server dies at start with a
 * message about a missing module that tells the person nothing.
 *
 * package.json's "engines" says the same version; a test keeps them equal.
 * npm only warns about "engines" and installs anyway, so the command checks
 * again itself.
 */

export const NODE_MIN = { major: 22, minor: 13 };

/** What to tell the person when this Node is too old to run Eesha Code, or nothing when it is new enough. */
export function nodeTooOld(version: string): string | undefined {

    const [major, minor] = version.replace(/^v/, "").split(".").map(Number);

    if (major > NODE_MIN.major || (major === NODE_MIN.major && minor >= NODE_MIN.minor))
        return undefined;

    return `Eesha Code needs Node.js ${NODE_MIN.major}.${NODE_MIN.minor} or later. This is Node.js ${version.replace(/^v/, "")}. Install a newer Node from https://nodejs.org and run eesha again.`;
}
