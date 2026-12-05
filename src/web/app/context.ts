import { createContext, useContext } from "react";

import type { useAppState } from "../App";

/*
 * Everything the page knows, for the parts of the page in this folder.
 * App.tsx works it out on each draw and hands it down here, so every
 * part draws from the same values, as when they were all one function.
 */

export type AppState = ReturnType<typeof useAppState>;

export const AppContext = createContext<AppState | undefined>(undefined);

/** The page's state. Only inside App. */
export function useApp(): AppState {

    const app = useContext(AppContext);

    if (!app)
        throw new Error("useApp is used outside App.");

    return app;
}
