import { UiIcon } from "../../view/ui";
import { endText, shownOutput } from "../runOutput";
import type { Tested } from "./shared";

/** The last line with something on it: what the Test command printed after any login banner. */
export function lastLine(text: string): string {

    return text.split(/\r?\n/).map(line => line.trim()).filter(Boolean).pop() ?? "";
}

/** What a machine's last Test found, under its block. */
export function TestLine({ name, tested }: { name: string; tested: Tested }) {

    if (tested.running)
        return <p className="ee-settings__quiet" role="status" aria-label={`Test of ${name}`}>Testing… this can take up to a minute.</p>;

    if (tested.problem || !tested.result)
        return <p className="ee-settings__problem" role="status" aria-label={`Test of ${name}`}>{tested.problem ?? "The server did not answer."}</p>;

    const { text, done } = tested.result;
    const output = shownOutput(text);

    if (done.code === 0 && !done.stopped && !done.problem)
        return (
            <div className="eesha-machines__passed" role="status" aria-label={`Test of ${name}`}>
                <UiIcon name="check" /> <span>{lastLine(output) || "Reached"}</span> <span className="ee-settings__quiet">· {endText(done)}</span>
            </div>
        );

    return (
        <div role="status" aria-label={`Test of ${name}`}>
            <div className="ee-settings__problem eesha-machines__failed"><UiIcon name="close" /> <span>Not reached · {endText(done)}</span></div>
            {output ? <pre className="eesha-machines__output">{output}</pre> : null}
        </div>
    );
}
