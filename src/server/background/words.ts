/*
 * The fixed words Eesha Code puts in front of its own text in a chat,
 * in one place: Background.ts writes them, and the AI's instructions
 * (BACKGROUND_NOTE in instructions.ts) say what they mean. Changing one
 * changes both.
 */

/** The first words of every message Eesha Code sends a chat itself - a wakeup, a job's end. What follows is not the person's. */
export const AUTOMATIC_HEADER = "Automatic message from Eesha Code, not from the person.";

/** The first words of the line under each message the person sends while background work is out in the chat. */
export const OUT_LINE_START = "Background work still out in this chat (Eesha Code adds this line, the person did not type it):";
