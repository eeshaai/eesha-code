import qrcode from "qrcode-generator";

/*
 * A QR code drawn in the terminal, for `eesha relay pair`.
 *
 * Two rows of the code per line of text: each character is a "▀" whose
 * top half takes the colour of one row and bottom half the next. The
 * colours are set with ANSI codes (black and bright white), not left to
 * the terminal's own colours, because a phone camera reads a light-on-dark
 * code badly and terminals differ. Windows Terminal, PowerShell, macOS
 * Terminal and Linux terminals all draw these.
 */

/** The parts of the library's code object this file reads. Its own type file leaves them out. */
interface Modules {

    getModuleCount(): number;

    isDark(row: number, column: number): boolean;
}

/** The light margin around the code, in modules. Scanners need at least a little. */
const QUIET = 2;

const BLACK_TOP = "\u001b[30m";
const WHITE_TOP = "\u001b[97m";
const BLACK_BOTTOM = "\u001b[40m";
const WHITE_BOTTOM = "\u001b[107m";
const RESET = "\u001b[0m";

/** Whether module (row, column) is dark, with the quiet margin around it counted as light. */
export function qrModules(text: string): boolean[][] {

    const code = qrcode(0, "M");

    code.addData(text, "Byte");
    code.make();

    const modules = code as unknown as Modules;
    const count = modules.getModuleCount();
    const size = count + QUIET * 2;
    const rows: boolean[][] = [];

    for (let row = 0; row < size; row++) {

        const line: boolean[] = [];

        for (let column = 0; column < size; column++) {

            const r = row - QUIET;
            const c = column - QUIET;

            line.push(r >= 0 && c >= 0 && r < count && c < count && modules.isDark(r, c));
        }

        rows.push(line);
    }

    return rows;
}

/** The QR code as lines of terminal text. */
export function qrText(text: string): string {

    const rows = qrModules(text);
    const lines: string[] = [];

    for (let row = 0; row < rows.length; row += 2) {

        let line = "";

        for (let column = 0; column < rows[row].length; column++) {

            const top = rows[row][column];
            const bottom = rows[row + 1]?.[column] ?? false;

            line += `${top ? BLACK_TOP : WHITE_TOP}${bottom ? BLACK_BOTTOM : WHITE_BOTTOM}\u2580`;
        }

        lines.push(line + RESET);
    }

    return lines.join("\n");
}
