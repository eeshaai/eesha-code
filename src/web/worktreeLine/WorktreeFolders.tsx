import React, { useEffect, useState } from "react";
import { Button, ConfirmModal } from "../../view/ui";
import { API, type WorktreeFolderView } from "../../server/protocol";
import { bridge } from "../bridge";

/** "12 MB", "340 KB". */
export function size(bytes: number): string {

    if (bytes >= 1024 ** 3)
        return `${(bytes / 1024 ** 3).toFixed(1)} GB`;

    if (bytes >= 1024 ** 2)
        return `${Math.round(bytes / 1024 ** 2)} MB`;

    return `${Math.round(bytes / 1024)} KB`;
}

/**
 * Settings › Storage, under the library's part: every folder under
 * ~/.eesha/wt, whose it is, and how big. A folder nothing uses any more
 * (its workspace was removed by hand, say) can be removed here; a used
 * one is ended with Finish work item instead.
 */
export function WorktreeFolders(): React.JSX.Element {

    const [folders, setFolders] = useState<WorktreeFolderView[] | undefined>();
    const [problem, setProblem] = useState<string | undefined>();
    const [removing, setRemoving] = useState<WorktreeFolderView | undefined>();
    const [round, setRound] = useState(0);

    useEffect(() => {

        let live = true;

        void bridge.request<{ folders?: WorktreeFolderView[] }>(API.worktreeFolders, {})
            .then(answer => { if (live) { setFolders(answer.folders ?? []); setProblem(answer.problem); } })
            .catch(error => { if (live) setProblem((error as Error).message); });

        return () => { live = false; };
    }, [round]);

    const remove = async (folder: WorktreeFolderView): Promise<void> => {

        setRemoving(undefined);

        try {

            const answer = await bridge.request(API.removeWorktreeFolder, { path: folder.path });

            setProblem(answer.problem);

        } catch (error) {

            setProblem(`Could not reach the server: ${(error as Error).message}`);

        } finally {

            setRound(now => now + 1);
        }
    };

    // Settings rows, like the rest of Storage: the folder and a grey line
    // under it (who uses it, its branch, its size), Remove on the right.
    return (
        <section className="ee-settings__group" aria-label="Worktrees">
            <h2 className="ee-settings__heading">Worktrees</h2>
            <p className="ee-settings__quiet">The folders under ~/.eesha/wt. Each open work item with its own worktree has one.</p>
            {problem ? <p className="ee-settings__problem" role="alert">{problem}</p> : null}
            {!folders
                ? <p className="ee-settings__quiet">Loading…</p>
                : !folders.length
                    ? <p className="ee-settings__quiet">None.</p>
                    : (
                        <ul>
                            {folders.map(folder => (
                                <li key={folder.path} className="ee-settings__row">
                                    <div className="ee-settings__row-text">
                                        <span className="ee-settings__row-name ee-settings__path" title={folder.path}>{folder.path}</span>
                                        <span className="ee-settings__row-note">
                                            {folder.owner ?? "Not used"}
                                            {folder.branch ? <> · <code>{folder.branch}</code></> : null}
                                            {` · ${size(folder.bytes)}${folder.more ? "+" : ""}`}
                                        </span>
                                    </div>
                                    {!folder.owner
                                        ? (
                                            <div className="ee-settings__row-control">
                                                <Button size="sm" variant="secondary" fill="outline" onClick={() => setRemoving(folder)}>Remove</Button>
                                            </div>
                                        )
                                        : null}
                                </li>
                            ))}
                        </ul>
                    )}
            {removing
                ? (
                    <ConfirmModal
                        text={`Remove ${removing.path}? Files in it that were not committed are lost. Commits stay in your clone.`}
                        confirm="Remove"
                        onCancel={() => setRemoving(undefined)}
                        onConfirm={() => void remove(removing)} />
                )
                : null}
        </section>
    );
}
