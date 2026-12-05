import { useEffect, useMemo, useRef, useState } from "react";

import { API, GitStatus } from "../../server/protocol";
import { bridge } from "../bridge";
import type { TabsState } from "../editorTabs";
import { gitMarks } from "../fileMarks";
import type { View } from "../sideState";

/*
 * The session's repositories: watched while a git view or tab is open,
 * and read for the footer's branch.
 */

export function useRepos(
    viewPlace: { key: string; folders: readonly string[] } | undefined,
    viewShown: (one: View) => boolean,
    tabs: TabsState,
    chatOn: boolean,
    hasFolder: boolean,
    running: boolean) {

    /** The repositories as the Files tree or the Git panel last read them - a file tab's git letter and changed lines. */
    const [repos, setRepos] = useState<GitStatus[]>([]);

    const marks = useMemo(() => gitMarks(repos), [repos]);

    // The server watches the chat's repositories while the Git view, the
    // Files view (its git colors), a git diff tab, an All changes tab or a merge tab is open, and says when one
    // changed. Turned on again when the stream comes back: the server
    // may have restarted.
    const watchGit = viewPlace !== undefined && (viewShown("git") || viewShown("files") || tabs.tabs.some(tab => tab.what.kind === "git" || tab.what.kind === "changes" || tab.what.kind === "merge"));
    const watchKey = viewPlace?.key ?? "";

    useEffect(() => {

        if (!watchGit)
            return;

        const on = () => void bridge.request(API.gitWatch, bridge.viewBody({ on: true }));

        on();

        const offPage = bridge.onPage(message => { if (message.type === "eesha.hello") on(); });

        return () => {

            offPage();
            void bridge.request(API.gitWatch, bridge.viewBody({ on: false }));
        };
    }, [watchGit, watchKey]);

    // The footer's branch: the page reads the repositories itself, so the
    // branch shows without the Git or Files view ever opened.
    // Read again when the session or its folders change, when a turn ends
    // (the agent may have switched branch) and when the stream comes back.
    // The panels' own reads update it too.
    const hasFolderNow = chatOn && hasFolder;

    useEffect(() => {

        setRepos([]);

        if (!hasFolderNow)
            return;

        let gone = false;

        const read = () => void bridge.request<{ repos?: GitStatus[] }>(API.gitStatus, { view: bridge.view })
            .then(answer => { if (!gone && answer.repos) setRepos(answer.repos); })
            .catch(() => undefined);

        read();

        const offPage = bridge.onPage(message => { if (message.type === "eesha.hello") read(); });

        return () => { gone = true; offPage(); };
    }, [hasFolderNow, watchKey]);

    const wasRunning = useRef(running);

    useEffect(() => {

        if (wasRunning.current && !running && hasFolderNow)
            void bridge.request<{ repos?: GitStatus[] }>(API.gitStatus, { view: bridge.view })
                .then(answer => { if (answer.repos) setRepos(answer.repos); })
                .catch(() => undefined);

        wasRunning.current = running;
    }, [running, hasFolderNow]);

    return { repos, setRepos, marks, watchKey };
}
