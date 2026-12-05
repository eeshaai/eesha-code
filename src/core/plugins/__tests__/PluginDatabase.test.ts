import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PluginDatabase } from "../PluginDatabase";

let dir: string;
let database: PluginDatabase;

beforeEach(() => {

    dir = fs.mkdtempSync(path.join(os.tmpdir(), "eesha-plugin-db-"));
    database = new PluginDatabase(path.join(dir, "plugins"));
});

afterEach(() => {

    database.close();
    fs.rmSync(dir, { recursive: true, force: true });
});

describe("PluginDatabase", () => {

    it("gives a plugin tables that persist, in a file named after it", async () => {

        const db = database.for("greet");

        await db.run("CREATE TABLE greetings (id INTEGER PRIMARY KEY, name TEXT)");

        const inserted = await db.run("INSERT INTO greetings (name) VALUES (?)", ["World"]);

        expect(inserted.changes).toBe(1);
        expect(await db.get("SELECT name FROM greetings WHERE id = ?", [inserted.lastInsertRowid])).toEqual({ name: "World" });
        expect(await db.all("SELECT name FROM greetings")).toEqual([{ name: "World" }]);
        expect(fs.existsSync(path.join(dir, "plugins", "greet.db"))).toBe(true);
    });

    it("binds named params from an object", async () => {

        const db = database.for("greet");

        await db.run("CREATE TABLE t (a TEXT, b INTEGER)");
        await db.run("INSERT INTO t (a, b) VALUES ($a, $b)", { $a: "x", $b: 2 });

        expect(await db.get("SELECT a, b FROM t")).toEqual({ a: "x", b: 2 });
    });

    it("keeps two plugins apart - one cannot see the other's tables", async () => {

        await database.for("one").run("CREATE TABLE secrets (v TEXT)");

        await expect(database.for("two").all("SELECT * FROM secrets")).rejects.toThrow(/no such table/);
    });

    it("refuses a name that is not a plugin id, so a path cannot be smuggled in", () => {

        expect(() => database.pathFor("../run")).toThrow(/not a plugin id/);
    });

    it("surfaces a bad statement as a rejection, not a crash", async () => {

        await expect(database.for("greet").run("NOT SQL")).rejects.toThrow();
    });

    it("refuses SQL that reaches another file: another plugin's, or one made anywhere", async () => {

        await database.for("one").run("CREATE TABLE secrets (v TEXT)");
        await database.for("one").run("INSERT INTO secrets VALUES ('kept')");

        const other = database.pathFor("one");
        const made = path.join(dir, "made-anywhere.db");
        const two = database.for("two");

        for (const sql of [
            `ATTACH DATABASE '${other}' AS x`,
            "attach ? as x",
            `/* hidden */ ATTACH '${made}' AS y`,
            `-- it's here\nATTACH '${made}' AS y`,
            "DETACH x",
            `VACUUM INTO '${made}'`,
            "SELECT load_extension('evil')"
        ])
            await expect(two.run(sql, sql.includes("?") ? [other] : undefined), sql).rejects.toThrow(/its SQL runs on its own file only/);

        expect(fs.existsSync(made)).toBe(false);
    });

    it("still takes the words inside a value or a comment", async () => {

        const db = database.for("notes");

        await db.run("CREATE TABLE notes (text TEXT) -- attach nothing here");
        await db.run("INSERT INTO notes VALUES ('attach the file; vacuum into the bag')");

        expect(await db.all("SELECT text FROM notes")).toEqual([{ text: "attach the file; vacuum into the bag" }]);
    });
});
