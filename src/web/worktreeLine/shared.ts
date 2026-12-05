import { useEffect, useState } from "react";
import { API, type WorktreeView } from "../../server/protocol";
import { bridge } from "../bridge";

/*
 * Helpers that more than one part of WorktreeLine.tsx uses.
 */

/** "1 commit", "3 commits". */
export function count(number: number, one: string, many: string): string {

    return `${number} ${number === 1 ? one : many}`;
}

/**
 * A workspace's worktree as it is now - or, with `chatId` of a session
 * on its own branch, that branch. Read again whenever `again` changes,
 * or `reload` is called.
 */
export function useWorktreeView(key: string, again?: unknown, chatId?: string): { view?: WorktreeView; problem?: string; reload(): void } {

    const [state, setState] = useState<{ view?: WorktreeView; problem?: string }>({});
    const [round, setRound] = useState(0);

    useEffect(() => {

        let live = true;

        void bridge.request<WorktreeView>(API.worktreeState, { key, ...(chatId ? { chatId } : {}) })
            .then(answer => { if (live) setState(answer.problem ? { problem: answer.problem } : { view: answer }); })
            .catch(error => { if (live) setState({ problem: (error as Error).message }); });

        return () => { live = false; };
    }, [key, again, round, chatId]);

    return { ...state, reload: () => setRound(now => now + 1) };
}
