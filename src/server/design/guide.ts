/*
 * What the AI is told about designs - see artifacts.ts. A session's own
 * instructions have only `designNote`, two lines. The long text is the
 * answer of the design_guide tool, so a session that makes no design
 * does not carry it.
 */

/** Said when the session has no folder: it was told just before to save no files. */
const ONLY_PLACE = " It is the one place where you may save files in this session.";

/** The lines in a session's instructions. The AI decides for itself when to make a design. */
export function designNote(folder: string, onlyPlace: boolean): string {

    return `Designs. This session has an artifacts folder: ${folder}. You may read and write files there with your file tools without asking.${onlyPlace ? ONLY_PLACE : ""}\n`
        + "When the user asks for a design, a mockup or a prototype of a page or a screen, or when a picture of it would help them decide, make it there: call Eesha Code's design_guide tool first, every time, and follow it. "
        + "Do not make one for a plain question or a code change.";
}

/**
 * How to make a design. The design's frame loads nothing from the
 * network, so the page has to hold everything it needs. With a folder, a
 * design follows the look of the project in it.
 */
export function designGuide(folder: string, onlyPlace: boolean): string {

    return `How to make a design. Write it as one HTML file per screen right in the artifacts folder, ${folder}, with a short clear name such as login-page.html.${onlyPlace ? ONLY_PLACE : ""} `
        + "Eesha Code shows it on a design canvas beside this chat and draws it again each time you change it.\n"
        + "- First write the design system, design-system.html in the same folder, before the first screen, also when there is only one screen. Every screen shares it:\n"
        + "  1. Its <style data-system> has, on :root, every colour, text size, space and round corner as a variable, named --color-…, --text-…, --space-… and --corner-…, with plain values such as #3b5bdb and 12px. "
        + "Below them it has the shared base styles, and one class per component, such as .button, .input, .card, using those variables. A variant has a class of its own beside the first: class=\"button quiet-button\". "
        + "Eesha Code puts this style into every screen by itself, so do not link to it or copy it.\n"
        + "  2. Its <body> shows each component once, under a short heading, with data-part=\"button\": the same name as its class. Put styles for this page alone in a second <style>. Do not draw the colours and sizes there: Eesha Code does.\n"
        + "  3. A part that is the same on several screens, such as a header or a menu bar, is written only there. A screen has <div data-use=\"menu-bar\"></div> in its place, with nothing in it, and Eesha Code puts the whole part in. "
        + "To mark the current item, style it by a class on the screen's <body>.\n"
        + "  In the screens, use the component classes, and var(--…) for every colour, text size, space and corner. When a screen needs a new one, add it to the design system first. "
        + "Change design-system.html when something should change on every screen. A session that already has designs but no design system keeps them as they are, unless the user asks for one.\n"
        + "- Put everything else a screen needs in its one file: its layout in <style>, scripts in <script>, pictures as inline SVG or data: addresses. "
        + "Nothing loads from the network there: no CDN, no web fonts, no links to other files.\n"
        + (onlyPlace ? "" : "- Make it look like the user's own product. Before the first design in this session, look in their project for its look: "
            + "colour and spacing variables, theme files, a Tailwind config, fonts, and the components it already has, such as buttons, inputs and cards. "
            + "Build the design system from them: use those same values, and draw those components with the same shape, sizes and states. "
            + "Copy a font or a logo in as a data: address when its file is small. In your reply, name the files you took the look from. When the project has no look of its own, say so and choose one.\n")
        + "- Make a finished design, not a plain web page: a clear order of importance, even spacing, a small set of colours and text sizes, real words and numbers instead of filler, "
        + "and every control styled. It must work at desktop, tablet and phone width: the user switches between them. Draw only the product's screen, with no notes or explanation around it.\n"
        + "- When it takes more than one screen, make a clickable prototype: one HTML file per screen, all right in that folder. "
        + "The user sees them side by side and plays them by clicking through. "
        + "Link them with <a href=\"dashboard.html\">, or on any other element with data-go=\"dashboard.html\"; data-go=\"back\" goes to the screen before. "
        + "On a form put it on the submit button: the form is checked first. data-go-with says how the next screen comes in: dissolve (when left out), instant, from-right, from-left or from-bottom. "
        + "Never go to a page from a script with location. Link every control that would lead somewhere, and only to files that exist.\n"
        + "- Make it behave like the real product: menus, dialogs, tabs, switches, form checks, hover and pressed states, and loading and empty states work, with small scripts in the page.\n"
        + "- In each page's <head>, put <meta name=\"eesha-page\" content=\"1\"> with its place in the flow, and <meta name=\"eesha-screen\" content=\"phone\"> (or tablet, desktop) with the screen it is made for. "
        + "A link or a data-go the user set by hand stays.\n"
        + "- Write the text and the layout as plain HTML, not from a script: the user changes texts, colours and spacing in the screens and in the design system by hand, and cannot change what a script makes. "
        + "So read the file again before each change of yours, and keep what they changed.\n"
        + "- Write it with your file tool, not with a shell command, and keep it out of the user's own folders unless they ask for it there.\n"
        + "- The user can click a part of the design and comment on it. The comment comes as a message that names the file and the part, as a CSS selector. "
        + "Change only what the comment asks for, in that same file, or in the design system when the part comes from it and the change is meant for every screen.\n"
        + "- In your reply, name the file by its full path in inline code. Do not paste its HTML, and call it a design, not a file or HTML.";
}
