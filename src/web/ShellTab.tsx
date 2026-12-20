import { useCallback, useEffect, useRef, useState } from "react";

import { Button, Select } from "../view/ui";
import { API, type FileItem, type SessionShellView, type ShellChoice, type ToPage } from "../server/protocol";
import { bridge } from "./bridge";
import { ShellScreen } from "./shellTab/ShellScreen";

/*
 * The drawer's Shell tab: the session's own shell, which the person types
 * into. With none running: one of the session's folders, a shell and
 * Start. Running: the
 * terminal, with where it started and End above it. Ended: what it
 * printed stays, and the line above offers the next start.
 *
 * The server keeps the shell (server/sessionShells.ts), so this tab can
 * go away at any time - a closed drawer, a reload - and draws the shell
 * again when it is back.
 */

type ShellMessage = Extract<ToPage, { type: "eesha.shell" }>;

/** In the browser: the shell picked last in this tab. */
const PICK_KEY = "eesha.shellTab";

function savedPick(): string | undefined {

    try {

        return localStorage.getItem(PICK_KEY) ?? undefined;

    } catch {

        return undefined;
    }
}

function savePick(id: string): void {

    try {

        localStorage.setItem(PICK_KEY, id);

    } catch {

        // Private window or blocked storage: the pick lasts until reload.
    }
}

export default function ShellTab() {

    /** The session's shell as the server gave it. `draw` is new each time, so the terminal is drawn afresh. */
    const [shown, setShown] = useState<{ shell?: SessionShellView; draw: number }>();
    const [problem, setProblem] = useState<string>();
    const [choices, setChoices] = useState<ShellChoice[]>([]);
    const [picked, setPicked] = useState(savedPick);
    const [pickedFolder, setPickedFolder] = useState<string>();
    /** The session's folders, the first one first. Nothing: not read yet. */
    const [folders, setFolders] = useState<string[]>();
    const [starting, setStarting] = useState(false);

    /** The terminal on screen takes what the shell prints. */
    const screen = useRef<((message: ShellMessage) => void) | undefined>(undefined);

    /**
     * What the shell printed while an answer from the server is on its way.
     * It can come before the answer does. The terminal drawn from that
     * answer takes these first. Nothing: no answer is waited for.
     */
    const early = useRef<ShellMessage[] | undefined>(undefined);

    /** Counts the requests, so a late answer of an older one is dropped. */
    const asked = useRef(0);

    const ask = useCallback(async (route: string, body: Record<string, unknown> = {}): Promise<void> => {

        const mine = ++asked.current;

        early.current = [];

        const answer = await bridge.request<{ shell?: SessionShellView }>(route, { view: bridge.view, ...body })
            .catch(() => ({ problem: "The server did not answer. Is it still running?", shell: undefined }));

        if (mine !== asked.current)
            return;

        setProblem(answer.problem);

        // Not started, or not read: what is on screen stays.
        if (answer.problem)
            early.current = undefined;
        else
            setShown({ shell: answer.shell, draw: mine });

    }, []);

    useEffect(() => {

        const readFolders = () => void bridge.request<{ entries?: FileItem[] }>(API.files, { view: bridge.view })
            .then(answer => answer.entries && setFolders(answer.entries.map(one => one.path)))
            .catch(() => undefined);

        const off = bridge.onPage(message => {

            // The session's folders may have changed.
            if (message.type === "eesha.hello" || message.type === "eesha.chat")
                readFolders();

            // The page's stream is open again: something printed meanwhile may be missing here.
            if (message.type === "eesha.hello")
                return void ask(API.shell);

            if (message.type !== "eesha.shell")
                return;

            early.current?.push(message);
            screen.current?.(message);

            if (message.ended)
                setShown(now => now?.shell?.id === message.id ? { ...now, shell: { ...now.shell, ended: message.ended } } : now);
        });

        void ask(API.shell);
        readFolders();

        void bridge.request<{ shells?: ShellChoice[] }>(API.shells, { view: bridge.view })
            .then(answer => setChoices(answer.shells ?? []))
            .catch(() => undefined);

        return () => {

            off();
            asked.current++;
        };
    }, [ask]);

    /** The terminal is drawn: it takes what came early, then everything after. */
    const onReady = useCallback((take: ((message: ShellMessage) => void) | undefined) => {

        screen.current = take;

        if (!take)
            return;

        const waiting = early.current ?? [];

        early.current = undefined;

        for (const message of waiting)
            take(message);

    }, []);

    if (!shown)
        return problem ? <p className="eesha-drawer-empty" role="alert">{problem}</p> : null;

    const shell = shown.shell;
    const running = shell && !shell.ended;
    const choice = choices.find(one => one.id === picked) ?? choices[0];
    /** The folder picked, else the last shell's - while it is still one of the session's - else the first. */
    const where = [pickedFolder, shell?.folder].find(one => one !== undefined && folders?.includes(one)) ?? folders?.[0];

    const start = async (): Promise<void> => {

        if (!choice || !where)
            return;

        setStarting(true);
        await ask(API.shellStart, { shell: choice.id, folder: where });
        setStarting(false);
    };

    return (
        <div className="eesha-shell">
            <div className="eesha-shell__head">
                {running
                    ? (
                        <>
                            <span>{shell.label}</span>
                            <span className="eesha-shell__folder" title={shell.folder}>started in {shell.folder}</span>
                            <Button className="eesha-shell__end" size="sm" variant="secondary" fill="outline" title="End this shell and what runs in it" onClick={() => void bridge.request(API.shellEnd, { view: bridge.view, id: shell.id }).catch(() => undefined)}>End shell</Button>
                        </>
                    )
                    : (
                        <>
                            {/* One folder: nothing to pick, so only its path shows. */}
                            {folders && folders.length > 1
                                ? <Select className="eesha-shell__folders" items={folders.map(path => ({ path }))} labelKey="path" valueKey="path" value={where} sort={false} size="sm" hideSearch={folders.length < 8} aria-label="Folder of the shell" onChange={path => setPickedFolder(String(path))} />
                                : <span className="eesha-shell__folder" title={where}>{where ?? (folders ? "This session has no folder." : "")}</span>}
                            <Select className="eesha-shell__pick" items={choices.map(({ id, label }) => ({ id, label }))} labelKey="label" valueKey="id" value={choice?.id} sort={false} size="sm" hideSearch aria-label="Shell" onChange={id => { setPicked(String(id)); savePick(String(id)); }} />
                            <Button size="sm" variant="primary" disabled={!choice || !where || starting} onClick={() => void start()}>Start</Button>
                            {shell?.ended ? <span>Ended, exit code {shell.ended.code}</span> : null}
                        </>
                    )}
            </div>

            {problem ? <p className="eesha-drawer-empty" role="alert">{problem}</p> : null}

            {shell ? <ShellScreen key={shown.draw} shell={shell} onReady={onReady} onGap={() => void ask(API.shell)} onProblem={setProblem} /> : null}
        </div>
    );
}
