import React, { useContext } from "react";
import { CommandBlockContext, isShellFence } from "../commandBlock";
import { saveTextFile } from "../text/download";
import { CodeBlock, UiIcon } from "../ui";
import { fenceFileName } from "./fenceFile";
import { StepsCard } from "./StepsCard";
import { STEPS_FENCE } from "./stepsFence";

export { fenceMeta } from "./fenceFile";

/** Every piece of text under a node, in order - what a code fence holds. */
export function textOf(node: React.ReactNode): string {

    if (typeof node === "string" || typeof node === "number")
        return String(node);

    if (Array.isArray(node))
        return node.map(textOf).join("");

    if (React.isValidElement(node))
        return textOf((node.props as { children?: React.ReactNode }).children);

    return "";
}

/**
 * A fenced code block, as the UI library's CodeBlock: the language, a
 * Download button, a copy button and line numbers. `children` is what
 * react-markdown hands a `pre` - a `code` element whose class names the
 * language. `meta` is the text after the language on the fence line
 * (see `fenceMeta`); a file name there is the name Download saves under.
 */
export function CodeFence({ children, meta }: { children: React.ReactNode; meta?: string }) {

    const code = React.Children.toArray(children)[0];

    const className = React.isValidElement(code)
        ? (code.props as { className?: string }).className ?? ""
        : "";

    const language = /\blanguage-([\w+-]+)/.exec(className)?.[1];
    const text = textOf(children).replace(/\n$/, "");

    // A shell command, where the host can run one (see commandBlock.ts).
    const Command = useContext(CommandBlockContext);

    // Things to do by hand, one at a time (see StepsCard.tsx).
    if (language === STEPS_FENCE)
        return <StepsCard text={text} meta={meta} />;

    if (Command && language && isShellFence(language))
        return <Command code={text} language={language} />;

    const filename = fenceFileName(language, meta);

    const download = (
        <button
            type="button"
            className="ee-code-block__copy"
            onClick={() => void saveTextFile(filename, text).catch(() => undefined)}
            aria-label={`Download ${filename}`}
            title={`Download ${filename}`}
        >
            <UiIcon name="download" />
        </button>
    );

    return <CodeBlock code={text} language={language} actions={download} />;
}
