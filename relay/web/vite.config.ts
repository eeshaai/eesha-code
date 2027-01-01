import * as path from "path";
import { fileURLToPath } from "url";

import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const here = path.dirname(fileURLToPath(import.meta.url));

/*
 * Builds the phone app into the relay's wwwroot, which the relay serves.
 *
 * `npm run dev` serves it on port 5173 and passes /hub and /api to a relay
 * running on this machine (dotnet run, port 5232). Open
 * http://localhost:5173 - Web Crypto works on localhost without https.
 */
export default defineConfig({

    plugins: [react()],

    build: {

        outDir: path.resolve(here, "../src/Eesha.Relay/wwwroot"),

        emptyOutDir: true,

        sourcemap: false
    },

    server: {

        // The relay code shared with Eesha Code lives two folders up.
        fs: { allow: [path.resolve(here, "../..")] },

        proxy: {

            "/hub": { target: "http://localhost:5232", ws: true },

            "/api": "http://localhost:5232"
        }
    },

    test: {

        include: ["src/**/*.test.ts"]
    }
});
