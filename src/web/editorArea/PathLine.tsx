import { EditorPath } from "../../view/ui";
import { pathParts } from "../fileMarks";

/** The path, cut into its folders: eesha-code › src › web › App.tsx. */
export function PathLine({ path, folders }: { path: string; folders: readonly string[] }) {

    return <EditorPath parts={pathParts(path, folders)} title={path} />;
}
