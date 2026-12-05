import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { diffBlocks } from "../../../view/diff/blockDiff";
import { splitFrontmatter } from "../docBody";
import { RequirementPreview, anchorsByLine, matchesTarget, parseRefLink, requirementAnchors, requirementPreviews, resolveRef } from "../specRefs";
import { taskMarks } from "../taskMarks";
import { parseTasks } from "../taskList";
import { lensDocOf, Mark, sameMarks, samePath } from "../runViewHelpers";
import type { useShownPhase } from "./shownPhase";
import type { useEditorState } from "./editorState";
import type { useRunState } from "../runState";

/** The document on screen: drafts, the prompt, reading from the host, citations, measured blocks, the baseline and the plan. */
export function useDocumentState(p: Pick<ReturnType<typeof useShownPhase>, "artifact" | "content" | "promptPath" | "promptText" | "docStage" | "requestDocument" | "setTab" | "nextTab" | "firstTab" | "current" | "pointPane" | "documents" | "specStages" | "executionLens" | "shownTab" | "baselines" | "requestBaseline"> & Pick<ReturnType<typeof useEditorState>, "setBlockEdit" | "noteDrafts" | "blockEdit" | "noteEdit" | "editing" | "typeScale"> & { props: Parameters<typeof useRunState>[0] }) {

    const { props, artifact, content, promptPath, promptText, docStage, requestDocument, setTab, nextTab, firstTab, current, pointPane, documents, setBlockEdit, specStages, noteDrafts, blockEdit, noteEdit, editing, executionLens, typeScale, shownTab, baselines, requestBaseline } = p;

/**
     * The document over the whole panel: the stepper, the gate and the
     * log are hidden.
     */
    const [full, setFull] = useState(false);

    /** Where every rendered block sits, measured after each render - see {@link Mark}. */
    const [marks, setMarks] = useState<Mark[]>([]);

    /** Where the prose stops, and how wide the pane is - the two numbers that decide whether a note fits beside it. */
    const [margin, setMargin] = useState({ edge: 0, width: 0 });

    /**
     * Unsaved edits, kept per artifact so toggling to Preview - or
     * looking at another phase - never silently discards typing. A draft
     * dies only when it matches the saved content again.
     */
    const [drafts, setDrafts] = useState<Record<string, string>>(() => props.savedDocDrafts?.docs ?? {});

    const draft = artifact !== undefined ? drafts[artifact] ?? content ?? "" : "";
    const dirty = artifact !== undefined && drafts[artifact] !== undefined && drafts[artifact] !== content;

    /** What each document read as the last time it arrived, so a change from disk can be told from a switch of phase. */
    const arrived = useRef<Record<string, string | undefined>>({});

    // The file changed on disk under a document with no unsaved edits
    // - an agent ticked a box through `task_done`, a pull landed - so
    // the new text is what to show. A draft that still matched the old
    // text is not an edit, only a copy the checkbox click left behind,
    // and it goes; one that differs is real typing and stays, which
    // the dirty mark then says.
    useEffect(() => {

        if (artifact === undefined)
            return;

        const before = arrived.current[artifact];

        arrived.current[artifact] = content;

        if (content === undefined || before === undefined || before === content)
            return;

        setDrafts(previous => {

            if (previous[artifact] === undefined || previous[artifact] !== before)
                return previous;

            return Object.fromEntries(Object.entries(previous).filter(([file]) => file !== artifact));
        });

    }, [artifact, content]);

    /*
     * The prompt, as a second editable file.
     *
     * It shares `drafts` (keyed by path) and nothing else. `editing`,
     * `dirty` and `draft` stay about the document alone, because the
     * gutter, change bars, note anchors and Revise guard all read them.
     *
     * No review layer here - no blocks, gutter or notes. A note is
     * handed back to the phase that wrote the document; nothing
     * rewrites a prompt.
     *
     * Editing a prompt changes the file wherever it lives (see
     * `SddCore`: the `resources/styles` folder, the user's home,
     * or the workspace). So it changes that style for every spec that
     * follows it, and an edit to a built-in style's prompt is
     * overwritten on the next update of Eesha Code. The tab says so.
     */
    const [promptEditing, setPromptEditing] = useState(false);

    const [promptClosing, setPromptClosing] = useState(false);

    const promptEditorRef = useRef<HTMLTextAreaElement>(null);

    /** The prompt's reading pane, for the outline to scroll inside. */
    const promptBodyRef = useRef<HTMLDivElement>(null);

    const promptDraft = promptPath !== undefined ? drafts[promptPath] ?? promptText ?? "" : "";

    const promptDirty = promptPath !== undefined
        && drafts[promptPath] !== undefined
        && drafts[promptPath] !== promptText;

    // Fetch the viewed document the first time it is looked at, and
    // whenever a save round-trips new content.
    useEffect(() => {

        if (artifact && docStage?.exists && content === undefined)
            requestDocument(artifact);

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [artifact, docStage?.exists, content]);

    // Opening a phase opens its default tab, and keeps it: the tab is set
    // here, not left undefined, so the default cannot change under the
    // reader later - Logs would turn into Doc by itself when the document
    // lands. The panel never changes tab on its own; only the reader
    // does. The draft is never forgotten - see `drafts`.
    useEffect(() => {

        setTab(nextTab.current ?? firstTab);
        nextTab.current = undefined;

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [current?.name]);

    // Sent here from the chat's history: that conversation, in
    // the sessions pane, with the left side moved to its phase.
    useEffect(() => {

        const focus = props.focus;

        if (focus)
            pointPane({ ownerId: focus.ownerId });

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [props.focus?.seq]);

    // The prompt is read up front. The host answers "" for a file that
    // is not there, which the tab reports rather than hides.
    useEffect(() => {

        if (promptPath && documents[promptPath] === undefined)
            requestDocument(promptPath);

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [promptPath, documents[promptPath ?? ""]]);

    /**
     * A block editor closes when the document changes under it. It
     * commits by splicing its text back at the line numbers it opened
     * with, and a rewritten file makes those numbers name other text.
     */
    useEffect(() => {

        setBlockEdit(undefined);

    }, [artifact, content]);

    useEffect(() => {

        if (artifact !== undefined && content !== undefined && drafts[artifact] === content)
            setDrafts(previous => {

                const { [artifact]: retired, ...rest } = previous;

                return rest;
            });

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [artifact, content]);

    // A different prompt closes the editor, but never the draft.
    useEffect(() => {

        setPromptEditing(false);
        setPromptClosing(false);

    }, [promptPath]);

    // A saved prompt round-trips its new text back; a draft that now
    // matches it is retired.
    useEffect(() => {

        if (promptPath !== undefined && promptText !== undefined && drafts[promptPath] === promptText)
            setDrafts(previous => {

                const { [promptPath]: retired, ...rest } = previous;

                return rest;
            });

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [promptPath, promptText]);

    /**
     * What is on screen, and where it sits in the file.
     *
     * Split from `draft`, not `content`, so a preview shows the edit
     * being typed rather than the saved document.
     *
     * `offset` turns a markdown position into a file line. See
     * `docBody`: it is the frontmatter's height, zero when there is
     * none.
     */
    /*
     * The draft as the expensive readings below see it.
     *
     * Splitting the frontmatter, diffing against the baseline and
     * anchoring every note are all work over the whole document, and
     * they would be redone on every keystroke in the editor. Deferred, the
     * keystroke's own render reuses the last results and the textarea
     * paints at once; React re-runs them afterwards at a lower
     * priority, and a further keystroke throws that pass away rather
     * than waiting for it. Everything drawn from these catches up
     * within a frame of typing pausing. Anything that writes - saving,
     * committing a block, adding a note - reads `draft` itself.
     */
    const settled = useDeferredValue(draft);

    const { meta, body, offset } = useMemo(
        () => splitFrontmatter(settled),
        [settled]);

    /** The scrolling document pane - what a followed reference moves, and what remembers where you were. */
    const bodyRef = useRef<HTMLDivElement>(null);

    /** Scroll offset per artifact, so leaving a document and coming back keeps the reader's place. */
    const scrollTops = useRef<Record<string, number>>({});

    const flashTimer = useRef<number | undefined>(undefined);

    /**
     * Every file the citations in this document point at. Scanned
     * rather than declared, because a cited PRD is only known from the
     * document that cites it. Fetched like a stage's own document so a
     * card can open on it.
     */
    const cited = useMemo(() => {

        if (!artifact)
            return [];

        const found = new Set<string>();

        for (const [, text, href] of body.matchAll(/\[([^\]\n]+)\]\(([^)\s]+)\)/g))
            if (parseRefLink(href, text))
                found.add(resolveRef(artifact, href));

        return [...found];

    }, [artifact, body]);

    const unread = [
        ...specStages
            .filter(stage => stage.artifact && stage.exists && documents[stage.artifact] === undefined)
            .map(stage => stage.artifact!),

        ...cited.filter(path => documents[path] === undefined)
    ];

    useEffect(() => {

        for (const path of unread)
            requestDocument(path);

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [unread.join("\n")]);

    /** Each stage's own citation prefix, by the artifact it writes - what a document's ids are read against. */
    const prefixByArtifact = useMemo(() => {

        const prefixes: Record<string, string | undefined> = {};

        for (const stage of specStages)
            if (stage.artifact)
                prefixes[stage.artifact] = stage.prefix;

        return prefixes;
    }, [specStages]);

    /**
     * What each document offers a reference, by artifact: the ids that
     * decide whether it resolves, and the words behind each one.
     */
    const previewsByArtifact = useMemo(() => {

        const previews: Record<string, Map<string, RequirementPreview>> = {};

        for (const [path, text] of Object.entries(documents))
            previews[path] = new Map(
                requirementPreviews(text, prefixByArtifact[path]).map(one => [one.id, one]));

        return previews;
    }, [documents, prefixByArtifact]);

    /** The anchors each document offers, by artifact - what decides whether a reference resolves. */
    const knownByArtifact = useMemo(() => {

        const known: Record<string, Set<string>> = {};

        for (const [path, previews] of Object.entries(previewsByArtifact))
            known[path] = new Set(previews.keys());

        return known;
    }, [previewsByArtifact]);

    /**
     * The viewed document's anchors by source line. Parsed from `body`,
     * not `content`: react-markdown's line numbers are relative to what
     * it was handed, which has the frontmatter split off.
     */
    const lineAnchors = useMemo(
        () => anchorsByLine(requirementAnchors(body, docStage?.prefix)),
        [body, docStage?.prefix]);

    /** The document as lines, in the file's own numbering. */
    const fileLines = useMemo(() => draft.split("\n"), [draft]);

    // Every kind of unsaved typing goes to the host on every change, so
    // a reload - the one a returning server connection makes too - puts
    // it back: edited documents, notes not added, the block open for
    // editing in place, and the note being rewritten.
    const onDocDraftsChange = props.onDocDraftsChange;

    useEffect(() => onDocDraftsChange?.({
        docs: drafts,
        notes: noteDrafts,
        ...(blockEdit && artifact !== undefined
            ? { block: { doc: artifact, ...blockEdit, was: fileLines.slice(blockEdit.start - 1, blockEdit.end).join("\n") } }
            : {}),
        ...(noteEdit ? { noteEdit } : {})

        // `fileLines` is left out on purpose: it is read only while a
        // block is open, and the document does not change under an open
        // block - a change closes it.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }), [drafts, noteDrafts, blockEdit, noteEdit, artifact, onDocDraftsChange]);

    /**
     * The block that was open when the page last loaded, opened again
     * once its document is back - only when the lines it opened on still
     * read the same. Otherwise the file changed since, and splicing the
     * text in at those line numbers would overwrite other text: the same
     * rule that closes an open block when the file changes under it.
     */
    const savedBlock = useRef(props.savedDocDrafts?.block);

    useEffect(() => {

        const block = savedBlock.current;

        if (!block || artifact !== block.doc || content === undefined)
            return;

        savedBlock.current = undefined;

        if (fileLines.slice(block.start - 1, block.end).join("\n") === block.was)
            setBlockEdit({ start: block.start, end: block.end, text: block.text });

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [artifact, content]);

    /**
     * Characters the widest line range in this document needs: twice
     * the digits of the last line number, plus the dash. Exact, because
     * every character comes out of the reading width and the stylesheet
     * already leaves slack per character.
     */
    const gutterChars = useMemo(
        () => String(fileLines.length).length * 2 + 1,
        [fileLines.length]);

    /** The reading pane - the box marks are measured against, and what the gutter is laid over. */
    const readingRef = useRef<HTMLDivElement>(null);

    /**
     * Where every block ended up, measured from the DOM.
     * `getBoundingClientRect` rather than `offsetTop`: a Mermaid frame
     * is positioned, so a block inside one would measure against the
     * frame instead of the pane.
     *
     * Deduplicated by line: `li > p` and `blockquote > p` both report
     * the same starting line. The outer element comes first, so first
     * wins.
     */
    useLayoutEffect(() => {

        const pane = readingRef.current;
        const document_ = pane?.querySelector<HTMLElement>(".md-body");

        if (!pane || !document_) {

            setMarks(current => current.length === 0 ? current : []);

            return;
        }

        const measure = () => {

            const frame = pane.getBoundingClientRect();
            const base = frame.top;
            const seen = new Set<number>();
            const next: Mark[] = [];

            /*
             * Where the prose stops. The reading measure is padding on
             * each block, so text ends short of the block's right edge,
             * and a note can sit in that gap. Measured, because the
             * measure is in `ch` and depends on font and size.
             */
            let edge = 0;

            for (const element of Array.from(document_.querySelectorAll<HTMLElement>("[data-line]"))) {

                const line = Number(element.dataset.line);

                if (!Number.isFinite(line) || seen.has(line))
                    continue;

                seen.add(line);

                const box = element.getBoundingClientRect();
                const style = window.getComputedStyle(element);

                edge = Math.max(
                    edge,
                    box.left - frame.left + box.width - (Number.parseFloat(style.paddingRight) || 0));

                // `line-height: normal` computes to the string, not a
                // length, so the font size carries the fallback.
                const lead = Number.parseFloat(style.lineHeight)
                    || Number.parseFloat(style.fontSize) * 1.4
                    || 20;

                next.push({
                    line,
                    end: Number(element.dataset.end) || line,
                    top: Math.round(box.top - base),
                    height: Math.round(box.height),
                    lead: Math.round(Math.min(lead, box.height || lead))
                });
            }

            // Compared before it is stored, or the observer below would
            // re-render on its own output for ever.
            setMarks(current => sameMarks(current, next) ? current : next);

            setMargin(current =>
                Math.abs(current.edge - edge) < 1 && Math.abs(current.width - frame.width) < 1
                    ? current
                    : { edge: Math.round(edge), width: Math.round(frame.width) });
        };

        measure();

        // A diagram finishing, a font loading or a resize moves every
        // block below it without a React render.
        const observer = new ResizeObserver(measure);

        observer.observe(pane);

        return () => observer.disconnect();

        // `shownTab` is here even though the effect never reads it: the
        // Doc tab's own subtree unmounts when you leave it and remounts
        // fresh when you come back, and none of the other deps below
        // necessarily change on that remount. Without it this effect
        // keeps whatever `marks` were last measured - stale positions,
        // or none - until some unrelated dep happens to change, and the
        // gutter would render rows stacked on top of each other until then.
        //
        // `blockEdit?.start`, not `blockEdit`: the editor opening,
        // closing or moving to another block changes the layout under
        // it; the text typed into it does not, since it floats over the
        // block. On the whole object, every keystroke re-measured every
        // block in the document.
    }, [body, artifact, editing, executionLens, blockEdit?.start, full, typeScale, shownTab]);

    // The document as it stood before the last phase wrote it. Asked
    // for once per document; the host answers with `null` when there is
    // no version on record, which is why an absent key means unasked.
    useEffect(() => {

        if (artifact && docStage?.exists && baselines[artifact] === undefined)
            requestBaseline(artifact);

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [artifact, docStage?.exists, baselines]);

    /**
     * That version's own body, frontmatter dropped.
     *
     * Dropped on both sides, so a spec whose `spec.json` stamped a new
     * date into the document does not read as a change to the document.
     */
    const baselineBody = useMemo(() => {

        const text = artifact ? baselines[artifact] ?? undefined : undefined;

        return text === undefined ? undefined : splitFrontmatter(text).body;

    }, [artifact, baselines]);

    /**
     * What changed since that version, chunk by chunk - what the diff
     * view draws and what the button counts.
     *
     * Compared against what is on screen, drafts included, so an
     * unsaved edit shows as a change like any other.
     */
    const blockChanges = useMemo(
        () => diffBlocks(baselineBody, body),
        [baselineBody, body]);

    /**
     * The plan on screen: the stage marked actionable, else the document
     * the execution stage reads. Rows are read from the text being
     * rendered (`settled`), so a row and its controls agree on the line
     * even with an unsaved edit in the document.
     */
    const planArtifact = specStages.find(stage => stage.actionable)?.artifact
        ?? (() => {

            const execution = specStages.find(stage => !stage.artifact && lensDocOf(specStages, stage.name));

            return execution ? lensDocOf(specStages, execution.name)?.artifact : undefined;
        })();

    const inlinePlan = !editing && artifact !== undefined && artifact === planArtifact;

    const inlineRows = useMemo(() => inlinePlan ? parseTasks(settled) : [], [inlinePlan, settled]);

    const planText = planArtifact ? documents[planArtifact] : undefined;

    /**
     * The tasks that cite each requirement and criterion of the document
     * on screen, by its line - drawn after them as "Tasks 1.2, 3.1", or
     * "No task". Read from the saved plan. Each citation there is
     * resolved the way the plan page resolves it: a link by its href, the
     * `_Requirements: 1.2_` spelling by the phase it names. Nothing is
     * written into the document.
     *
     * None on the plan itself.
     */
    const citingTasks = useMemo(() => {

        if (!artifact || !planArtifact || samePath(artifact, planArtifact))
            return new Map<number, string[]>();

        return taskMarks(body, docStage?.prefix, planText, target => "href" in target
            ? samePath(resolveRef(planArtifact, target.href), artifact)
            : samePath(specStages.find(stage => stage.artifact !== undefined && matchesTarget(stage.name, target.noun))?.artifact, artifact));

    }, [artifact, planArtifact, planText, body, docStage?.prefix, specStages]);

    return { full, setFull, marks, setMarks, margin, setMargin, drafts, setDrafts, draft, dirty, arrived, promptEditing, setPromptEditing, promptClosing, setPromptClosing, promptEditorRef, promptBodyRef, promptDraft, promptDirty, settled, meta, body, offset, bodyRef, scrollTops, flashTimer, cited, unread, prefixByArtifact, previewsByArtifact, knownByArtifact, lineAnchors, fileLines, gutterChars, readingRef, baselineBody, blockChanges, planArtifact, inlinePlan, inlineRows, citingTasks };
}
