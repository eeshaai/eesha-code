import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { API, type ChatRow, type SpecSort, type Workspace } from "../server/protocol";
import { UiIcon } from "../view/ui";
import { newSpecAction, useSpecs } from "./ChatList";
import SideView from "./SideView";
import { bridge } from "./bridge";
import { useShownPlace } from "./WorkspacePicker";
import { baseName } from "./chatGroups";
import { loadPinnedSpecs, savePinnedSpecs } from "./sideState";
import { SpecTree } from "./specsPane/SpecTree";
import { openTo, RECENT_DAYS, recentSpecs, type SpecHere, specsWith, specTree } from "./specsPane/tree";

/*
 * The Spec explorer: the Specs view of the panel on the left (see sideState.ts): the specs
 * of the workspace the header's picker names - the same one the Sessions
 * view lists (ChatList.tsx) - as a tree:
 *
 * 1. The spec, by name. The same name in several repos is one line.
 * 2. The repos that have it.
 * 3. Its stages in the order they run, all of them. One whose file is not
 *    there yet has a grey name. A click opens the stage's newest session,
 *    or the stage's own page when it has none on this machine.
 * 4. The stage's sessions. A click opens that one.
 *
 * Every line is closed when the page loads, except the ones that lead to
 * the spec session on screen. Moving to another session or stage does not
 * load the page, so the open lines, the search and the scroll stay.
 * The specs are most recent first, or A to Z: the server keeps the choice
 * for each workspace. Specs with nothing new in the last 28 days are left
 * out until Load older specs is clicked; a search looks in all of them.
 * A pinned spec is at the top; the pins are per workspace and this
 * browser remembers them.
 *
 * The specs are read the same way as the Sessions view reads them
 * (`useSpecs`), so both show the same list.
 */

export interface SpecsPaneProps {

    /** Every chat: a spec's phase chats are the sessions of its stages. */
    chats: readonly ChatRow[];

    /** The workspace of the page - see ChatList's `place`. Nothing: a page with none. */
    place?: string;

    /** The workspaces. */
    workspaces: readonly Workspace[];

    /** The stage or the session on screen, when it is a spec's. */
    here?: SpecHere;

    /** New spec in a workspace. */
    onNewSpec(workspace: Workspace): void;
}

interface TreeState {

    open: ReadonlySet<string>;

    /** What the search box has. */
    word: string;

    /** Load older specs was clicked: the specs older than RECENT_DAYS show too. */
    older?: boolean;
}

/** The open lines and the search, by workspace. Kept until the page is loaded again. */
const kept = new Map<string, TreeState>();

/** How far down the tree was scrolled, by workspace. */
const scrolled = new Map<string, number>();

const SORTS: readonly { sort: SpecSort; label: string }[] = [{ sort: "recent", label: "Recent first" }, { sort: "alpha", label: "A to Z" }];

const NOTHING_OPEN: TreeState = { open: new Set(), word: "" };

