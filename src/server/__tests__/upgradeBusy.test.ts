import "./homeGuard";
import { describe, expect, it } from "vitest";

import { busyText } from "../eeshaServer/settingsRoutes";

describe("the warning before an upgrade while things run", () => {

    it("says what runs and that the upgrade stops it", () => {

        expect(busyText(1, 0)).toBe("1 session is working. Upgrading stops it.");
        expect(busyText(0, 1)).toBe("1 background job is running. Upgrading stops it.");
        expect(busyText(2, 0)).toBe("2 sessions are working. Upgrading stops them.");
        expect(busyText(2, 3)).toBe("2 sessions are working and 3 background jobs are running. Upgrading stops them.");
    });
});
