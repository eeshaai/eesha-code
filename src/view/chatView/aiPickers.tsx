import { runtimeName, runtimeNote } from "../../shared/runtimeNames";
import { useEffect, useState } from "react";
import { Button, ModelRefreshButton, Modal, Select } from "../ui";
import { AiChoiceMessage, AiSource, StageAi } from "../../shared/runMessages";
import type { AgentModeOption, ModelOption, ProviderPart } from "../ui";
import type { ComposeAi, ComposeHandover } from "./props";

/*
 * The runtime, model, mode and effort pickers, and the Handover modal that uses them.
 */

/** Where a picker value came from, said the way the tooltip says it. */
export function sourceText(source: AiSource): string {

    switch (source) {

        case "pick": return "your pick in this panel";
        case "stage": return "this stage's ai: in style.yml";
        case "style": return "the style's ai: in style.yml";
        case "settings": return "settings.json";
        default: return "the default";
    }
}

/** What a runtime is called on screen - one name everywhere (shared/runtimeNames.ts). */
export const runtimeLabel = runtimeName;

/** A runtime as a row of the runtime picker: its name, and a line on what it is. */
export function runtimeOption(id: string): { id: string; name: string; description?: string } {

    const note = runtimeNote(id);

    return { id, name: runtimeName(id), ...(note ? { description: note } : {}) };
}

/**
 * The models the compose box's model button offers for the runtime in
 * effect, as the UI library's PromptInput takes them.
 *
 * `auto` first, always. The value in effect is kept in the list even
 * when the catalogue does not carry it - a model pinned in settings.json
 * that the account cannot see is still what the phase will be sent, and
 * the button must say so rather than show the first thing it can. One
 * entry per id: a catalogue can carry its own `auto`, and the value in
 * effect may be in the catalogue too - it then keeps the name and
 * multiplier the runtime sent. The multiplier (Copilot's premium
 * requests, Kiro v3's credit rate) shows beside the name, "free" for 0.
 *
 * "Custom…" at the end of the menu (the library's `allowCustomModel`)
 * takes a typed id for a model the list does not carry - the fetch
 * failed, or the id is newer than the CLI knows. The runtime checks it
 * when the session opens, and refuses one it does not know rather than
 * running on something else.
 */
export function modelOptionsOf(current: StageAi, choice: AiChoiceMessage): ModelOption[] {

    const listed = choice.models?.[current.provider] ?? [];
    const inEffect = listedModelOf(current, choice);
    const inEffectId = inEffect?.id ?? current.model;

    return [
        { id: "auto", name: "auto" },
        inEffect ?? { id: current.model, name: current.model },
        ...listed
    ]
        .filter((model, index, all) => all.findIndex(one => one.id === model.id) === index)
        .map(model => ({
            id: model.id,
            name: model.name ?? model.id,
            ...(model.multiplier !== undefined
                ? { costMultiplier: model.multiplier === 0 ? "free" : `${model.multiplier}x` }
                : "price" in model && model.price ? { costMultiplier: model.price } : {}),

            // Greyed out, not hidden - except the one in effect, which
            // stays pickable so the button still says what will run.
            ...("disabled" in model && model.disabled && model.id !== inEffectId
                ? { disabled: true, description: "Not enabled for your account" }
                : {})
        }));
}

/**
 * The listed row for the model in effect: the row with its id, else the
 * row that has it as another name - a pick saved as `opus` shows on the
 * `claude-opus-5-5` row.
 */
export function listedModelOf(current: StageAi, choice: AiChoiceMessage): NonNullable<AiChoiceMessage["models"]>[string][number] | undefined {

    const listed = choice.models?.[current.provider] ?? [];

    return listed.find(model => model.id === current.model)
        ?? listed.find(model => model.aliases?.includes(current.model));
}

/**
 * The mode button's list and value for the runtime in effect, when that
 * runtime has modes (Kiro v3). Undefined hides the button.
 *
 * The value is the person's pick when it is for this runtime, else the
 * mode a new session starts in.
 */