export default function SpecsPane({ chats, place, workspaces, here, onNewSpec }: SpecsPaneProps) {

    // The same workspace the header's picker names.
    const { shownKey, shown } = useShownPlace(chats, workspaces, place);
    const workspace = shown.workspace;

    const { folders, problem, sort: saved } = useSpecs(workspace);
    const [, setRound] = useState(0);
    const [pins, setPins] = useState(loadPinnedSpecs);

    /** The order just picked, until the list with it comes. */
    const [picked, setPicked] = useState<SpecSort | undefined>();

    useEffect(() => setPicked(undefined), [folders, shownKey]);

    const sort = picked ?? saved ?? "recent";
    const pinned = pins[shownKey] ?? [];
    const lines = specTree(folders ?? [], chats, shownKey, pinned, sort);

    // Nothing opened or closed here yet: the lines that lead to the page on screen are open.
    const lead = kept.has(shownKey) ? [] : openTo(lines, here);
    const { open, word, older: showOlder = false } = kept.get(shownKey) ?? (lead.length ? { open: new Set(lead), word: "" } : NOTHING_OPEN);

    useEffect(() => {

        if (lead.length)
            kept.set(shownKey, { open, word, older: showOlder });
    });

    const body = useRef<HTMLDivElement>(null);
    const listed = lines.length > 0;

    useLayoutEffect(() => {

        if (listed && body.current)
            body.current.scrollTop = scrolled.get(shownKey) ?? 0;

    }, [shownKey, listed]);

    const pickSort = (next: SpecSort): void => {

        setPicked(next);

        void bridge.request<{ problem?: string }>(API.sddSort, { workspace: shownKey, sort: next })
            .then(answer => { if (answer.problem) setPicked(undefined); })
            .catch(() => setPicked(undefined));
    };

    const change = (next: Partial<TreeState>): void => {

        kept.set(shownKey, { open, word, older: showOlder, ...next });
        setRound(now => now + 1);
    };

    const toggle = (key: string): void => {

        const next = new Set(open);

        if (!next.delete(key))
            next.add(key);

        change({ open: next });
    };

    const pin = (name: string): void => {

        // Read again: another tab may have changed the pins since.
        const now = loadPinnedSpecs();
        const others = (now[shownKey] ?? []).filter(one => one !== name);
        const next = { ...now, [shownKey]: pinned.includes(name) ? others : [...others, name] };

        savePinnedSpecs(next);
        setPins(next);
    };

    // Where New spec makes one: not in an archived workspace, nor in no workspace.
    const specHome = workspace && !workspace.archived ? workspace : undefined;

    // Old specs wait behind Load older specs. A search looks in all of them.
    const recent = recentSpecs(lines, Date.now(), here?.spec);
    const found = specsWith(showOlder || word.trim() ? lines : recent.shown, word);
    const hidden = showOlder || word.trim() ? 0 : recent.older;
    const unread = (folders ?? []).filter(folder => folder.problem);

    const empty = !workspace ? "Specs are kept in a workspace. Pick or add one in the header."
        : workspace.archived ? "This workspace is archived. Unarchive it to see its specs."
            : problem ? `The specs could not be read: ${problem}`
                : folders === undefined ? "Reading the specs..."
                    : lines.length ? (word.trim() ? "No spec has this word in its name." : undefined)
                        : unread.length ? undefined : "No specs here yet.";

    return (
        <SideView
            name="specs"
            title="Spec explorer"
            bodyRef={body}
            onScroll={event => scrolled.set(shownKey, event.currentTarget.scrollTop)}
            actions={[
                ...(lines.length
                    ? [{
                        icon: "sort-az" as const,
                        label: "Sort",
                        title: `Sort: ${SORTS.find(one => one.sort === sort)!.label}`,
                        menu: SORTS.map(one => ({ label: one.label, ...(one.sort === sort ? { end: <UiIcon name="check" size="sm" /> } : {}), onSelect: () => pickSort(one.sort) }))
                    }]
                    : []),
                ...(lines.length ? [{ icon: "collapse" as const, label: "Collapse all", onClick: () => change({ open: new Set() }) }] : []),
                ...(specHome ? [newSpecAction(shown.label, () => onNewSpec(specHome))] : [])
            ]}>
            {lines.length
                ? (
                    <div className="eesha-tree-search">
                        <UiIcon name="search" size="xs" />
                        <input
                            type="text"
                            className="eesha-place__search"
                            placeholder="Search specs"
                            aria-label="Search specs"
                            value={word}
                            onChange={event => change({ word: event.target.value })} />
                        {word
                            ? (
                                <button type="button" className="eesha-tree-search__clear" aria-label="Clear the search" title="Clear the search" onClick={() => change({ word: "" })}>
                                    <UiIcon name="close" size="xs" />
                                </button>
                            )
                            : null}
                    </div>
                )
                : null}
            {found.length
                ? <SpecTree lines={found} open={open} onToggle={toggle} onPin={pin} workspace={shownKey} here={here} />
                : empty ? <p className="eesha-tree__empty">{empty}</p> : null}
            {hidden
                ? (
                    <button type="button" className="eesha-tree__older" title={`Specs with nothing new in the last ${RECENT_DAYS} days`} onClick={() => change({ older: true })}>
                        Load older specs ({hidden})
                    </button>
                )
                : null}
            {unread.map(folder => (
                <p key={folder.folder} className="eesha-tree__empty" title={folder.folder}>
                    {baseName(folder.folder)}: the specs could not be read. {folder.problem}
                </p>
            ))}
        </SideView>
    );
}
