import * as fs from "fs";
import * as path from "path";

import { sameKey } from "./git/repos";

/** A file's name as a key: Windows names do not care about case. */
const nameKey = (name: string): string => process.platform === "win32" ? name.toLowerCase() : name;

/*
 * Watching the files a tab has open in its editor area, so a file that
 * changes on disk is read again without a Reload button.
 *
 * Each file's folder is watched, not the file itself: many programs save
 * a file by writing a new one and renaming it over the old one, and a
 * watch on the old file stops seeing anything after that.
 */
export class FileWatch {

    /** By folder: its watcher, and the files in it that are open, by name. */
    private readonly folders = new Map<string, { watcher: fs.FSWatcher; files: Map<string, { file: string; timer?: ReturnType<typeof setTimeout> }> }>();

    constructor(private readonly changed: (file: string) => void, private readonly quietMs = 150) { }

    /** Watches exactly these files (full paths) from now on. */
    set(files: readonly string[]): void {

        const wanted = new Map<string, Map<string, string>>();

        for (const file of files) {

            const folder = path.dirname(file);
            const names = wanted.get(sameKey(folder)) ?? new Map<string, string>();

            names.set(nameKey(path.basename(file)), file);
            wanted.set(sameKey(folder), names);
        }

        for (const [key, one] of [...this.folders])
            if (!wanted.has(key)) {

                for (const entry of one.files.values())
                    clearTimeout(entry.timer);

                one.watcher.close();
                this.folders.delete(key);
            }

        for (const [key, names] of wanted) {

            const folder = path.dirname([...names.values()][0]!);
            let one = this.folders.get(key);

            if (!one) {

                let watcher: fs.FSWatcher;

                try {

                    watcher = fs.watch(folder);

                } catch {

                    // Not there, or not watchable here: the file is read when it is opened again.
                    continue;
                }

                const made = { watcher, files: new Map<string, { file: string; timer?: ReturnType<typeof setTimeout> }>() };

                watcher.on("change", (_event, name) => {

                    const entry = typeof name === "string" ? made.files.get(nameKey(name)) : undefined;

                    if (!entry)
                        return;

                    clearTimeout(entry.timer);
                    entry.timer = setTimeout(() => this.changed(entry.file), this.quietMs);
                });

                // A folder removed under the watch: it stops quietly.
                watcher.on("error", () => undefined);

                one = made;
                this.folders.set(key, one);
            }

            for (const [name, entry] of [...one.files])
                if (!names.has(name)) {

                    clearTimeout(entry.timer);
                    one.files.delete(name);
                }

            for (const [name, file] of names)
                if (!one.files.has(name))
                    one.files.set(name, { file });
        }
    }

    close(): void {

        this.set([]);
    }
}