export function modeChoiceOf(current: StageAi, choice: AiChoiceMessage): { options: AgentModeOption[]; value?: string } | undefined {

    const listed = choice.modes?.[current.provider];

    if (!listed?.modes.length)
        return undefined;

    const picked = choice.pick?.provider === current.provider ? choice.pick.mode : undefined;

    return {
        options: listed.modes.map(mode => ({
            id: mode.id,
            name: mode.name ?? mode.id,
            ...(mode.description ? { description: mode.description } : {})
        })),
        value: picked ?? listed.current
    };
}

/**
 * The pick to send when only the model or only the mode changes: the
 * runtime in effect, and the other of the two kept as it was picked.
 * Without this, picking a mode would drop a picked model and the other
 * way round.
 */
export function pickWith(
    current: StageAi,
    choice: AiChoiceMessage,
    change: { model?: string; mode?: string; effort?: string }
): { provider: string; model?: string; mode?: string; effort?: string } {

    const own = choice.pick?.provider === current.provider ? choice.pick : undefined;
    const model = "model" in change ? change.model : own?.model;
    const mode = "mode" in change ? change.mode : own?.mode;
    const effort = "effort" in change ? change.effort : own?.effort;

    return {
        provider: current.provider,
        ...(model ? { model } : {}),
        ...(mode ? { mode } : {}),
        ...(effort ? { effort } : {})
    };
}

/** The Effort picker's "no pick" entry: the model's own default. */
export const DEFAULT_EFFORT = "default";

/**
 * The Effort picker's list and value for the model in effect, when the
 * runtime lists effort levels for it (claude, claude-cli). Undefined
 * hides the picker - always on `auto`, where the runtime picks the
 * model and so its effort too. "Default" comes first - the model's own
 * level.
 *
 * The value is the person's pick when it is for this runtime and this
 * model offers it, else Default: a level picked on another model that
 * this one lacks would only be refused when the session opens.
 */
export function effortChoiceOf(current: StageAi, choice: AiChoiceMessage): { options: { id: string; label: string }[]; value: string } | undefined {

    if (current.model === "auto")
        return undefined;

    const listed = listedModelOf(current, choice);
    const efforts = listed && "efforts" in listed ? listed.efforts : undefined;

    if (!efforts?.length)
        return undefined;

    const picked = choice.pick?.provider === current.provider ? choice.pick.effort : undefined;

    return {
        options: [
            { id: DEFAULT_EFFORT, label: "Default effort" },
            ...efforts.map(level => ({ id: level, label: `Effort: ${level}` }))
        ],
        value: picked && efforts.includes(picked) ? picked : DEFAULT_EFFORT
    };
}

/**
 * The provider line above the compose text: runtime › mode › model ›
 * effort, each a word that opens its own list - see the UI library's
 * `ProviderPart`. Mode shows only for a runtime that has modes, effort
 * only for a model that lists levels.
 *
 * Every change is a pick sent the moment it is made; nothing goes to the
 * agent here - the next message runs on it. Changing the runtime drops
 * the picked model, mode and effort: they belong to the runtime they were
 * picked for, and carrying a model over would hand Claude a Copilot
 * model name.
 *
 * Once the chat has started (`locked`) the runtime cannot change here.
 * With Handover offered, the runtime word opens the Handover modal
 * instead of a list.
 *
 * A part the person picked, over what the files say, is drawn in the
 * accent colour, and the runtime gets a ✕ that clears the whole pick.
 * The tooltips say which file did say.
 *
 * `running`: a turn is in flight. The mode and the model cannot change
 * until it ends; the runtime and the effort can - the same as when they
 * were the toolbar's buttons.
 */
