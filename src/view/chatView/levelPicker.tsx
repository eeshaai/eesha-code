import { PermissionLevelPicker } from "../ui";
import { ACP_LEVEL_NOTE, ACP_LEVELS, LEVEL_NAMES, LEVEL_SHORT, levelHint, SDK_LEVELS, type PermissionLevel } from "../../core/models/permissionCard";
import type { ComposeLevels } from "./props";

export { type SavedAnswersList, SavedAnswers } from "./levelPicker/SavedAnswers";

/*
 * The permission level picker and the saved answers list.
 */

/**
 * The Permissions dropdown on the compose row.
 * The UI library's PermissionLevelPicker: a header naming the runtime,
 * one row per level with what it does, and "Saved answers (N)" at the
 * foot. The button shows the level's name.
 */
export function LevelPicker({ levels, capitalNames, plain }: { levels: ComposeLevels; capitalNames?: boolean; plain?: boolean }) {

    const offered = levels.acp ? ACP_LEVELS : SDK_LEVELS;

    return (
        <PermissionLevelPicker
            levels={offered.map(level => ({
                id: level,
                name: LEVEL_NAMES[level],
                short: LEVEL_SHORT[level],
                hint: levelHint(level, levels.acp),
                note: levels.acp && (level === "agent" || level === "semi") ? ACP_LEVEL_NOTE : undefined
            }))}
            value={levels.level}
            title={`Permissions for ${levels.runtimeName}`}
            onChange={level => levels.onPick(level as PermissionLevel)}
            savedCount={levels.savedAnswers}
            onOpenSaved={levels.onSavedAnswers}
            capitalizeNames={capitalNames}
            plain={plain} />
    );
}
