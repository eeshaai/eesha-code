import * as fs from "fs/promises";
import * as path from "path";
import { pathToFileURL } from "url";

import { AgentAttachment, AgentMessage } from "../../AgentSession";
import { type AcpContentBlock } from "./acpSdk";

/*
 * Building the prompt sent to the agent: its text and its images.
 */

/** Whether the agent said `promptCapabilities.image: true` on `initialize` - ACP's promise that it takes an `image` block. */
export function takesImages(agentCapabilities: unknown): boolean {

    return (agentCapabilities as { promptCapabilities?: { image?: unknown } } | undefined)?.promptCapabilities?.image === true;
}

/** The image types sent as the picture itself, by file extension. */
export const IMAGE_TYPES: Record<string, string> = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp"
};

/**
 * A message this file sends, in the shape `ActiveSession.prompt` accepts - see `Acp.client`'s own doc.
 *
 * An attached image goes as an `image` block with its bytes when the
 * agent takes images: a link alone gives the agent a file name it
 * never opens, so a pasted screenshot would never reach the model. Every
 * other file, and an image the agent cannot take or that cannot be read,
 * goes as a `resource_link` to the file.
 *
 * Returned straight away, not as a promise, when there is no image to
 * read - so a turn's `session/prompt` goes out in the same step `send`
 * was called in.
 *
 * Exported for tests.
 *
 * @param readFile How a file's bytes are read - a stand-in in tests.
 */
export function sdkMessage(
    message: AgentMessage,
    images: boolean,
    readFile: (file: string) => Promise<Buffer> = fs.readFile
): string | AcpContentBlock[] | Promise<AcpContentBlock[]> {

    const attachments = message.attachments ?? [];

    if (!attachments.length)
        return message.prompt;

    const text: AcpContentBlock = { type: "text", text: message.prompt };

    const link = (attachment: AgentAttachment): AcpContentBlock => ({
        type: "resource_link",
        uri: pathToFileURL(attachment.path).href,
        name: attachment.name ?? attachment.path
    });

    const imageType = (attachment: AgentAttachment) =>
        images ? IMAGE_TYPES[path.extname(attachment.path).toLowerCase()] : undefined;

    if (!attachments.some(imageType))
        return [text, ...attachments.map(link)];

    return Promise.all(attachments.map(async (attachment): Promise<AcpContentBlock> => {

        const mimeType = imageType(attachment);

        if (mimeType)
            try {

                return { type: "image", mimeType, data: (await readFile(attachment.path)).toString("base64") };

            } catch {

                // Not readable - the link still names it.
            }

        return link(attachment);
    })).then(blocks => [text, ...blocks]);
}
