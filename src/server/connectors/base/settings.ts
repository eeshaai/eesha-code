import { eeshaPath, readJson } from "../../paths";
import type { ConnectorAccess } from "../../protocol";
import { editSettingsJson } from "../../settingsPage";
import { accessAllowed, type Choices, type Connector } from "./connector";
import { sameText } from "./names";

/*
 * What the person chose for each connector, in ~/.eesha/settings.json:
 *
 *   "eesha": { "connectors": {
 *       "github": { "reach": ["contoso/api"], "sources": { "pulls": "read" }, "enabled": false },
 *       "design": { "enabled": false }
 *   } }
 *
 * `reach` is what the AI may look at. `sources` is what it may do there:
 * off, read, or read and write. `enabled: false` is off with the choices
 * kept. A connector with a sign-in and no entry is off and not
 * connected; with only `enabled: true` it is turned on but not connected
 * yet, and gives a session nothing. The sign-in itself is never here.
 */

export type SavedChoices = Record<string, Choices | undefined>;

type Fields = Record<string, unknown>;

type Saved = { problem: string } | { ok: true };

const ACCESS: readonly unknown[] = ["off", "read", "write"];

const fieldsOf = (value: unknown): Fields | undefined =>
    value && typeof value === "object" && !Array.isArray(value) ? value as Fields : undefined;

/** Whether the person has to connect it, and pick what it may do, before it can be on. */
export function needsConnect(connector: Connector): boolean {

    return !!(connector.signIn ?? connector.reach ?? connector.sources);
}

/** Checks a connector's choices as the page, the command or settings.json gave them. */
export function checkChoices(connector: Connector, value: unknown): { config: Choices } | { problem: string } {

    const given = fieldsOf(value);

    if (!given)
        return { problem: "Send the connector's reach and sources." };

    const config: Choices = {};

    if (connector.reach && !Array.isArray(given.reach))
        return { problem: "Send what is in reach as a list." };

    if (connector.sources) {

        const sources = given.sources && typeof given.sources === "object" ? given.sources as Fields : undefined;

        if (!sources)
            return { problem: "Send each source's access: off, read or write." };

        const checked: Record<string, ConnectorAccess> = {};

        for (const source of connector.sources) {

            const access = sources[source.id] ?? "off";

            if (!ACCESS.includes(access))
                return { problem: `${source.id} must be off, read or write.` };

            if (!accessAllowed(source, access as ConnectorAccess))
                return { problem: `${source.id} can only be off or read.` };

            checked[source.id] = access as ConnectorAccess;
        }

        config.sources = checked;
    }

    if (connector.reach) {

        const items: unknown[] = [];

        for (const one of given.reach as unknown[]) {

            const item = connector.reach.check(one);

            if (item === undefined)
                return { problem: connector.reach.problem };

            if (!items.some(seen => sameText(connector.reach!.label(seen), connector.reach!.label(item))))
                items.push(item);
        }

        config.reach = items;
    }

    return { config: { ...config, ...(given.enabled === false ? { enabled: false } : {}) } };
}

/** A connector's own block of a settings file's JSON. */
function blockOf(json: unknown, connector: Connector): Fields | undefined {

    const eesha = fieldsOf(fieldsOf(json)?.eesha);

    return fieldsOf(connector.settings ? eesha?.[connector.settings.name] : fieldsOf(eesha?.connectors)?.[connector.id]);
}

/**
 * Each connector's choices from a settings file's JSON. One that has to
 * be connected and is not, or whose entry does not check out, is left out.
 */
export function choicesFrom(json: unknown, connectors: readonly Connector[]): SavedChoices {

    const all: SavedChoices = {};

    for (const connector of connectors) {

        const block = blockOf(json, connector);

        if (!needsConnect(connector)) {

            all[connector.id] = { enabled: block ? onIn(connector, block) : !!connector.onFromStart };

            continue;
        }

        const checked = block && checkChoices(connector, block);

        if (checked && "config" in checked)
            all[connector.id] = checked.config;
    }

    return all;
}

function onIn(connector: Connector, block: Fields): boolean {

    const enabled = typeof block.enabled === "boolean" ? block.enabled : !!connector.onFromStart;

    return enabled && connector.settings?.isOn?.(block) !== false;
}

/** The choices in ~/.eesha/settings.json now. */
export function readChoices(connectors: readonly Connector[], file: string = eeshaPath("settings.json")): SavedChoices {

    return choicesFrom(readJson(file), connectors);
}

/** Whether the switch of a connector that has to be connected is on. It may not be connected yet. */
export function switchedOn(connector: Connector, file: string = eeshaPath("settings.json")): boolean {

    const block = blockOf(readJson(file), connector);

    return !!block && block.enabled !== false;
}

/** Whether sessions get a connector, with these choices: it is turned on, and connected when it has to be. */
export function isOn(connector: Connector, choices: SavedChoices): boolean {

    const own = choices[connector.id];

    return needsConnect(connector) ? !!own && own.enabled !== false : own?.enabled ?? !!connector.onFromStart;
}

/** Changes a connector's own block. Nothing given back: the block goes. An empty group around it goes with it. */
function editBlock(connector: Connector, change: (block: Fields | undefined) => Fields | undefined): Promise<Saved> {

    return editSettingsJson(json => {

        const next = change(blockOf(json, connector));
        const eesha = { ...fieldsOf(json.eesha) };

        const put = (into: Fields, name: string, value: Fields | undefined) => {

            if (value && Object.keys(value).length)
                into[name] = value;
            else
                delete into[name];
        };

        if (connector.settings)
            put(eesha, connector.settings.name, next);
        else {

            const connectors = { ...fieldsOf(eesha.connectors) };

            put(connectors, connector.id, next);
            put(eesha, "connectors", connectors);
        }

        put(json, "eesha", eesha);

        return undefined;
    });
}

/** Saves a connector's choices, which also turns it on. `keepSwitch`: one that is off stays off. */
export function saveChoices(connector: Connector, config: Choices, keepSwitch = false): Promise<Saved> {

    return editBlock(connector, block => {

        const { enabled: _enabled, ...rest } = config;

        return { ...rest, ...(keepSwitch && (!block || block.enabled === false) ? { enabled: false } : {}) };
    });
}

/** Disconnect: removes a connector's choices. The switch stays as it was. */
export function removeChoices(connector: Connector): Promise<Saved> {

    return editBlock(connector, block => block && block.enabled !== false ? { enabled: true } : undefined);
}

/** Turns a connector on or off. Its other choices stay. */
export function saveOn(connector: Connector, on: boolean): Promise<Saved> {

    return editBlock(connector, block => {

        const { enabled: _enabled, ...rest } = block ?? {};

        // Not connected: with no entry it is off already, and only the switch is written when it is on.
        if (needsConnect(connector) && !Object.keys(rest).length)
            return on ? { enabled: true } : undefined;

        if (!on)
            return { ...rest, enabled: false };

        const turned = connector.settings?.turnOn?.(rest) ?? rest;

        // On is what it is with no entry, so nothing is written for it.
        return needsConnect(connector) || connector.onFromStart ? turned : { ...turned, enabled: true };
    });
}
