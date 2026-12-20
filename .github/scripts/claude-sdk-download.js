/*
 * Checks, in CI, the way the built package gets Claude's Agent SDK: the
 * download from npm on first use (src/core/agent/providers/claudeProvider/sdkDownload.ts).
 *
 * It bundles that file the way build.js bundles the server (CommonJS, Node,
 * the same __CLAUDE_SDK_FROM__ setting), runs it with a new, empty profile
 * folder, and fails unless the SDK is downloaded and loads with the
 * functions Eesha Code calls.
 *
 * Run from the repository root: node .github/scripts/claude-sdk-download.js
 */

const esbuild = require("esbuild");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const root = path.resolve(__dirname, "..", "..");
const work = fs.mkdtempSync(path.join(os.tmpdir(), "claude-sdk-check-"));
const entry = path.join(work, "entry.ts");
const out = path.join(work, "check.js");

fs.writeFileSync(entry, `
import { useProfileDirectory } from ${JSON.stringify(path.join(root, "src", "core", "loader", "profilePaths"))};
import { importClaudeSdk } from ${JSON.stringify(path.join(root, "src", "core", "agent", "providers", "claudeProvider", "sdkDownload"))};

useProfileDirectory(${JSON.stringify(path.join(work, "profile"))});

importClaudeSdk(text => console.log(text)).then(sdk => {
    const missing = ["query", "deleteSession", "createSdkMcpServer", "tool", "getSessionInfo", "forkSession", "getSessionMessages"]
        .filter(name => typeof sdk[name] !== "function");
    if (missing.length) { console.error("The SDK loaded, but has no " + missing.join(", ")); process.exit(1); }
    console.log("The SDK was downloaded and loads.");
}, error => { console.error(error.message); process.exit(1); });
`);

esbuild.buildSync({
    entryPoints: [entry],
    outfile: out,
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node20",
    minify: true,
    external: ["@anthropic-ai/claude-agent-sdk"],
    define: { __CLAUDE_SDK_FROM__: JSON.stringify("download") }
});

const run = spawnSync(process.execPath, [out], { stdio: "inherit", cwd: work });

process.exit(run.status ?? 1);
