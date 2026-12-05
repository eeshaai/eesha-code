import React from "react";
import type { WaveInfo } from "./shared";
import { WaveRef } from "./WaveRef";

/**
 * "wave 1", "waves 2 and 3" - with every number its own `WaveRef`.
 * `prefix` is the words before it: "after", "waits for".
 */
export function WaveRefs({ prefix, ids, info, go }: { prefix: string; ids: readonly number[]; info(id: number): WaveInfo | undefined; go(wave: number): void }) {

    return (
        <>
            {prefix} {ids.length === 1 ? "wave" : "waves"}{" "}
            {ids.map((id, index) => (
                <React.Fragment key={id}>
                    {index > 0 && (index === ids.length - 1 ? " and " : ", ")}
                    <WaveRef info={info(id)} go={go} />
                </React.Fragment>
            ))}
        </>
    );
}
