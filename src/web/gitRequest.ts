import { API, type GitAction } from "../server/protocol";
import { bridge } from "./bridge";

/*
 * One git action, run by the server in one repository: the request every
 * button that changes a repository makes - the Git panel's, and the
 * editor's Stage block, Revert block, Accept and Complete merge.
 */

/** How a git action went: it worked (with git's words, when it said any), or why it did not. */
export type GitActionResult = { ok: true; text?: string } | { ok: false; problem: string };

export async function runGitAction(root: string, action: GitAction): Promise<GitActionResult> {

    try {

        const answer = await bridge.request<{ ok?: boolean; text?: string }>(API.gitAction, bridge.viewBody({ root, action }));

        if (!answer.ok)
            return { ok: false, problem: answer.problem ?? "Git did not say what went wrong." };

        return answer.text ? { ok: true, text: answer.text } : { ok: true };

    } catch {

        return { ok: false, problem: "Could not reach the server." };
    }
}
