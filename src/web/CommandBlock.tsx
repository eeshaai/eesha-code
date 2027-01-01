import React, { useEffect, useRef, useState } from "react";

import Markdown from "../view/Markdown";
import { CommandBlockView } from "../view/ui";
import { API, type FileItem, type RunDone, type ShellChoice } from "../server/protocol";
import { bridge } from "./bridge";
import { endText, shellFor, shownOutput } from "./runOutput";

/*
 * A shell command the agent wrote, with Run. The shell
 * list and Run sit in the block's header beside Copy. Run starts the
 * command once in one of the session's folders - a pop-up asks which when
 * there are several - and what it prints shows under the block as it
 * comes. Nobody types into it; Stop ends it. Nothing is kept: switching
 * sessions or reloading the page stops a run still going.
 *
 * On Windows the block also has Run as admin: the server opens the shell
 * in its own admin window with the command shown, waiting for Enter (see
 * adminWindow.ts). Nothing comes back but whether the window opened.
 *
 * The list also has the machines settings.json
 * names - a Vagrant box, a server over SSH - less the ones the session's
 * workspace hides (docs/phase-2/6-machines.md). A machine is never picked
 * for a block by itself: the person picks it on that block's list, and
 * the next block starts on a shell of this computer again. Run on a
 * machine asks for no folder and has no Run as admin.
 *
 * A failed run gets "Check with <model>" when settings.json names a model
 * for it (`eesha.commandCheck`). The server asks that model, in a hidden
 * session that only reads the session's folders, why the run failed; its
 * answer shows under the output, with a corrected command as a block of
 * its own. Nothing goes to the chat, and Close throws the answer away.
 *
 * The library's CommandBlock draws it. This file starts and stops the run
 * on the server and keeps what it printed.
 */

/** The most output kept under one block. Older text is dropped from the top. */
const OUTPUT_LIMIT = 200_000;

/** In the browser: the shell last picked, so the next block starts on it. */
const SHELL_KEY = "eesha.shell";

/** Before a machine's name in the list's ids, so no machine takes a shell's id. */
const MACHINE_ID = "machine:";

// -------------------------------------------------------------------
// Output of every run, kept here as it arrives. A run's first lines can
// come before the request that started it has answered with its id.
// -------------------------------------------------------------------

interface RunOutput {

    text: string;

    /** Older text was dropped to stay under OUTPUT_LIMIT. */
    cut: boolean;

    done?: RunDone;
}

const outputs = new Map<string, RunOutput>();

const watchers = new Set<() => void>();

let listening = false;

function listen(): void {

    if (listening)
        return;

    listening = true;

    bridge.onPage(message => {

        if (message.type !== "eesha.run")
            return;

        const now = outputs.get(message.id) ?? { text: "", cut: false };
        let text = now.text + (message.text ?? "");
        let cut = now.cut;

        if (text.length > OUTPUT_LIMIT) {

            text = text.slice(text.length - OUTPUT_LIMIT);
            cut = true;
        }

        outputs.set(message.id, { text, cut, done: message.done ?? now.done });

        for (const watcher of watchers)
            watcher();
    });
}

/** The server machine's shells, whether it can open one as admin, the machines this session's workspace offers, and the model a failed run is checked with. */
interface Shells {

    shells: ShellChoice[];

    admin: boolean;

    machines: string[];

    /** The model's name. Not set: no Check button. */
    check?: string;
}

let shellsAsked: Promise<Shells> | undefined;

/**
 * Asks for the list again at the next block: the tab shows another
 * session (its workspace may offer other machines), or machines were added, removed or hidden on this page.
 */
export function forgetShells(): void {

    shellsAsked = undefined;
}

let forgetting = false;

/** The shells on the server's machine and the machines on offer, asked once until {@link forgetShells}. */
function loadShells(): Promise<Shells> {

    if (!forgetting) {

        forgetting = true;

        bridge.onPage(message => {

            if (message.type === "eesha.hello" || message.type === "eesha.chat")
                forgetShells();
        });
    }

    shellsAsked ??= bridge.request<{ shells?: ShellChoice[]; admin?: boolean; machines?: string[]; check?: string }>(API.shells, { view: bridge.view })
        .then(answer => ({ shells: answer.shells ?? [], admin: answer.admin === true, machines: answer.machines ?? [], ...(answer.check ? { check: answer.check } : {}) }))
        .catch(() => {

            shellsAsked = undefined;

            return { shells: [], admin: false, machines: [] };
        });

    return shellsAsked;
}

function savedShell(): string | undefined {

    try {

        return localStorage.getItem(SHELL_KEY) ?? undefined;

    } catch {

        return undefined;
    }
}

function saveShell(id: string): void {

    try {

        localStorage.setItem(SHELL_KEY, id);

    } catch {

        // Private window or blocked storage: the pick lasts until reload.
    }
}

