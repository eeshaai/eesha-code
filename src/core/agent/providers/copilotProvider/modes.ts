

/*
 * Copilot's modes, and what the plan mode's exit asks to do next.
 */

/**
 * The modes ghcp offers: the CLI's own `interactive` and `plan`. Its
 * third, `autopilot`, runs to the end without anyone and turns tool
 * approval off, so it is never offered.
 */
export const COPILOT_MODES: readonly { id: string; name: string; description: string }[] = [
    { id: "interactive", name: "Agent", description: "Works on the task, asking before each tool call as permissions say." },
    { id: "plan", name: "Plan", description: "Writes a plan first, and asks to leave plan mode before building." }
];

/**
 * What to answer when Copilot asks to leave plan mode. Its choices are
 * `autopilot`, `autopilot_fleet`, `interactive` ("build on default
 * permissions") and `exit_only` (read from CLI 1.0.85). The two autopilot
 * ones are never picked: the recommended one when it is not autopilot,
 * else `interactive`, else `exit_only`. Undefined when neither is on
 * offer, and the request is refused.
 *
 * Exported for tests.
 */
export function exitPlanAction(request: { actions?: string[]; recommendedAction?: string }): string | undefined {

    const actions = Array.isArray(request.actions) ? request.actions : [];
    const safe = (action: string | undefined) => !!action && actions.includes(action) && !action.startsWith("autopilot");

    if (safe(request.recommendedAction))
        return request.recommendedAction;

    return ["interactive", "exit_only"].find(safe);
}
