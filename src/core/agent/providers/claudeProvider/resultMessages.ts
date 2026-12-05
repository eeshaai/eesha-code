import type { ModelSpend } from "../../../models/run";

import { AgentEvent } from "../../AgentSession";
import type { Sdk } from "./claudeSdk";
import { describeUsage, resultFailure, type ClaudeEventTranslator, type ClaudeModelUsage } from "./eventTranslator";

/*
 * The end of a Claude turn: its result, and what it cost per model.
 */

/** The turn's end: what it cost, whether it failed, and that it is over. */
export function result(translator: ClaudeEventTranslator, message: Sdk<"result">): AgentEvent[] {

    const events: AgentEvent[] = [];

    // The turn's bill, as an event so every surface watching the
    // conversation gets it - the sentence for a log, the dollar
    // difference beside it for a surface adding the session up.
    const bill = describeUsage(message);

    if (bill) {

        const sessionId = (message as { session_id?: unknown }).session_id;

        // A reopened conversation: the runtime restored its totals,
        // so the turn is measured from them, not from zero.
        if (!translator.seeded && typeof sessionId === "string" && translator.totals) {

            const prior = translator.totals.read(sessionId);

            if (prior) {

                translator.lastCostUsd = prior.costUsd;

                for (const [name, model] of Object.entries(prior.byModel))
                    translator.lastByModel.set(name, model);
            }
        }

        translator.seeded = true;

        const charged = translator.charged(message);

        const models = chargedByModel(translator, message);

        if (typeof sessionId === "string")
            translator.totals?.write(sessionId, {
                costUsd: translator.lastCostUsd,
                byModel: Object.fromEntries(translator.lastByModel)
            });

        events.push({
            ...translator.common(message),
            kind: "notice",
            text: `Turn finished - ${bill}`,
            ...(charged === undefined ? {} : { cost: [{ amount: charged, unit: "USD" }] }),
            ...(models.length ? { models } : {}),

            // The SDK's count of model round trips in this one turn -
            // a question asked through a tool and its answer stay in
            // the same turn but cost a call each.
            ...(typeof message.num_turns === "number" && message.num_turns > 0 ? { calls: message.num_turns } : {})
        });
    }

    const failure = resultFailure(message);

    if (failure)
        events.push({ ...translator.common(message), kind: "error", message: failure });

    // Idle either way: AgentSessions' `untilIdle` policy waits on it.
    events.push({ ...translator.common(message), kind: "idle" });

    return events;
}

/**
 * The same difference as {@link charged}, split by the model that
 * ran - see {@link lastByModel}. Empty when the SDK named no model,
 * and models whose totals did not move are left out, so a turn on
 * one model does not list every model the session has ever used.
 *
 * The SDK's own note says to prefer `modelUsage` over the top-level
 * `usage` for accounting: it covers sub-agents and the CLI's own
 * internal calls, which the top-level figure does not.
 */
export function chargedByModel(translator: ClaudeEventTranslator, message: Sdk<"result">): ModelSpend[] {

    const usage = (message as { modelUsage?: Record<string, ClaudeModelUsage> }).modelUsage;

    if (!usage)
        return [];

    const charged: ModelSpend[] = [];

    for (const [name, model] of Object.entries(usage)) {

        const cost = model?.costUSD ?? 0;

        const input = (model?.inputTokens ?? 0)
            + (model?.cacheReadInputTokens ?? 0)
            + (model?.cacheCreationInputTokens ?? 0);

        const output = model?.outputTokens ?? 0;

        const cached = model?.cacheReadInputTokens ?? 0;

        const seen = translator.lastByModel.get(name);
        const last = seen ?? { cost: 0, input: 0, output: 0, cached: 0 };

        // A total below the last one is a counter reset, the same
        // case {@link charged} handles - take the whole of it.
        const since = {
            cost: cost >= last.cost ? cost - last.cost : cost,
            input: input >= last.input ? input - last.input : input,
            output: output >= last.output ? output - last.output : output,
            cached: cached >= last.cached ? cached - last.cached : cached
        };

        translator.lastByModel.set(name, { cost, input, output, cached });

        if (since.cost <= 0 && since.input <= 0 && since.output <= 0)
            continue;

        charged.push({
            model: model?.canonicalModel || name,
            ...(since.cost > 0 ? { cost: [{ amount: since.cost, unit: "USD" }] } : {}),
            inputTokens: since.input,
            outputTokens: since.output,
            ...(since.cached > 0 ? { cachedTokens: since.cached } : {})
        });
    }

    return charged;
}
