import { useState } from "react";

import { EditorFile, type FileSelection, EditorGap, EditorIconButton, EditorPath, EditorView } from "../../view/ui";
import { API } from "../../server/protocol";
import { bridge } from "../bridge";
import { useWordWrap } from "../wordWrap";
import { copy } from "./shared";

export async function readFile(file: string): Promise<string> {

    const answer = await bridge.request<{ text?: string }>(API.explorerFile, { path: file });

    if (answer.text === undefined)
        throw new Error(answer.problem ?? "Could not read the file.");

    return answer.text;
}

/** A file's tab: its path, Find and Copy path, and the file. Picked lines can be asked about. */
export function FileTab({ path, onAsk }: { path: string; onAsk: (path: string, lines: FileSelection) => void }) {

    const [wrap, setWrap] = useWordWrap();

    const [findRequest, setFindRequest] = useState(0);

    return (
        <EditorView
            head={(
                <>
                    <EditorPath parts={path.split(/[\\/]/).filter(Boolean)} title={path} />
                    <EditorGap />
                    <EditorIconButton icon="search" label="Find in file (Ctrl+F)" onClick={() => setFindRequest(value => value + 1)} />
                    <EditorIconButton icon="copy" label="Copy path" onClick={() => copy(path)} />
                </>
            )}>
            <EditorFile
                path={path}
                fetchContent={readFile}
                colors
                find
                findRequest={findRequest}
                status
                wrap={wrap}
                onWrap={setWrap}
                onAddSelection={lines => onAsk(path, lines)}
                addSelectionLabel={(start, end) => start === end ? `Ask about line ${start}` : `Ask about lines ${start}–${end}`} />
        </EditorView>
    );
}
