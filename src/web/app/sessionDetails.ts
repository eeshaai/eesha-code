import { useEffect, useMemo, useState } from "react";

import type { SessionExtras } from "../../view/chat/SessionPanel";
import { API, type ConnectorCard, type SessionInfo, type SettingsView } from "../../server/protocol";
import { bridge } from "../bridge";
import { settingsAddress } from "../pageRoute";
import { sessionConnector } from "./helpers";

/*
 * What the Session details window shows that the chat view does not know.
 */

export function useSessionDetails(sessionOpen: boolean, watchKey: string, running: boolean) {

    /** What the Session details show that the chat view does not know - read while the window is open. */
    const [sessionInfo, setSessionInfo] = useState<SessionInfo | undefined>();
    const [connectorCards, setConnectorCards] = useState<ConnectorCard[] | undefined>();
    const [toolsOff, setToolsOff] = useState<Record<string, string[]> | undefined>();

    // The Session details' own reads: the steering files and the MCP
    // servers Eesha Code sends, the connectors, and the tools the settings
    // turn off. Read when the window opens, when the session or its
    // folders change, and when a turn ends.
    useEffect(() => {

        if (!sessionOpen)
            return;

        let gone = false;

        void bridge.request<SessionInfo & { problem?: string }>(API.sessionInfo, { view: bridge.view })
            .then(answer => { if (!gone && !answer.problem) setSessionInfo(answer); })
            .catch(() => undefined);

        void bridge.request<{ cards?: ConnectorCard[] }>(API.connectors, { kept: true })
            .then(answer => { if (!gone && answer.cards) setConnectorCards(answer.cards); })
            .catch(() => undefined);

        void bridge.request<Partial<SettingsView>>(API.settings, {})
            .then(answer => {
                if (!gone && answer.runtimeTools)
                    setToolsOff(Object.fromEntries(Object.entries(answer.runtimeTools).map(([id, tools]) => [id, tools.toolsOff])));
            })
            .catch(() => undefined);

        return () => { gone = true; };
    }, [sessionOpen, watchKey, running]);

    const sessionExtras = useMemo((): SessionExtras => ({
        ...(toolsOff ? { toolsOff } : {}),
        ...(sessionInfo ? { sentServers: sessionInfo.sentServers, instructionFiles: sessionInfo.instructionFiles } : {}),
        ...(connectorCards ? { connectors: connectorCards.map(sessionConnector) } : {}),
        connectorsHref: settingsAddress("connectors"),
        runtimesHref: settingsAddress("runtimes")
    }), [toolsOff, sessionInfo, connectorCards]);

    return sessionExtras;
}