/** The run under this block: where it runs, and its id once the server gave one. */
interface Shown {

    folder: string;

    /** The folder's full path, for the check. Not set on a machine. */
    path?: string;

    id?: string;

    /** The server would not start it. */
    problem?: string;

    /** Opened in an admin window, not run here. */
    admin?: boolean;

    /** Admin: waiting for the person to answer the Windows prompt. */
    waiting?: boolean;

    /** Ran on a machine: `folder` holds its name, and no shell is named after it. */
    machine?: true;
}

/** The check under this block's output - see the note at the top. */
interface Checked {

    /** Its id on the server, for Stop. */
    id: string;

    label: string;

    running: boolean;

    /** The model's answer, in Markdown. */
    answer?: string;

    problem?: string;
}

let checkCount = 0;

export function CommandBlock({ code, language }: { code: string; language: string }) {

    const [shells, setShells] = useState<ShellChoice[]>();
    /** The server can open a shell as admin. */
    const [adminHere, setAdminHere] = useState(false);
    /** The machines on offer, by name. */
    const [machines, setMachines] = useState<string[]>([]);
    /** Picked on this block's own list - a shell's id, or a machine's. Until then, the block's language picks (see `shellFor`). */
    const [picked, setPicked] = useState<string>();
    const [shown, setShown] = useState<Shown>();
    /** The folders the person picks from, and whether the pick opens an admin window. */
    const [picking, setPicking] = useState<{ folders: FileItem[]; admin: boolean }>();
    const [starting, setStarting] = useState(false);
    /** The model a failed run is checked with, by name. */
    const [checkLabel, setCheckLabel] = useState<string>();
    const [checked, setChecked] = useState<Checked>();
    const [, redraw] = useState(0);

    /** The check going now, for Stop when the block goes away. */
    const checking = useRef<string | undefined>(undefined);

    /** The run going now, for Stop when the block goes away. */
    const live = useRef<string | undefined>(undefined);

    useEffect(() => {

        let on = true;

        void loadShells().then(found => {

            if (!on)
                return;

            setShells(found.shells);
            setAdminHere(found.admin);
            setMachines(found.machines);
            setCheckLabel(found.check);
        });

        return () => { on = false; };
    }, []);

    useEffect(() => {

        listen();

        const watcher = (): void => redraw(count => count + 1);

        watchers.add(watcher);

        return () => { watchers.delete(watcher); };
    }, []);

    // Leaving the page part this block is on stops what it started.
    useEffect(() => () => {

        if (live.current) {

            void bridge.request(API.runStop, { view: bridge.view, id: live.current });
            outputs.delete(live.current);
        }

        if (checking.current)
            void bridge.request(API.runCheck, { view: bridge.view, id: checking.current, stop: true });
    }, []);

    const shell = shells && (shells.find(one => one.id === picked) ?? shellFor(shells, language, savedShell()));
    /** The machine picked on this block's list, while the list still offers it. */
    const machine = machines.find(name => MACHINE_ID + name === picked);
    const output = shown?.id ? outputs.get(shown.id) : undefined;
    const running = starting || !!shown?.waiting || (!!shown?.id && !output?.done);

    if (live.current && output?.done)
        live.current = undefined;

    const start = async (folder: FileItem): Promise<void> => {

        if (!shell)
            return;

        setPicking(undefined);
        setStarting(true);

        if (shown?.id)
            outputs.delete(shown.id);

        const answer = await bridge.request<{ id?: string }>(API.run, { view: bridge.view, code, shell: shell.id, folder: folder.path })
            .catch(error => ({ problem: (error as Error).message, id: undefined }));

        setStarting(false);

        if (!answer.id) {

            setShown({ folder: folder.name, path: folder.path, problem: answer.problem ?? "The server did not start it." });
            return;
        }

        live.current = answer.id;
        setShown({ folder: folder.name, path: folder.path, id: answer.id });
    };

    /** Opens the command in an admin window. The server answers once the Windows prompt is answered. */
    const openAdmin = async (folder: FileItem): Promise<void> => {

        if (!shell)
            return;

        setPicking(undefined);

        if (shown?.id)
            outputs.delete(shown.id);

        setShown({ folder: folder.name, admin: true, waiting: true });

        const answer = await bridge.request<{ ok?: boolean }>(API.runAdmin, { view: bridge.view, code, shell: shell.id, folder: folder.path })
            .catch(error => ({ problem: (error as Error).message, ok: undefined }));

        setShown({ folder: folder.name, admin: true, ...(answer.ok ? {} : { problem: answer.problem ?? "The server did not open it." }) });
    };

    /** Runs the command on the machine picked - no folder of this computer is asked for. */
    const startOn = async (name: string): Promise<void> => {

        setStarting(true);

        if (shown?.id)
            outputs.delete(shown.id);

        const answer = await bridge.request<{ id?: string }>(API.run, { view: bridge.view, code, machine: name })
            .catch(error => ({ problem: (error as Error).message, id: undefined }));

        setStarting(false);

        if (!answer.id) {

            setShown({ folder: name, machine: true, problem: answer.problem ?? "The server did not start it." });
            return;
        }

        live.current = answer.id;
        setShown({ folder: name, machine: true, id: answer.id });
    };

    const run = async (admin: boolean): Promise<void> => {

        // A new run makes the last check's answer stale.
        stopCheck();
        setChecked(undefined);

        if (machine && !admin)
            return startOn(machine);

        setStarting(true);

        const answer = await bridge.request<{ entries?: FileItem[] }>(API.files, { view: bridge.view })
            .catch(error => ({ problem: (error as Error).message, entries: undefined }));

        setStarting(false);

        const folders = answer.entries ?? [];

        if (!folders.length)
            return setShown({ folder: "", problem: answer.problem ?? "This session has no folder to run in." });

        if (folders.length === 1)
            return void (admin ? openAdmin : start)(folders[0]!);

        setPicking({ folders, admin });
    };

    /** Asks the model in settings why the run failed. The answer shows under the output. */
    const check = async (): Promise<void> => {

        if (!shown || !checkLabel)
            return;

        const id = `check-${++checkCount}-${Date.now()}`;

        checking.current = id;
        setChecked({ id, label: checkLabel, running: true });

        const answer = await bridge.request<{ answer?: string }>(API.runCheck, {
            view: bridge.view,
            id,
            code,
            language,
            // The text as shown (colours and cursor moves taken out), and why it could not run.
            output: [output?.text ? shownOutput(output.text) : "", (shown.problem ?? output?.done?.problem) ? `Could not run: ${shown.problem ?? output?.done?.problem}` : ""].filter(Boolean).join("\n"),
            ...(output?.done?.code !== undefined && output.done.code !== null ? { exit: output.done.code } : {}),
            ...(shown.machine ? { machine: shown.folder } : { shell: shell?.label, folder: shown.path })
        }).catch(error => ({ problem: (error as Error).message, answer: undefined }));

        if (checking.current !== id)
            return;

        checking.current = undefined;
        setChecked({ id, label: checkLabel, running: false, ...(answer.answer ? { answer: answer.answer } : { problem: answer.problem ?? "The server gave no answer." }) });
    };

    const stopCheck = (): void => {

        if (checking.current)
            void bridge.request(API.runCheck, { view: bridge.view, id: checking.current, stop: true });
    };

    const stop = (): void => {

        if (shown?.id)
            void bridge.request(API.runStop, { view: bridge.view, id: shown.id });
    };

    const close = (): void => {

        if (shown?.id)
            outputs.delete(shown.id);

        stopCheck();
        setChecked(undefined);
        setShown(undefined);
    };

    const done = output?.done;

    return (
        <CommandBlockView
            code={code}
            language={language}
            shells={shells && [...shells, ...machines.map(name => ({ id: MACHINE_ID + name, label: name }))]}
            shell={machine ? MACHINE_ID + machine : shell?.id}
            // A machine picked holds for this block only - the next block starts on a shell here.
            onShell={id => { setPicked(id); if (!id.startsWith(MACHINE_ID)) saveShell(id); }}
            busy={running}
            runDisabled={(!shell && !machine) || running}
            runTitle={machine ? `Run on ${machine}` : shell ? `Run in ${shell.label}` : "Looking for shells…"}
            onRun={() => void run(false)}
            onRunAdmin={adminHere && !machine ? () => void run(true) : undefined}
            runAdminTitle={shell ? `Run as admin in a new ${shell.label} window` : undefined}
            run={shown && (shown.admin
                ? { folder: shown.folder, shell: shell?.label, running: !!shown.waiting, problem: shown.problem, admin: true }
                : {
                    folder: shown.folder,
                    shell: shown.machine ? undefined : shell?.label,
                    running,
                    text: output?.text ? shownOutput(output.text) : undefined,
                    cut: output?.cut,
                    problem: shown.problem ?? done?.problem,
                    ended: done ? endText(done) : undefined,
                    failed: done ? done.code !== 0 : undefined,
                    stopped: done?.stopped
                })}
            onStop={stop}
            onClose={close}
            folders={picking?.folders}
            onFolder={folder => {

                const item = picking?.folders.find(one => one.path === folder.path);

                if (item)
                    void (picking!.admin ? openAdmin : start)(item);
            }}
            onCancelFolder={() => setPicking(undefined)}
            checkLabel={checkLabel}
            onCheck={() => void check()}
            check={checked && {
                label: checked.label,
                running: checked.running,
                answer: checked.answer ? <div className="md-body"><Markdown>{checked.answer}</Markdown></div> : undefined,
                problem: checked.problem
            }}
            onCheckStop={stopCheck}
            onCheckClose={() => { stopCheck(); setChecked(undefined); }} />
    );
}
