import React, { useEffect, useRef, useState } from "react";

import { BlameCard, type FileBlame } from "../view/ui";
import { API, type GitBlame, type GitBlameCommit, type GitCommitDetails } from "../server/protocol";
import { bridge } from "./bridge";
import { blameWhen, blameWords, commitFacts } from "./diffTabs";

/*
 * Who changed each line, for a file tab with the blame switch on: git's
 * blame of the file, read when the switch is on and again when its
 * repository changes, and the grey words FileViewer shows at the end of
 * the cursor line. Resting on the words shows a card with the commit; its
 * whole message and its line counts are read the first time a card shows.
 */

/** A commit's details as read for its card, or why they could not be read. */
type CommitRead = GitCommitDetails | { problem: string };

/** Where the file is: its repository, and its path there. */
export interface BlameAt {

    root: string;

    path: string;
}

/** Git's blame of a file, or why it could not be read. Read while `on`, again when the repository changes and when `again` changes. */
function useBlameRead(at: BlameAt | undefined, on: boolean, again: unknown): GitBlame | { problem: string } | undefined {

    const [read, setRead] = useState<GitBlame | { problem: string } | undefined>();

    const root = at?.root;
    const path = at?.path;

    useEffect(() => {

        setRead(undefined);

        if (!on || !root || path === undefined)
            return;

        let live = true;

        const load = () => void bridge.request<Partial<GitBlame>>(API.gitBlame, bridge.viewBody({ root, path }))
            .then(answer => {

                if (live)
                    setRead(answer.lines && answer.commits ? { lines: answer.lines, commits: answer.commits } : { problem: answer.problem ?? "Could not read who changed each line." });
            })
            .catch(() => { if (live) setRead({ problem: "Could not reach the server." }); });

        load();

        // The server says which repository changed while the Git or Files view, or a git tab, is open.
        const off = bridge.onPage(message => {

            if ((message.type === "eesha.gitChanged" && message.root === root) || message.type === "eesha.hello")
                load();
        });

        return () => { live = false; off(); };

    }, [on, root, path, again]);

    return read;
}

/** A commit's card. It asks for the commit's details the first time it shows. */
function CommitCard({ commit, read, onShow, onOpenCommit }: { commit: GitBlameCommit; read?: CommitRead; onShow(): void; onOpenCommit(): void }) {

    useEffect(() => onShow(), []); // eslint-disable-line react-hooks/exhaustive-deps

    const facts = read && "files" in read ? commitFacts(read) : undefined;

    return (
        <BlameCard
            author={commit.author}
            when={blameWhen(commit.at)}
            id={commit.short}
            subject={commit.subject}
            {...(facts ?? {})}
            onOpenCommit={onOpenCommit}
            onCopyId={() => void navigator.clipboard?.writeText(commit.hash)} />
    );
}

/**
 * FileViewer's `blame` for a file: who last changed the cursor line. None
 * while the switch is off or no repository holds the file. `agentAdded`:
 * the lines the agent's AI diff added, so a line not committed yet says it
 * is the agent's. `again`: a new value reads the blame again (the file
 * was written). `onOpenCommit`: the card's "Open the commit's changes".
 */
export function useFileBlame({ at, on, agentAdded, again, onOpenCommit }: {
    at: BlameAt | undefined;
    on: boolean;
    agentAdded: ReadonlySet<number> | undefined;
    again: unknown;
    onOpenCommit(root: string, hash: string): void;
}): ((line: number) => FileBlame | undefined) | undefined {

    const read = useBlameRead(at, on, again);

    const [commits, setCommits] = useState<Record<string, CommitRead>>({});
    const asked = useRef(new Set<string>());

    const root = at?.root;

    // Another repository: the commits read so far are not its own.
    useEffect(() => {

        setCommits({});
        asked.current = new Set();

    }, [root]);

    if (!on || !root || !read)
        return undefined;

    if ("problem" in read) {

        const problem = read.problem;

        return () => ({ text: problem });
    }

    const readCommit = (hash: string) => {

        if (asked.current.has(hash))
            return;

        asked.current.add(hash);

        bridge.request<Partial<GitCommitDetails>>(API.gitCommitFiles, bridge.viewBody({ root, hash }))
            .then(answer => setCommits(now => ({
                ...now,
                [hash]: answer.files ? { files: answer.files, message: answer.message ?? "" } : { problem: answer.problem ?? "Could not read the commit." }
            })))
            .catch(() => asked.current.delete(hash));
    };

    return line => {

        const words = blameWords(read, line, agentAdded, Date.now());

        if (!words)
            return undefined;

        const commit = words.commit;

        if (!commit)
            return { text: words.text, ...(words.tone ? { tone: words.tone } : {}) };

        return {
            text: words.text,
            card: <CommitCard commit={commit} read={commits[commit.hash]} onShow={() => readCommit(commit.hash)} onOpenCommit={() => onOpenCommit(root, commit.hash)} />
        };
    };
}
