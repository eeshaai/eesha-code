import { describe, expect, it } from "vitest";

import { authStatusAccount, authStatusNotice, offersAuthStatus } from "../acpAuthStatus";

describe("offersAuthStatus", () => {

    it("is yes only when the agent lists auth.status as an object", () => {

        expect(offersAuthStatus({ auth: { status: {} } })).toBe(true);
        expect(offersAuthStatus({ auth: { status: null } })).toBe(false);
        expect(offersAuthStatus({ auth: { logout: {} } })).toBe(false);
        expect(offersAuthStatus({})).toBe(false);
        expect(offersAuthStatus(undefined)).toBe(false);
    });
});

describe("authStatusAccount", () => {

    it("shows the account in use, and keeps the email out of the notice line", () => {

        const found = authStatusAccount({
            state: "authenticated",
            accounts: [{ label: "Claude Max", active: true, email: "dev@example.com", organization: "Example Ltd" }]
        }, 1000);

        expect(found).toEqual({
            account: {
                at: 1000,
                rows: [
                    { key: "Account", value: "Claude Max" },
                    { key: "Signed in as", value: "dev@example.com" },
                    { key: "Organization", value: "Example Ltd" }
                ]
            },
            summary: "Account: Claude Max"
        });
    });

    it("says a sign-in is needed when the agent has none", () => {

        expect(authStatusAccount({ state: "unauthenticated" }, 1)).toEqual({
            account: { at: 1, rows: [{ key: "Sign-in", value: "Not signed in - sign in to the agent before you start" }] },
            summary: "Sign-in: Not signed in - sign in to the agent before you start"
        });
    });

    it("says no sign-in is needed when the agent says so", () => {

        expect(authStatusAccount({ state: "not_required" }, 1)?.summary).toBe("Sign-in: Not needed");
    });

    it("shows only the accounts marked in use when some are", () => {

        const found = authStatusAccount({
            state: "authenticated",
            accounts: [
                { label: "Anthropic API key", description: "ANTHROPIC_API_KEY", active: true },
                { label: "Claude Pro", active: false, email: "old@example.com" }
            ]
        }, 1);

        expect(found?.account.rows).toEqual([
            { key: "Account", value: "Anthropic API key" },
            { key: "Through", value: "ANTHROPIC_API_KEY" }
        ]);
    });

    it("shows every account when none is marked in use, and a name when there is no email", () => {

        const found = authStatusAccount({
            state: "authenticated",
            accounts: [{ label: "Vertex AI" }, { label: "GitHub", name: "octo" }]
        }, 1);

        expect(found?.account.rows).toEqual([
            { key: "Account", value: "Vertex AI" },
            { key: "Account", value: "GitHub" },
            { key: "Signed in as", value: "octo" }
        ]);
        expect(found?.summary).toBe("Account: Vertex AI, GitHub");
    });

    it("says signed in when the agent is but lists no account", () => {

        expect(authStatusAccount({ state: "authenticated" }, 1)?.account.rows)
            .toEqual([{ key: "Sign-in", value: "Signed in" }]);
    });

    it("gives nothing for a state it does not know and no accounts, or for an account without a label", () => {

        expect(authStatusAccount({ state: "unknown" }, 1)).toBeUndefined();
        expect(authStatusAccount({ state: "someday", accounts: [{ email: "x@example.com" }] }, 1)).toBeUndefined();
        expect(authStatusAccount(undefined, 1)).toBeUndefined();
    });
});

describe("authStatusNotice", () => {

    it("is a notice that replaces the last one and carries the rows", () => {

        const found = { account: { at: 1, rows: [{ key: "Account", value: "Claude Max" }] }, summary: "Account: Claude Max" };

        expect(authStatusNotice(found)).toEqual({
            name: "auth/status",
            raw: found.account,
            kind: "notice",
            progress: true,
            text: "Account: Claude Max",
            account: found.account
        });

        expect(authStatusNotice(found, "auth/status_update").name).toBe("auth/status_update");
    });
});
