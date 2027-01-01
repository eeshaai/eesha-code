import { defineConfig } from "vitest/config";

/*
 * The relay end to end: Eesha Code's relay code on the PC side, a phone
 * played in Node, and a real relay in between. Not part of `npm test`:
 * it needs a relay running. CI starts one (.github/workflows/relay.yml);
 * by hand:
 *
 *   cd relay/src/Eesha.Relay && dotnet run
 *   RELAY_URL=http://localhost:5232 RELAY_KEY=dev-registration-key npx vitest run --config relay/e2e/vitest.config.ts
 */
export default defineConfig({

    test: {

        include: ["relay/e2e/**/*.e2e.test.ts"],

        testTimeout: 30_000
    }
});
