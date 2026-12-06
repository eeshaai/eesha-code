// eslint-disable-next-line import/no-unassigned-import
import "./homeGuard";

import * as fs from "fs";
import * as path from "path";

import { describe, expect, it } from "vitest";

import { NODE_MIN, nodeTooOld } from "../nodeVersion";

describe("nodeVersion", () => {

    it("lets Node 22.13 and newer through", () => {

        expect(nodeTooOld("v22.13.0")).toBeUndefined();
        expect(nodeTooOld("v22.22.1")).toBeUndefined();
        expect(nodeTooOld("v24.0.0")).toBeUndefined();
    });

    it("stops Node 20 and Node 22 before 22.13, naming both versions", () => {

        expect(nodeTooOld("v20.19.0")).toContain("needs Node.js 22.13 or later. This is Node.js 20.19.0.");
        expect(nodeTooOld("v22.12.0")).toContain("This is Node.js 22.12.0.");
        expect(nodeTooOld("v18.20.4")).toBeDefined();
    });

    it("says the same oldest version as package.json's engines", () => {

        const json = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "..", "package.json"), "utf8")) as { engines: { node: string } };

        expect(json.engines.node).toBe(`>=${NODE_MIN.major}.${NODE_MIN.minor}.0`);
    });
});