export function providerPartsOf(
    ai: ComposeAi,
    { running, onHandover, refreshModels }: { running: boolean; onHandover(): void; refreshModels?(provider: string): void }
): ProviderPart[] {

    const { current, choice, onPick, locked, held, handover } = ai;

    const own = choice.pick?.provider === current.provider ? choice.pick : undefined;
    const runtime = runtimeLabel(current.provider);

    // The list includes whatever is in effect even when the panel does
    // not offer it (an ACP agent removed from settings.json since), so
    // the line never shows a blank for a real value.
    const providers = choice.providers.includes(current.provider)
        ? choice.providers
        : [current.provider, ...choice.providers];

    const parts: ProviderPart[] = [{
        id: "runtime",
        title: "Runtime",
        icon: "sparkle",
        options: providers.map(id => runtimeOption(id)),
        value: current.provider,
        onChange: id => { if (id !== current.provider) onPick({ provider: id }); },
        ...(handover
            ? {
                onClick: onHandover,
                ariaLabel: `Handover - now on ${runtime}`,
                tooltip: `On ${runtime}. Click to move this session to another runtime`
            }
            : {
                tooltip: `Runtime - from ${sourceText(current.providerFrom)}`,
                disabled: locked === true,
                picked: choice.pick !== undefined
            }),
        ...(!locked && !handover
            ? {
                onReset: () => onPick(undefined),
                resetLabel: "Reset the runtime and model",
                resetTitle: "Back to what settings.json and the style say"
            }
            : {})
    }];

    // A phase chat: the runtime only. The model and the effort come from
    // style.yml and settings.json.
    if (held)
        return parts;

    const mode = modeChoiceOf(current, choice);

    if (mode)
        parts.push({
            id: "mode",
            title: "Mode",
            icon: "route",
            narrow: "icon",
            options: mode.options,
            value: mode.value ?? "",
            onChange: id => { if (id !== mode.value) onPick(pickWith(current, choice, { mode: id })); },
            disabled: running,
            picked: own?.mode !== undefined
        });

    // Disabled with "Loading…" while the runtime's models and modes are
    // still being fetched (an ACP agent starts a session to list them).
    // The mode part shows up once they land.
    const loading = choice.loading?.includes(current.provider) === true;
    const refreshing = choice.refreshing?.includes(current.provider) === true;

    // A model saved under another name (`opus`) shows as its listed row.
    const model = listedModelOf(current, choice)?.id ?? current.model;

    parts.push({
        id: "model",
        title: "Model",
        icon: "brain",
        prefix: "Model:",
        narrow: "cut",
        options: modelOptionsOf(current, choice),
        value: model,
        onChange: id => { if (id !== model) onPick(pickWith(current, choice, { model: id })); },
        allowCustom: true,
        loading,
        ...(loading
            ? { ariaLabel: "Loading models…", tooltip: "Loading models…" }
            : { tooltip: `Model - from ${sourceText(current.modelFrom)}` }),
        disabled: running,
        picked: own?.model !== undefined,
        // At the foot of the model list: fetch the runtime's list again.
        // The host replaces ~/.eesha/models/<runtime>.json when
        // the fetch gives a list, and keeps the list it has when it fails.
        ...(refreshModels
            ? {
                actions: [{
                    id: "refresh",
                    label: "Refresh the model list",
                    icon: "refresh",
                    title: refreshing
                        ? "Fetching the model list again…"
                        : "Fetch the model list again. Replaces the saved list for this runtime.",
                    busy: refreshing,
                    onClick: () => refreshModels(current.provider)
                }]
            }
            : {})
    });

    const effort = effortChoiceOf(current, choice);

    if (effort)
        parts.push({
            id: "effort",
            title: "Effort",
            icon: "speed",
            prefix: "Effort:",
            options: effort.options.map(one => ({ id: one.id, name: one.id === DEFAULT_EFFORT ? "Default" : one.id })),
            value: effort.value,
            onChange: id => {

                if (id !== effort.value)
                    onPick(pickWith(current, choice, { effort: id === DEFAULT_EFFORT ? undefined : id }));
            },
            tooltip: "How hard the model thinks - higher is slower and costs more",
            picked: effort.value !== DEFAULT_EFFORT
        });

    return parts;
}

