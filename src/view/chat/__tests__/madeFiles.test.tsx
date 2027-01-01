import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import ChatFooter, { type ChatFooterProps } from "../ChatFooter";

/* The footer's "Made in this session" item: files and connector items in one list. */

const nothing = () => undefined;

function footer(props: Partial<ChatFooterProps>): string {

    return renderToStaticMarkup(
        <ChatFooter
            entries={[]} background={[]} session={[]} sessionModels={[]} accounts={[]} showCost={false}
            onSignInMcp={nothing} onOpen={nothing} jobsShown={false} onJobs={nothing} {...props} />
    );
}

describe("Made in this session", () => {

    const file = { path: "/s/chat-1-artifacts/notes.md", name: "notes.md", at: 2000 };

    it("shows when the session only made files", () => {

        expect(footer({ files: [file] })).toContain("1 thing this session made");
        expect(footer({})).toBe("");
    });

    it("counts files and pull requests together", () => {

        expect(footer({ files: [file], made: [{ kind: "pull", title: "Fix login", link: "https://x/1", at: 1000 }] }))
            .toContain("2 things this session made");
    });
});
