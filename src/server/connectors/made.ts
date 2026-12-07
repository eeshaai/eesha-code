import type { MadeKind } from "../../shared/chatMessages";

/*
 * What a connector write made, read from the tool's input and its
 * result, for the session's list of things it made (see sessionMade.ts):
 *
 * - a tool that makes something new gives `made`: its kind, a title and
 *   its link
 * - a tool that changes an issue or a work item gives `changed`: that
 *   item's link, so the list can mark it if this session made it
 * - every other tool - comments, votes, approvals, cancels, re-runs -
 *   gives nothing: they make nothing new
 *
 * A result with no link gives nothing either.
 */

export type MadeOutcome =
    | { made: { kind: MadeKind; title: string; link: string } }
    | { changed: string };

type Fields = Record<string, unknown>;

const str = (value: unknown): string | undefined => typeof value === "string" && value.trim() ? value.trim() : undefined;

const num = (value: unknown): string | undefined => typeof value === "number" ? String(value) : str(value);

/** Each tool that makes something: its kind, and its title from the input and the result. */
const MAKERS: Record<string, { kind: MadeKind; title(input: Fields, result: Fields): string | undefined }> = {

    gh_create_pull_request: { kind: "pull", title: input => str(input.title) },

    gh_create_issue: { kind: "issue", title: input => str(input.title) },

    gh_create_release: { kind: "release", title: (input, result) => str(result.name) ?? str(result.tag) ?? str(input.tag) },

    gh_run_workflow: {
        kind: "workflowRun",
        title: (_input, result) => str(result.workflow) && `${str(result.workflow)}${str(result.ref) ? ` on ${str(result.ref)}` : ""}`
    },

    ado_create_pull_request: { kind: "pull", title: input => str(input.title) },

    ado_create_work_item: {
        kind: "workItem",
        title: (input, result) => {

            const item = (result.item ?? {}) as Fields;
            const title = str(item.title) ?? str(input.title);
            const id = num(item.id);

            return title && id ? `${str(item.type) ?? str(input.type) ?? "Work item"} ${id}: ${title}` : title;
        }
    },

    ado_start_build_run: {
        kind: "build",
        title: (_input, result) => [str(result.pipeline) ?? "Build", num(result.number) ?? num(result.id)].filter(Boolean).join(" ")
    },

    ado_start_release: { kind: "release", title: (_input, result) => str(result.name) ?? (num(result.id) ? `Release ${num(result.id)}` : undefined) }
};

/** The tools that change an item the session may have made. */
const CHANGERS = new Set(["gh_update_issue", "ado_update_work_item"]);

/** What this successful write made or changed. Nothing: it is not one the list keeps. */
export function madeBy(tool: string, input: Fields, result: unknown): MadeOutcome | undefined {

    if (!result || typeof result !== "object" || Array.isArray(result))
        return undefined;

    const fields = result as Fields;
    const link = str(fields.link);

    if (!link)
        return undefined;

    if (CHANGERS.has(tool))
        return { changed: link };

    const maker = MAKERS[tool];

    if (!maker)
        return undefined;

    return { made: { kind: maker.kind, title: maker.title(input, fields) || link, link } };
}
