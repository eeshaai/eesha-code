import { Components } from "react-markdown";
import Markdown from "../../../view/Markdown";

/**
 * A task row's text: inline markdown (code spans, bold, links) rendered
 * without the `<p>` wrapper, since a task row is one line inside a
 * `<span>`.
 */
export const TASK_TEXT: Components = { p: ({ children }) => <>{children}</> };

export function TaskText({ text }: { text: string }) {

    return <Markdown components={TASK_TEXT}>{text}</Markdown>;
}
