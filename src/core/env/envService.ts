/**
 * The env rule, as a service: one object that answers "what does a
 * child process get" and "read this one name" under the same rule
 * everywhere.
 *
 * One rule: every variable passes, except the names `env.denied` in
 * settings.json lists (Settings > Environment writes that list). The
 * names a program needs to start at all ({@link ALWAYS_PASSED}) pass
 * even when the list names them.
 *
 * A task's own exported env (its declared `env:` plus `.env` values)
 * goes on top and wins over the machine's. A denied name is dropped
 * there too.
 */

/** Where the names and the deny list come from. */
export interface EnvAccess {

    /**
     * The machine environment. Omitted, the real one - the
     * constructor's `process.env` read is the one sanctioned read in
     * the codebase. Tests pass their own.
     */
    env?: Record<string, string | undefined>;

    /** `env.denied` from settings.json. */
    denied: readonly string[];

    /** The task's own exported env (declared `env:` plus `.env` values). Its values win over the machine's. */
    taskEnv?: Readonly<Record<string, string>>;
}

export class EnvService {

    private readonly env: Record<string, string | undefined>;

    /** `env.denied` as every check reads it - see {@link vetoedNames}. */
    private readonly vetoed: Set<string>;

    constructor(private readonly access: EnvAccess) {

        this.env = access.env ?? process.env;
        this.vetoed = vetoedNames(access.denied);
    }

    /**
     * The machine environment as a plain map, undefined values dropped.
     * No deny list: for finding a program on PATH, and for templating,
     * which applies the deny list itself (`configScope.ts`).
     */
    public static machine(): Record<string, string> {

        const env: Record<string, string> = {};

        for (const [name, value] of Object.entries(process.env))
            if (value !== undefined)
                env[name] = value;

        return env;
    }

    /**
     * Only `names`, from the machine environment - the ones that are set.
     * No deny list: for a part that keeps its own fixed list - the plugin
     * sandbox's runtime names, or the one secret a plugin asks for by name.
     */
    public static pick(names: readonly string[]): Record<string, string> {

        const values: Record<string, string> = {};

        for (const name of names) {

            // Own-property: a plain-object env would otherwise answer
            // for `toString` and friends off the prototype.
            const value = Object.prototype.hasOwnProperty.call(process.env, name) ? process.env[name] : undefined;

            if (value !== undefined)
                values[name] = value;
        }

        return values;
    }

    /**
     * What a child process gets - an agent, the MCP servers it starts, a
     * shell Eesha Code starts: the machine environment without the denied
     * names, then the task's own values on top, without the denied names.
     */
    public spawnEnv(): Record<string, string> {

        const env: Record<string, string> = {};

        for (const [name, value] of Object.entries(this.env))
            if (value !== undefined && !this.isDenied(name))
                env[name] = value;

        for (const [name, value] of Object.entries(this.access.taskEnv ?? {}))
            if (!this.isDenied(name))
                env[name] = value;

        return env;
    }

    /** Whether the name has a value to read - the task's or the machine's - denied or not. */
    public isSet(name: string): boolean {

        return this.valueOf(name) !== undefined;
    }

    /**
     * One name's value, or a thrown explanation: a denied name says so,
     * an unset one says so. Set-but-empty is a value someone chose, and
     * comes back as "".
     */
    public resolve(name: string): string {

        if (this.isDenied(name))
            throw new Error(
                `'${name}' is denied by 'env.denied' in settings.json.`);

        const value = this.valueOf(name);

        if (value === undefined)
            throw new Error(
                `The environment variable '${name}' is not set.`);

        return value;
    }

    private isDenied(name: string): boolean {

        return this.vetoed.has(name.toUpperCase());
    }

    /** The task's value when it carries one, the machine's otherwise. */
    private valueOf(name: string): string | undefined {

        if (this.fromTask(name))
            return this.access.taskEnv![name];

        // Own-property here too: a plain-object env would otherwise
        // answer for `toString` and friends off the prototype.
        return Object.prototype.hasOwnProperty.call(this.env, name)
            ? this.env[name]
            : undefined;
    }

    /** Own-property check, so a task env never answers for `toString` and friends. */
    private fromTask(name: string): boolean {

        return !!this.access.taskEnv
            && Object.prototype.hasOwnProperty.call(this.access.taskEnv, name);
    }
}

/**
 * The names that pass even when `env.denied` lists them, and that
 * Settings > Environment does not show: without them no program starts,
 * finds its temp folder, or finds where it keeps its sign-in.
 *
 *   - PATH/PATHEXT: finding and starting any program at all.
 *   - SYSTEMROOT/WINDIR/COMSPEC/SYSTEMDRIVE: Windows builds of Node
 *     and every shell misbehave without them.
 *   - TEMP/TMP/TMPDIR: `os.tmpdir()` on both platforms.
 *   - APPDATA/LOCALAPPDATA/HOME/USERPROFILE/HOMEDRIVE/HOMEPATH: where
 *     `claude`, `copilot` and `kiro-cli` keep their sign-in.
 *
 * Uppercase. Matched case-insensitively, because Windows spells them
 * `Path` and `ComSpec`.
 */
export const ALWAYS_PASSED: ReadonlySet<string> = new Set([
    "PATH",
    "PATHEXT",
    "SYSTEMROOT",
    "WINDIR",
    "COMSPEC",
    "SYSTEMDRIVE",
    "TEMP",
    "TMP",
    "TMPDIR",
    "APPDATA",
    "LOCALAPPDATA",
    "HOME",
    "USERPROFILE",
    "HOMEDRIVE",
    "HOMEPATH"
]);

/** Whether a name always passes - see {@link ALWAYS_PASSED}. */
export function alwaysPasses(name: string): boolean {

    return ALWAYS_PASSED.has(name.toUpperCase());
}

/**
 * `env.denied` as the set every check reads: uppercased, so a name
 * spelled differently than the settings entry cannot dodge it, and
 * without the {@link ALWAYS_PASSED} names. The one place that decides
 * what a denied name means - `configScope.ts` reads it too.
 */
export function vetoedNames(denied: readonly string[]): Set<string> {

    return new Set(denied.map(name => name.toUpperCase()).filter(name => !ALWAYS_PASSED.has(name)));
}
