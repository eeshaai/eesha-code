import type { IconName } from "../../view/ui";
import type { PhaseLine } from "../sideViewFacts";

/** What each phase state draws: its icon, and the word at the end of the stage's line. The footer's spec popup draws the same. */
export const PHASE_LOOK: Record<PhaseLine["state"], { icon: IconName; word?: string; tip: string }> = {
    done: { icon: "check", tip: "done" },
    current: { icon: "next-step", word: "now", tip: "the phase to run next" },
    working: { icon: "running", word: "working", tip: "the agent is working on it" },
    waiting: { icon: "waiting", word: "needs you", tip: "the agent asked a question and waits for your answer" },
    later: { icon: "not-run", tip: "not started" }
};
