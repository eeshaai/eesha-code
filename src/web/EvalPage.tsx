import React from "react";

import { AppHeader, AppShell, HeaderButton } from "../view/ui";
import EeshaLogo from "./EeshaLogo";
import { evalAddress, settingsAddress } from "./pageRoute";
import { PAGE_MIN, PAGE_WIDTH } from "./sideState";
import { EvalList } from "./evalPage/EvalList";
import { EvalOne } from "./evalPage/EvalOne";

/*
 * The Evaluator. It sends one message to a few variants - a runtime, a
 * model and a little setup each - and shows their chats side by side,
 * so the person can compare them. It never says which variant did better.
 *
 *   /eval                       a form to make an evaluation and send it, and the
 *                               list of them. Everything is typed here: the common
 *                               message, and each variant's setup and own text.
 *   /eval/<name>                one evaluation, live: the message it was sent, then
 *                               one column per variant. Nothing is typed there.
 *   /eval/<name>?variant=<v>    the same, with one variant's column as wide as the page
 *   /eval/<name>?view=report    its report - see EvalReport.tsx
 *
 * Each variant works in its own copy of the folder, and nobody is asked:
 * a tool call inside the copy runs, one outside it is refused. A column
 * is a frame showing that variant's own chat (EvalColumn.tsx), so the
 * thread is the one every session has - without its message box.
 *
 * Nothing of an evaluation shows in the session list, the search or the
 * start page.
 */

/** The page's top bar - the same name and Settings link as every page. */
function header(): React.JSX.Element {

    return (
        <AppHeader
            name="Eesha Code"
            href="/"
            hrefTitle="Open the start page"
            logo={<EeshaLogo />}
            end={
                <>
                    <HeaderButton label="Evaluator" href={evalAddress()} current icon="diff" />
                    <HeaderButton label="Settings" href={settingsAddress()} icon="settings" />
                </>
            } />
    );
}

export default function EvalPage({ name }: { name?: string }): React.JSX.Element {

    return (
        <AppShell header={header()} minWidth={PAGE_MIN} scrollBelow={PAGE_WIDTH} narrowText={`Eesha Code needs a window at least ${PAGE_MIN} pixels wide. Make the window wider.`}>
            <div className="eesha-work">
                {name === undefined ? <EvalList /> : <EvalOne name={name} />}
            </div>
        </AppShell>
    );
}
