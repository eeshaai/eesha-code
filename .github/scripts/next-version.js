/*
 * Prints the version the next release gets.
 *
 * It is the version on npm with the minor number plus 1 (3.9.0 -> 3.10.0).
 * To choose another one, such as 5.0.0, put it in package.json: a version
 * higher than npm's is used as it is. A package that is not on npm yet gets
 * package.json's version.
 *
 * Run from the repository root: node .github/scripts/next-version.js
 */

const { execFileSync } = require("child_process");
const path = require("path");

const { name, version: own } = require(path.resolve("package.json"));

function parse(version) {
    const parts = String(version).split(".").map(Number);
    if (parts.length !== 3 || parts.some(part => !Number.isInteger(part) || part < 0))
        throw new Error("Cannot read the version " + version);
    return parts;
}

/** The version on npm, or undefined when the package has never been published. */
function published() {
    try {
        return execFileSync("npm", ["view", name, "version"], { encoding: "utf8", shell: process.platform === "win32" }).trim() || undefined;
    } catch (error) {
        if (/E404/.test(String(error.stderr))) return undefined;
        throw error;
    }
}

/** The next version, from package.json's and npm's. Exported for a quick check by hand. */
function next(ownVersion, npmVersion) {
    const a = parse(ownVersion);
    if (npmVersion === undefined) return a.join(".");
    const b = parse(npmVersion);
    const higher = (a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) > 0;
    return higher ? a.join(".") : `${b[0]}.${b[1] + 1}.0`;
}

module.exports = { next };

if (require.main === module) {
    const onNpm = published();
    const result = next(own, onNpm);
    console.error(`npm has ${onNpm ?? "nothing yet"}, package.json has ${own}, this release is ${result}`);
    console.log(result);
}
