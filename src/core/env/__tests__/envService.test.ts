import { describe, expect, it } from "vitest";

import { alwaysPasses, EnvService, vetoedNames } from "../envService";

/**
 * The env rule as a service: every variable passes except the names
 * `env.denied` lists; the names a program needs to start pass even when
 * listed. `resolve` hands over one value or says why not.
 */

describe("spawnEnv", () => {

    it("passes every variable when nothing is denied", () => {

        const service = new EnvService({
            env: { PATH: "C:/bin", JAVA_HOME: "C:/java", HTTPS_PROXY: "http://proxy" },
            denied: []
        });

        expect(service.spawnEnv()).toEqual({ PATH: "C:/bin", JAVA_HOME: "C:/java", HTTPS_PROXY: "http://proxy" });
    });

    it("holds back a denied name", () => {

        const service = new EnvService({
            env: { PATH: "C:/bin", GITHUB_TOKEN: "ghp-x" },
            denied: ["GITHUB_TOKEN"]
        });

        expect(service.spawnEnv()).toEqual({ PATH: "C:/bin" });
    });

    /* A deny that could be dodged by spelling is not a deny. */
    it("matches denied names case-insensitively", () => {

        const service = new EnvService({
            env: { GitHub_Token: "ghp-x", OTHER: "y" },
            denied: ["GITHUB_TOKEN"]
        });

        expect(service.spawnEnv()).toEqual({ OTHER: "y" });
    });

    /* Without them no program starts - so a deny cannot take them away. */
    it("passes the names a program needs to start even when denied, in any spelling", () => {

        const service = new EnvService({
            env: { Path: "C:/bin", ComSpec: "C:/cmd.exe", TEMP: "C:/temp" },
            denied: ["PATH", "comspec", "Temp"]
        });

        expect(service.spawnEnv()).toEqual({ Path: "C:/bin", ComSpec: "C:/cmd.exe", TEMP: "C:/temp" });
    });

    it("layers the task's values on top, task winning", () => {

        const service = new EnvService({
            env: { PATH: "C:/bin", NAME: "machine" },
            denied: [],
            taskEnv: { EXTRA: "added", NAME: "task" }
        });

        expect(service.spawnEnv()).toEqual({ PATH: "C:/bin", NAME: "task", EXTRA: "added" });
    });

    it("drops a denied name from the task's values too", () => {

        const service = new EnvService({
            env: { PATH: "C:/bin" },
            denied: ["SECRET"],
            taskEnv: { SECRET: "task-says-so" }
        });

        expect(service.spawnEnv()).toEqual({ PATH: "C:/bin" });
    });
});

describe("isSet", () => {

    it("is true for a name the task or the machine sets, denied or not", () => {

        const service = new EnvService({
            env: { MACHINE: "m", DENIED: "d", EMPTY: "" },
            denied: ["DENIED"],
            taskEnv: { TASK: "t" }
        });

        expect(service.isSet("MACHINE")).toBe(true);
        expect(service.isSet("TASK")).toBe(true);
        expect(service.isSet("DENIED")).toBe(true);
        expect(service.isSet("EMPTY")).toBe(true);
        expect(service.isSet("workspaceFolder")).toBe(false);
    });

    it("never answers from the object prototype", () => {

        const service = new EnvService({ env: {}, denied: [], taskEnv: {} });

        expect(service.isSet("toString")).toBe(false);
    });
});

describe("resolve", () => {

    it("returns the machine's value", () => {

        const service = new EnvService({ env: { NAME: "yes" }, denied: [] });

        expect(service.resolve("NAME")).toBe("yes");
    });

    it("prefers the task's value over the machine's", () => {

        const service = new EnvService({
            env: { NAME: "machine" },
            denied: [],
            taskEnv: { NAME: "task" }
        });

        expect(service.resolve("NAME")).toBe("task");
    });

    it("throws for a denied name, even when the task carries it", () => {

        const service = new EnvService({
            env: { SECRET: "value" },
            denied: ["secret"],
            taskEnv: { SECRET: "task" }
        });

        expect(() => service.resolve("SECRET")).toThrowError(/denied by 'env\.denied'/);
    });

    it("throws for a name the environment does not set", () => {

        const service = new EnvService({ env: {}, denied: [] });

        expect(() => service.resolve("UNSET")).toThrowError(/'UNSET' is not set/);
    });

    it("returns a set-but-empty value rather than calling it unset", () => {

        const service = new EnvService({ env: { EMPTY: "" }, denied: [] });

        expect(service.resolve("EMPTY")).toBe("");
    });
});

describe("vetoedNames", () => {

    it("uppercases the list and leaves out the names that always pass", () => {

        expect([...vetoedNames(["github_token", "Path", "NPM_TOKEN"])].sort()).toEqual(["GITHUB_TOKEN", "NPM_TOKEN"]);
        expect(alwaysPasses("Path")).toBe(true);
        expect(alwaysPasses("JAVA_HOME")).toBe(false);
    });
});
