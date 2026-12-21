import React, { useMemo } from "react";

import { Button } from "../view/ui";
import { workspaceKey } from "../server/protocol";
import { chatAddress, goTo } from "./pageRoute";
import type { WorkspacePageProps } from "./workspacePage/shared";
import { ShownWorkspace } from "./workspacePage/ShownWorkspace";

export { type WorkspacePageProps } from "./workspacePage/shared";

/*
 * A workspace's own page, at `/<workspace name>` (shared/pageAddress.ts). Top to bottom:
 * a box to start a session here, then the cards Resume, New spec and Next
 * work item.
 *
 * No heading: the header's workspace picker names the workspace, and its
 * menu has Edit workspace and Archive. The workspace's specs, sessions
 * and the ones waiting for you are in the Sessions section of the
 * workspace panel.
 *
 * Drawn from the UI library's start page parts, not its WorkspacePage:
 * that one has a heading the header already says, and a box whose button
 * says "Start session", too wide for the narrow column beside a spec.
 */

export default function WorkspacePage(props: WorkspacePageProps): React.JSX.Element {

    const { workspaces, workspaceKey: key, loaded } = props;

    const workspace = useMemo(() => workspaces.find(one => workspaceKey(one) === key), [workspaces, key]);

    if (!workspace)
        return (
            <div className="eesha-gone">
                <h2>{loaded ? "That workspace is not here" : "Loading the workspace..."}</h2>
                {loaded ? <p>It may have been removed. Pick another one in the header, or open the start page.</p> : null}
                {loaded ? <Button variant="primary" onClick={() => goTo(chatAddress(undefined))}>Open the start page</Button> : null}
            </div>
        );

    return <ShownWorkspace {...props} workspace={workspace} />;
}
