import * as fs from "fs";
import * as path from "path";
import { sameKey } from "./repos";

/*
 * Watching repositories while a tab's git panel is open.
 */

/** Changes under these parts of `.git` never change what the panel shows. */
export const QUIET = /[\\/]\.git[\\/](objects|logs|lfs|hooks)([\\/]|$)|\.lock$/;

/**
 * Watches repositories while a tab's git panel is open: any change in one
 * calls `changed(root)` once things are quiet for a moment. Changes deep in
 * `.git` (objects, logs) and lock files are left out.
 */
export class RepoWatch {

    private readonly watchers = new Map<string, { watcher: fs.FSWatcher; timer?: ReturnType<typeof setTimeout> }>();

    constructor(private readonly changed: (root: string) => void, private readonly quietMs = 400) { }

    /** Watches exactly these repositories from now on. */
    set(roots: readonly string[]): void {

        const wanted = new Map(roots.map(root => [sameKey(root), root]));

        for (const [key, one] of [...this.watchers])
            if (!wanted.has(key)) {

                clearTimeout(one.timer);
                one.watcher.close();
                this.watchers.delete(key);
            }

        for (const [key, root] of wanted) {

            if (this.watchers.has(key))
                continue;

            let watcher: fs.FSWatcher;

            try {

                watcher = fs.watch(root, { recursive: true });

            } catch {

                // Not watchable here - the Refresh button still works.
                continue;
            }

            const entry: { watcher: fs.FSWatcher; timer?: ReturnType<typeof setTimeout> } = { watcher };

            watcher.on("change", (_event, file) => {

                if (typeof file === "string" && QUIET.test(path.join(root, file)))
                    return;

                clearTimeout(entry.timer);
                entry.timer = setTimeout(() => this.changed(root), this.quietMs);
            });

            // A folder removed under the watch: it stops quietly.
            watcher.on("error", () => undefined);

            this.watchers.set(key, entry);
        }
    }

    close(): void {

        this.set([]);
    }
}
