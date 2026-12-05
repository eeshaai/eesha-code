import { useEffect, useRef, useState } from "react";

import { Button, Input, UiIcon } from "../../view/ui";
import { useFolderBrowser } from "../FolderPicker";

/** The small folder browser under a folder choice. */
export function FolderBrowse({ onPick, onCancel }: { onPick(folder: string): void; onCancel(): void }) {

    const { listing, loading, problem, browse: load } = useFolderBrowser();
    const [typed, setTyped] = useState("");

    /** True once the person types in the box, until they ask for another folder level. */
    const edited = useRef(false);

    // A new folder level: its path in the box - unless the person typed
    // there since asking, so a level that arrives late does not wipe it.
    useEffect(() => {

        if (listing && !edited.current)
            setTyped(listing.path);
    }, [listing]);

    /** Asks for another folder level; its path goes in the box when it comes. */
    const browse = (folder?: string): void => {

        edited.current = false;
        load(folder);
    };

    const top = listing !== undefined && listing.path === "";

    // The top level: the working folders, by their full path, above the drives.
    const working = top ? (listing.working ?? []).map(one => ({ name: one, path: one })) : [];
    const folders = [...working, ...(listing?.entries ?? []).filter(one => !one.file)];

    return (
        <section className="eesha-ws-browse" aria-label="Browse folders">
            <form
                className="eesha-ws-browse-path"
                onSubmit={event => {
                    event.preventDefault();
                    browse(typed.trim() || undefined);
                }}>
                <Button size="sm" fill="ghost" variant="secondary" type="button" aria-label="Up one folder" disabled={!listing || top || loading} onClick={() => browse(listing?.parent || undefined)}>
                    <UiIcon name="arrow-up" />
                </Button>
                <Input size="sm" aria-label="Folder path" placeholder="Type or paste a folder path, then press Enter" value={typed} onChange={event => { edited.current = true; setTyped(event.target.value); }} />
            </form>

            <ul className="eesha-ws-browse-list" aria-busy={loading}>
                {folders.map((one, index) => (
                    <li key={(index < working.length ? "working:" : "") + one.path}>
                        <button type="button" className="eesha-ws-browse-entry" onClick={() => browse(one.path)}>
                            <UiIcon name="folder-open" /> <span>{one.name}</span>
                        </button>
                    </li>
                ))}
                {listing && !top && !folders.length ? <li className="eesha-workspace-quiet">No folders in here.</li> : null}
            </ul>

            {problem ? <p className="eesha-new-spec-problem" role="alert">{problem}</p> : null}

            <div className="eesha-ws-browse-actions">
                {/* Plain buttons: the window's own Add or Save is its one blue button. */}
                <Button size="sm" variant="secondary" fill="ghost" onClick={onCancel}>Cancel</Button>
                <Button size="sm" variant="secondary" fill="outline" disabled={!typed.trim() || loading} onClick={() => onPick(typed.trim())}>Use this folder</Button>
            </div>
        </section>
    );
}
