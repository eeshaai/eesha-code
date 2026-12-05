import { useCallback, useEffect, useState } from "react";

import { type AiOptions, API, type EvalTask } from "../../server/protocol";
import { bridge } from "../bridge";
import { applyFontSize, applyTheme } from "../theme";
import { applyWindows } from "../windowMode";

/*
 * Helpers that more than one part of EvalPage.tsx uses.
 */

/** The server's line: the theme and text size, and a call when something of an evaluation changed. */
export function useServer(onChange: (name?: string) => void): void {

    useEffect(() => {

        const off = bridge.onPage(message => {

            switch (message.type) {

                case "eesha.hello":

                    applyTheme(message.theme);
                    applyFontSize(message.fontSize);

                    return onChange();

                case "eesha.theme":
                    return applyTheme(message.theme);

                case "eesha.fontSize":
                    return applyFontSize(message.fontSize);

                case "eesha.windows":
                    return applyWindows(message.windows);

                case "eesha.evalChanged":
                    return onChange(message.name);

                // A variant's turn started or ended in one of the frames.
                case "eesha.listChanged":
                    return onChange();
            }
        });

        bridge.connect();

        return off;

    }, [onChange]);
}

/** The runtimes on offer with their models and modes. Nothing until the server has answered. */
export function useAiOptions(): AiOptions | undefined {

    const [options, setOptions] = useState<AiOptions | undefined>();

    useEffect(() => {

        void bridge.request<AiOptions>(API.aiOptions, {}).then(answer => {

            if (!answer.problem && Array.isArray(answer.runtimes))
                setOptions(answer);
        });

    }, []);

    return options;
}

/** The saved tasks, where own ones go, and the own files that could not be read. `read` reads them again. */
export function useEvalTasks(): { tasks: EvalTask[]; folder: string; problems: string[]; read(): void } {

    const [state, setState] = useState<{ tasks: EvalTask[]; folder: string; problems: string[] }>({ tasks: [], folder: "", problems: [] });

    const read = useCallback(() => {

        void bridge.request<{ tasks?: EvalTask[]; folder?: string; problems?: string[] }>(API.evalTasks, {}).then(answer => {

            if (!answer.problem)
                setState({ tasks: answer.tasks ?? [], folder: answer.folder ?? "", problems: answer.problems ?? [] });
        });

    }, []);

    useEffect(read, [read]);

    return { ...state, read };
}
