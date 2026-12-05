import React, { useContext } from "react";
import { CommandBlockContext, isShellFence } from "../commandBlock";
import { CodeBlock } from "../ui";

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
 * A fenced code block, as the UI library's CodeBlock: the language, a copy
 * button and line numbers. `children` is what react-markdown hands a
 * `pre` - a `code` element whose class names the language.
 */
export function CodeFence({ children }: { children: React.ReactNode }) {

    const code = React.Children.toArray(children)[0];

    const className = React.isValidElement(code)
        ? (code.props as { className?: string }).className ?? ""
        : "";

    const language = /\blanguage-([\w+-]+)/.exec(className)?.[1];
    const text = textOf(children).replace(/\n$/, "");

    // A shell command, where the host can run one (see commandBlock.ts).
    const Command = useContext(CommandBlockContext);

    if (Command && language && isShellFence(language))
        return <Command code={text} language={language} />;

    return <CodeBlock code={text} language={language} />;
}