/**
 * The Handover modal: the runtime and model to carry the chat on, then
 * Start. The runtime it is on now is not offered - handing over to
 * itself would only throw the session away.
 *
 * The model list is the picked runtime's, once fetched; until then it
 * offers `auto`, which lets the runtime choose.
 */
export function HandoverModal({ show, current, choice, handover, refreshModels, onClose }: {
    show: boolean;
    current: StageAi;
    choice: AiChoiceMessage;
    handover: ComposeHandover;

    /** See `ChatViewProps.onRefreshModels`. */
    refreshModels?(provider: string): void;

    onClose(): void;
}) {

    const others = choice.providers.filter(id => id !== current.provider);

    const [provider, setProvider] = useState<string | undefined>(others[0]);
    const [model, setModel] = useState("auto");

    // Opened again, or the list changed under it: a runtime still on offer.
    const picked = provider !== undefined && others.includes(provider) ? provider : others[0];

    // Its model list, which may not have been asked for yet.
    useEffect(() => {

        if (show && picked)
            handover.onModels(picked);

    }, [show, picked]);

    const models = [
        { id: "auto", label: "auto" },
        ...(picked ? choice.models?.[picked] ?? [] : [])
            .filter(one => one.id !== "auto")
            .map(one => ({ id: one.id, label: one.name ?? one.id }))
    ];

    // Its models are still being fetched (an ACP agent starts a session to
    // list them): the model field says so and cannot be opened till then.
    const loading = picked !== undefined && choice.loading?.includes(picked) === true;

    const start = (): void => {

        if (!picked)
            return;

        onClose();
        handover.onStart({ provider: picked, ...(model !== "auto" ? { model } : {}) });
    };

    return (
        <Modal show={show} centered ariaLabel="Hand this session over to another runtime" onHide={onClose}>

            <Modal.Header closeButton onClose={onClose}>
                <Modal.Title>Handover</Modal.Title>
            </Modal.Header>

            <Modal.Body>
                <div className="chat-handover">

                    <p className="chat-handover__text">
                        Now on {runtimeLabel(current.provider)}. The conversation so far is saved to a file,
                        and a new session on the runtime you pick reads it, then tells you where things stand.
                    </p>

                    {others.length
                        ? (
                            <>
                                <label className="chat-handover__field">
                                    <span>Runtime</span>
                                    <Select
                                        aria-label="Hand over to runtime"
                                        size="sm"
                                        sort={false}
                                        hideSearch
                                        items={others.map(id => ({ id, label: runtimeLabel(id) }))}
                                        labelKey="label"
                                        valueKey="id"
                                        value={picked}
                                        onChange={id => { setProvider(String(id)); setModel("auto"); }} />
                                </label>

                                <div className="chat-handover__field">
                                    <span>Model</span>
                                    <span className="chat-handover__model">
                                        <Select
                                            aria-label="Hand over to model"
                                            size="sm"
                                            sort={false}
                                            items={models}
                                            labelKey="label"
                                            valueKey="id"
                                            disabled={loading}
                                            placeholder="Loading models…"
                                            value={loading ? undefined : models.some(one => one.id === model) ? model : "auto"}
                                            onChange={id => setModel(String(id))} />

                                        {picked && refreshModels && (
                                            <ModelRefreshButton
                                                provider={picked}
                                                busy={choice.refreshing?.includes(picked) === true}
                                                onRefresh={refreshModels} />
                                        )}
                                    </span>
                                </div>
                            </>
                        )
                        : <p className="chat-handover__text">No other runtime is listed in <code>ai.providers</code>.</p>}
                </div>
            </Modal.Body>

            <Modal.Footer>
                <Button type="button" fill="ghost" size="sm" onClick={onClose}>Cancel</Button>
                <Button type="button" variant="primary" size="sm" disabled={!picked} onClick={start}>Start</Button>
            </Modal.Footer>
        </Modal>
    );
}
