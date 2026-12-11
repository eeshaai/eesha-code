import type { AccountRow, AccountUsage } from "../../models/run";
import type { AgentEvent } from "../AgentSession";
import { asText } from "./describe";

/*
 * ACP's sign-in status: whether the agent needs a sign-in, and which
 * account it uses. Shown in the Account section of the Session panel,
 * the same place Kiro's usage and Claude's plan go.
 *
 * Any agent that says it has `auth/status` is asked - claude-agent-acp
 * since 0.109.0. Before that, the `claude-cli` runtime left the Account
 * section empty (see `claudeAccount.ts`).
 */

/** Asks the agent for its sign-in status. Changes nothing on the agent's side. */
export const AUTH_STATUS = "auth/status";

/** The agent saying its sign-in status changed - a sign-in, a sign-out, another account. */
export const AUTH_STATUS_UPDATE = "auth/status_update";

/** How long the ask may take. claude-agent-acp runs `claude auth status` to answer, which can be slow. */
export const AUTH_STATUS_TIMEOUT_MS = 10_000;

/** Whether the agent's `initialize` answer says it has `auth/status`. An object, even `{}`, means yes. */
export function offersAuthStatus(agentCapabilities: unknown): boolean {

    const status = (agentCapabilities as { auth?: { status?: unknown } | null } | undefined)?.auth?.status;

    return typeof status === "object" && status !== null && !Array.isArray(status);
}

/** The sign-in state in plain words. A state this build does not know gives nothing. */
const SIGN_IN: Record<string, string> = {
    authenticated: "Signed in",
    unauthenticated: "Not signed in - sign in to the agent before you start",
    not_required: "Not needed"
};

/**
 * The status as rows, or nothing when it says nothing worth showing.
 *
 * Accounts the agent marks as in use come first and alone. When it marks
 * none, every account it listed is shown. The sign-in line is left out
 * when an account already shows the agent is signed in.
 *
 * The email and organization go in the rows only, never in the notice's
 * text line: ACP asks clients not to log them.
 *
 * Exported for tests.
 */
export function authStatusAccount(status: unknown, at: number): { account: AccountUsage; summary: string } | undefined {

    const raw = status as { state?: unknown; accounts?: unknown } | undefined;

    const state = asText(raw?.state);

    const accounts = (Array.isArray(raw?.accounts) ? raw.accounts : [])
        .filter((one): one is Record<string, unknown> => typeof one === "object" && one !== null && asText((one as { label?: unknown }).label) !== "");

    const shown = accounts.some(one => one.active === true)
        ? accounts.filter(one => one.active === true)
        : accounts;

    const rows: AccountRow[] = [];

    const signIn = SIGN_IN[state];

    if (signIn && !(state === "authenticated" && shown.length))
        rows.push({ key: "Sign-in", value: signIn });

    for (const account of shown) {

        rows.push({ key: "Account", value: asText(account.label) });

        const through = asText(account.description);
        const who = asText(account.email) || asText(account.name);
        const organization = asText(account.organization);

        if (through)
            rows.push({ key: "Through", value: through });

        if (who)
            rows.push({ key: "Signed in as", value: who });

        if (organization)
            rows.push({ key: "Organization", value: organization });
    }

    if (!rows.length)
        return undefined;

    const summary = shown.length && state !== "unauthenticated"
        ? `Account: ${shown.map(one => asText(one.label)).join(", ")}`
        : `Sign-in: ${signIn ?? state}`;

    return { account: { at, rows }, summary };
}

/** The rows as a notice that replaces the last one - the same kind of line Kiro's and Claude's account become. */
export function authStatusNotice(found: { account: AccountUsage; summary: string }, method: string = AUTH_STATUS): AgentEvent {

    return {
        name: method,
        raw: found.account,
        kind: "notice",
        progress: true,
        text: found.summary,
        account: found.account
    };
}
