import { useState } from "react";

import { API, type ConnectorAccess, type ConnectorCard, type OfferedGroup } from "../../server/protocol";
import { accessOptions, connectorGroups, groupedLine, looseLines, sameLine, tickedLines } from "../../view/connectors/connectorView";
import { ConnectorEditor } from "../../view/ui";
import { bridge } from "../bridge";
import type { ConnectorFormProps } from "./forms";

/*
 * The window of a connector that has something to pick and a list of what
 * it can reach: what the agent may look at (projects, repos), and Off,
 * Read, or Read and write for each thing. Everything in it, also the
 * words, comes from the connector's description.
 */

/** What the window is editing. */
interface Editing {

    /** Lines in no group: saved, from the remotes, or added by hand. */
    loose: string[];

    /** The groups shown open. */
    open: Set<string>;

    ticked: Set<string>;

    sources: Record<string, ConnectorAccess>;

    added: string;
}

type Reach = NonNullable<ConnectorCard["reach"]>;

function startOf(card: ConnectorCard, reach: Reach): Editing {

    const grouped = (line: string) => groupedLine(reach.offered, reach.groupIsOne, line);
    const spelled = (line: string) => grouped(line) ?? line;
    const saved = (card.config?.reach ?? []).map(spelled);
    const found = reach.found.map(spelled);
    const loose: string[] = [];

    for (const line of [...saved, ...found])
        if (!grouped(line) && !loose.some(one => sameLine(one, line)))
            loose.push(line);

    // A new connection starts with what the remotes point to ticked.
    // The groups are offered, not ticked.
    const ticked = new Set(card.config ? saved : found);

    return {
        loose,
        // A group with something ticked in it starts open.
        open: new Set(reach.offered.filter(group => group.items.some(item => ticked.has(item))).map(group => group.name)),
        ticked,
        sources: {
            ...Object.fromEntries((card.sources ?? []).map(source => [source.id, source.startsOff ? "off" : "read"])),
            ...card.config?.sources
        },
        added: ""
    };
}

export default function AccessForm({ card, onSaved, onClose }: ConnectorFormProps) {

    const reach = card.reach!;
    const { offered: groups, groupIsOne } = reach;

    const [editing, setEditing] = useState(() => startOf(card, reach));
    const [problem, setProblem] = useState<string | undefined>();
    const [busy, setBusy] = useState(false);

    const save = async (): Promise<void> => {

        const lines = tickedLines(editing.loose, groups, editing.ticked, groupIsOne);

        // Saving with nothing ticked would leave `>ado>` with nothing to show.
        if (!lines.length)
            return setProblem(reach.texts.none);

        setBusy(true);

        try {

            const answer = await bridge.request<{ cards?: ConnectorCard[] }>(API.connectorSave, { id: card.id, config: { reach: lines, sources: editing.sources } });

            if (!answer.cards)
                return setProblem(answer.problem ?? "The server did not answer.");

            onSaved(answer.cards);
            onClose();

        } catch (error) {

            setProblem(`Could not reach the server: ${(error as Error).message}`);

        } finally {

            setBusy(false);
        }
    };

    const addLine = (): void => {

        const line = editing.added.trim();

        if (!line)
            return;

        if (!new RegExp(reach.texts.shape).test(line))
            return setProblem(reach.texts.wrong);

        setProblem(undefined);

        const grouped = groupedLine(groups, groupIsOne, line);
        const known = grouped ?? editing.loose.find(one => sameLine(one, line));
        const group = grouped ? groups.find(one => one.items.includes(grouped)) : undefined;

        setEditing({
            ...editing,
            loose: known ? editing.loose : [...editing.loose, line],
            open: group ? new Set(editing.open).add(group.name) : editing.open,
            ticked: new Set(editing.ticked).add(known ?? line),
            added: ""
        });
    };

    const toggle = (line: string, on: boolean): void => {

        const ticked = new Set(editing.ticked);

        if (on)
            ticked.add(line);
        else
            ticked.delete(line);

        setEditing({ ...editing, ticked });
    };

    /**
     * The group's own box. A group that can be picked itself covers all
     * its items, so their ticks go. Else: all its items, or none.
     */
    const toggleGroup = (group: OfferedGroup): void => {

        const ticked = new Set(editing.ticked);
        const on = groupIsOne ? !ticked.has(group.name) : !group.items.every(item => ticked.has(item));

        if (groupIsOne) {

            if (on) {

                ticked.add(group.name);
                group.items.forEach(item => ticked.delete(item));

            } else
                ticked.delete(group.name);

        } else
            group.items.forEach(item => on ? ticked.add(item) : ticked.delete(item));

        setEditing({ ...editing, ticked });
    };

    const openGroup = (name: string): void => {

        const open = new Set(editing.open);

        if (open.has(name))
            open.delete(name);
        else
            open.add(name);

        setEditing({ ...editing, open });
    };

    return (
        <ConnectorEditor
            title={card.title}
            connected={Boolean(card.config)}
            reachText={reach.texts.help}
            loose={looseLines(editing.loose, editing.ticked)}
            groups={connectorGroups(groups, editing.ticked, groupIsOne, reach.items)}
            open={[...editing.open]}
            kind={reach.items}
            emptyText={reach.texts.empty}
            addPlaceholder={reach.example}
            added={editing.added}
            sources={(card.sources ?? []).map(source => ({ id: source.id, label: source.note ? `${source.label} (${source.note})` : source.label, options: accessOptions(source.readOnly) }))}
            access={editing.sources}
            problem={problem}
            busy={busy}
            onToggle={toggle}
            onToggleGroup={name => { const group = groups.find(one => one.name === name); if (group) toggleGroup(group); }}
            onOpenGroup={openGroup}
            onAddedChange={added => setEditing({ ...editing, added })}
            onAdd={addLine}
            onAccess={(source, access) => setEditing({ ...editing, sources: { ...editing.sources, [source]: access } })}
            onSave={() => void save()}
            onCancel={onClose}
        />
    );
}
