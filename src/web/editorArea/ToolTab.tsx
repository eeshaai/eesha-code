import { useCallback, useEffect, useState } from "react";

import { DiffCounts, EditorDiff, EditorFile, EditorGap, EditorIconButton, EditorPath, EditorView } from "../../view/ui";
import { useDiffCounts, useEditorDiffText } from "../../view/diff/editorDiff";
import { API } from "../../server/protocol";
import { bridge } from "../bridge";
import { DiffNav, LayoutSwitch, useChangeCount, useChangeFocus, useSpaceOnly } from "../diffParts";
import type { EditorTab, TabWhat } from "../editorTabs";
import type { TabHelp } from "./shared";

/** One whole text of a chat's tool call, read from the file kept beside the chat. `arg`: of its input, only that argument. */
export async function readToolText(what: ToolWhat, part: "input" | "output", arg?: string): Promise<string> {

    const answer = await bridge.request<{ text?: string; problem?: string }>(API.toolText, {
        view: bridge.view,
        chatId: what.chatId,
        callId: what.callId,
        part,
        ...(arg !== undefined ? { arg } : {})
    });

    if (answer.text === undefined)
        throw new Error(answer.problem ?? "Could not read the text.");

    return answer.text;
}

export type ToolWhat = Extract<TabWhat, { kind: "tool" }>;

/**
 * A tool call's whole text: what it returned or one argument it was
 * given, with Find and line numbers - or an edit's old text against its
 * new one, as a diff. The chat's row shows only the first and last lines.
 */
export function ToolTab({ tab, what, help }: { tab: EditorTab; what: ToolWhat; help: TabHelp }) {

    const [findRequest, setFindRequest] = useState(0);
    const ask = what.ask;

    // An edit's two texts, read once when the tab shows.
    const [sides, setSides] = useState<{ before: string; after: string }>();
    const [problem, setProblem] = useState<string>();

    useEffect(() => {

        if (ask.part !== "diff")
            return;

        let live = true;

        Promise.all([readToolText(what, "input", ask.before), readToolText(what, "input", ask.after)]).then(
            ([before, after]) => { if (live) setSides({ before, after }); },
            (error: Error) => { if (live) setProblem(error.message); });

        return () => { live = false; };

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tab.id]);

    const diffText = useEditorDiffText(sides, { ignoreSpace: help.ignoreSpace });
    const counts = useDiffCounts(sides);
    const changeCount = useChangeCount(diffText);
    const nav = useChangeFocus(changeCount);
    const spaces = useSpaceOnly(sides, help.ignoreSpace);
    const fetchText = useCallback(() => readToolText(what, ask.part === "input" ? "input" : "output", ask.part === "input" ? ask.arg : undefined), [tab.id]); // eslint-disable-line react-hooks/exhaustive-deps

    const shows = ask.part === "output" ? "Output" : ask.part === "input" ? ask.arg : "Old text against new text";

    return (
        <EditorView
            head={(
                <>
                    <EditorPath parts={[what.subject, shows]} title={tab.tip} />
                    {counts ? <DiffCounts added={counts.added} removed={counts.removed} /> : null}
                    <EditorGap />
                    {ask.part === "diff"
                        ? (
                            <>
                                <DiffNav
                                    count={changeCount}
                                    focused={nav.focus?.index}
                                    onStep={nav.step}
                                    spaces={spaces}
                                    ignoreSpace={help.ignoreSpace}
                                    onIgnoreSpace={help.onIgnoreSpace} />
                                <LayoutSwitch layout={help.layout} onLayout={help.onLayout} />
                            </>
                        )
                        : <EditorIconButton icon="search" label="Find (Ctrl+F)" onClick={() => setFindRequest(value => value + 1)} />}
                </>
            )}>
            {ask.part === "diff"
                ? (
                    <EditorDiff
                        diff={diffText}
                        problem={problem}
                        path={what.subject}
                        layout={help.layout}
                        beforeLabel="Old text"
                        afterLabel="New text"
                        newText="No old text - all of it is new."
                        noChangeText="The old and new text are the same."
                        focusChange={nav.focus}
                        onFocusChange={nav.pick} />
                )
                : (
                    <EditorFile
                        // One path per tab, so another tab's text is read
                        // again. ".txt": the status line says plain text.
                        path={`${tab.id}.txt`}
                        fetchContent={fetchText}
                        find
                        findRequest={findRequest}
                        status />
                )}
        </EditorView>
    );
}
