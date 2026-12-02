import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { logger } from "../../../core/logging/logger";
import { NodeSpecFiles } from "../NodeSpecFiles";

/**
 * `contents` feeds the walk's `present` set, so an empty document must
 * not be listed or it would tick its stage. Directories list by
 * presence alone.
 */
describe("NodeSpecFiles.contents", () => {

    let root: string;

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), "spec-files-"));
        fs.mkdirSync(path.join(root, "my-spec"));
    });

    afterEach(() => {
        fs.rmSync(root, { recursive: true, force: true });
    });

    it("lists documents that hold content", async () => {

        fs.writeFileSync(path.join(root, "my-spec", "requirements.md"), "# Requirements\n");

        expect(await new NodeSpecFiles(root).contents("my-spec")).toEqual(["requirements.md"]);
    });

    it("does not list an empty or whitespace-only document", async () => {

        fs.writeFileSync(path.join(root, "my-spec", "requirements.md"), "");
        fs.writeFileSync(path.join(root, "my-spec", "design.md"), "  \n\t\n");

        expect(await new NodeSpecFiles(root).contents("my-spec")).toEqual([]);
    });

    it("lists a directory artifact by presence alone", async () => {

        fs.mkdirSync(path.join(root, "my-spec", "contracts"));

        expect(await new NodeSpecFiles(root).contents("my-spec")).toEqual(["contracts"]);
    });

    it("is empty for a folder that is not there", async () => {

        expect(await new NodeSpecFiles(root).contents("no-such-spec")).toEqual([]);
    });
});

/**
 * A folder that cannot be listed drops its specs from that one read. Not
 * being there is normal and quiet; any other reason is logged.
 */
describe("NodeSpecFiles, a folder it cannot read", () => {

    let root: string;

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), "spec-files-"));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        fs.rmSync(root, { recursive: true, force: true });
    });

    it("logs a spec root that is not a folder, and lists nothing", async () => {

        const warning = vi.spyOn(logger, "warning").mockImplementation(() => undefined);
        const file = path.join(root, "not-a-folder");

        fs.writeFileSync(file, "x");

        expect(await new NodeSpecFiles(file).specs()).toEqual([]);
        expect(warning).toHaveBeenCalledWith(expect.stringContaining(`SDD: could not read ${file}`));
    });

    it("logs a spec that is not a folder, and lists nothing in it", async () => {

        const warning = vi.spyOn(logger, "warning").mockImplementation(() => undefined);

        fs.writeFileSync(path.join(root, "my-spec"), "x");

        expect(await new NodeSpecFiles(root).contents("my-spec")).toEqual([]);
        expect(warning).toHaveBeenCalledWith(expect.stringContaining(`SDD: could not read ${path.join(root, "my-spec")}`));
    });

    it("stays quiet about a folder that is not there", async () => {

        const warning = vi.spyOn(logger, "warning").mockImplementation(() => undefined);

        expect(await new NodeSpecFiles(path.join(root, "no-root")).specs()).toEqual([]);
        expect(await new NodeSpecFiles(root).contents("no-such-spec")).toEqual([]);
        expect(warning).not.toHaveBeenCalled();
    });
});
