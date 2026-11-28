import { spawn } from "child_process";

import { logger } from "../../core/logging/logger";

/*
 * A notice from the computer itself, for when no Eesha Code tab is open
 * to show one: a wakeup's turn ended, or the agent asks something, and
 * the browser is closed. Only with the `backgroundTasks` feature flag on.
 *
 * Windows: a toast, shown by Windows PowerShell (WinRT types load only in
 * Windows PowerShell 5.1, not in PowerShell 7) under PowerShell's own app
 * id - Windows shows a toast only for an app it knows. macOS: osascript.
 * Linux: notify-send. A machine without them shows nothing; that is
 * logged, never said in a chat.
 */

/** PowerShell's own app id: Windows shows the toast under "Windows PowerShell". */
const POWERSHELL_APP = "{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe";

/** Text as a base64 string a script decodes - so no quote in it can break the script. */
function base64(text: string): string {

    return Buffer.from(text, "utf8").toString("base64");
}

/** The Windows PowerShell script that shows one toast. Exported for its test. */
export function toastScript(title: string, text: string): string {

    const decode = (value: string) => `[Security.SecurityElement]::Escape([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${base64(value)}')))`;

    return [
        "$ErrorActionPreference = 'Stop'",
        "[void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]",
        "[void][Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]",
        `$title = ${decode(title)}`,
        `$text = ${decode(text)}`,
        "$xml = New-Object Windows.Data.Xml.Dom.XmlDocument",
        "$xml.LoadXml(\"<toast><visual><binding template=`\"ToastGeneric`\"><text>$title</text><text>$text</text></binding></visual></toast>\")",
        `[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('${POWERSHELL_APP}').Show([Windows.UI.Notifications.ToastNotification]::new($xml))`
    ].join("\n");
}

/** The program that shows the notice on `platform`, and its arguments. Exported for its test. */
export function noticeCommand(platform: NodeJS.Platform, title: string, text: string): [string, string[]] {

    return platform === "win32"
        ? ["powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(toastScript(title, text), "utf16le").toString("base64")]]
        : platform === "darwin"
            ? ["osascript", ["-e", "on run argv", "-e", "display notification (item 2 of argv) with title (item 1 of argv)", "-e", "end run", title, text]]
            // "--": a text that starts with "-" is not read as an option.
            : ["notify-send", ["--", title, text]];
}

/** Shows `title` and `text` as a notice of the computer. Never throws. */
export function desktopNotice(title: string, text: string): void {

    const short = text.length > 240 ? `${text.slice(0, 237)}...` : text;

    const [program, args] = noticeCommand(process.platform, title, short);

    try {

        const child = spawn(program, args, { stdio: "ignore", windowsHide: true });

        child.on("error", error => logger.warning(`Eesha Code: could not show a notice of the computer. ${error.message}`));
        child.on("close", code => {

            if (code)
                logger.warning(`Eesha Code: ${program} could not show a notice of the computer (exit code ${code}).`);
        });

    } catch (error) {

        logger.warning(`Eesha Code: could not show a notice of the computer. ${(error as Error).message}`);
    }
}
