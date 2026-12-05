import { LibraryPromptDialog, type PromptDialogRequest } from "../../view/ui";
import { KEEP_FOLDER, type PromptRequest } from "../../server/protocol";

/** A connector's name as the question says it. */
export function connectorName(connector: string): string {

    return connector === "ado" ? "Azure DevOps" : connector === "memory" ? "Memory" : "GitHub";
}

/** A line of text, or yes/no. `onAnswer(undefined)` is backing out. */
export function PromptDialog({ prompt, onAnswer }: { prompt: PromptRequest; onAnswer(value: string | undefined): void }) {

    // A connector write the AI asks to make: asked
    // every time, whatever the permission level. Closing it is a no.
    const request: PromptDialogRequest = prompt.kind === "write"
        ? { kind: "allow", title: `${connectorName(prompt.connector)}: the agent asks to make a change`, text: prompt.text, detail: `Tool: ${prompt.tool}`, ariaLabel: "Allow a connector change" }
        : prompt;

    // A delete that leaves a folder with no session: its Keep tick box,
    // left ticked, goes back as KEEP_FOLDER after the action.
    return <LibraryPromptDialog prompt={request} onAnswer={(value, keep) => onAnswer(value !== undefined && keep ? value + KEEP_FOLDER : value)} />;
}
