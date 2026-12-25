import { Fragment } from "react";

/*
 * The AI's text, drawn simply: paragraphs, ``` code blocks, `inline code`
 * and **bold**. Enough to read an answer on a phone. The PC's own page has
 * the full Markdown view. Nothing here makes HTML from the text, so the
 * text cannot add links or scripts to the page.
 */

function inline(text: string) {

    const parts = text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g);

    return parts.map((part, index) => {

        if (part.startsWith("`") && part.endsWith("`") && part.length > 1)
            return <code key={index}>{part.slice(1, -1)}</code>;

        if (part.startsWith("**") && part.endsWith("**") && part.length > 3)
            return <strong key={index}>{part.slice(2, -2)}</strong>;

        return <Fragment key={index}>{part}</Fragment>;
    });
}

export function Text({ text }: { text: string }) {

    const blocks = text.split(/^```[^\n]*\n?/m);

    return (
        <>
            {blocks.map((block, index) => index % 2 === 1
                ? <pre key={index} className="code">{block.replace(/\n$/, "")}</pre>
                : block.split(/\n{2,}/).filter(paragraph => paragraph.trim()).map((paragraph, at) =>
                    <p key={`${index}-${at}`}>{inline(paragraph)}</p>))}
        </>
    );
}
