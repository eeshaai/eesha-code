import { SessionDot } from "../../view/ui";
import { type ChatRow } from "../../server/protocol";

/**
 * The dot in front of a chat's name. Waiting for an answer comes first:
 * the agent is stopped until someone answers. Then working, then a turn
 * that ended while no tab showed the chat. Nothing for a quiet chat.
 */
export function StateDot({ chat }: { chat: Pick<ChatRow, "working" | "waiting" | "unseen"> }) {

    return <SessionDot state={chat} />;
}
