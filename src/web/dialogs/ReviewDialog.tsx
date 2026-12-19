import { useEffect, useMemo, useState } from "react";
import { LibraryReviewDialog } from "../../view/ui";
import { fromServer } from "../../view/hostApi";
import { codeDiffSections } from "../../view/diff/editorDiff";
import { type ReviewFile } from "../../server/protocol";

/** Where the window keeps a file it saw undone: its repository and its path. */
export function reviewKey(root: string, file: string): string {

    return `${root}\n${file}`;
}

/**
 * Review all: every file the last turn changed, each with its own Undo.
 * A file the chat reports undone - from here or from the changed-files
 * bar - says so; the chat may still ask first when a file changed again
 * after the turn.
 */
export function ReviewDialog({ files, onUndo, onClose }: { files: ReviewFile[]; onUndo(file: ReviewFile): void; onClose(): void }) {

    const [undone, setUndone] = useState<ReadonlySet<string>>(new Set());

    // The chat's own "Undone: ..." line is what says a file went back.
    useEffect(() => {

        const onMessage = (event: MessageEvent) => {

            if (!fromServer(event))
                return;

            const message = event.data as { type?: string; meta?: { kind?: string; changed?: { root: string; files: { path: string }[] } } } | undefined;
            const changed = message?.type === "log" && message.meta?.kind === "files.undone" ? message.meta.changed : undefined;

            if (changed)
                setUndone(current => new Set([...current, ...changed.files.map(file => reviewKey(changed.root, file.path))]));
        };

        window.addEventListener("message", onMessage);

        return () => window.removeEventListener("message", onMessage);

    }, []);

    const shown = useMemo(() => files.map(file => {

        const key = reviewKey(file.changed.root, file.file);

        return {
            key,
            path: file.path,
            file: file.file,
            status: file.status,
            sections: file.binary ? [] : codeDiffSections(file.before, file.after),
            beforeText: file.before,
            afterText: file.after,
            isNew: file.before === undefined,
            binary: file.binary,
            undone: undone.has(key)
        };

    }), [files, undone]);

    return (
        <LibraryReviewDialog
            files={shown}
            onUndo={one => {

                const file = files.find(each => reviewKey(each.changed.root, each.file) === one.key);

                if (file)
                    onUndo(file);
            }}
            onClose={onClose} />
    );
}
