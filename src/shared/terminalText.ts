/* Text a command printed, used by both the page and the server. */

/**
 * What a run printed, the way a terminal would show it: colour codes
 * taken out, and a line a progress bar rewrote with "\r" shown as it
 * ended.
 */
export function shownOutput(text: string): string {

    // eslint-disable-next-line no-control-regex
    const plain = text.replace(/\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "");

    return plain
        .replace(/\r\n/g, "\n")
        .split("\n")
        .map(line => line.slice(line.lastIndexOf("\r") + 1))
        .join("\n");
}
