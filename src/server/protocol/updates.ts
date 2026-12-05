

/*
 * The version button: checking for a newer version and how the last upgrade went.
 */

/** What the footer's version button shows: the version running, and the newest on npm. */
export interface UpdateCheckView {

    current: string;

    /** "npm": installed with npm install -g. "source": run from the repository. */
    kind: "npm" | "source";

    /** The newest on npm. Absent when npm could not be asked - see `problem`. */
    latest?: string;

    problem?: string;
}

/**
 * Sent with the hello for a few minutes after an upgrade started from the
 * page, so the page can say how it went. `at` tells one upgrade from the next.
 */
export interface UpgradedView {

    from: string;

    /** The version asked for; absent for a build from source. */
    to?: string;

    kind: "npm" | "source";

    problem?: string;

    at: number;
}

/**
 * Whether `latest` is newer than `current`: 1.2.3 against 1.2.4, the
 * three numbers first. A release is newer than its own pre-release
 * (1.2.3 beats 1.2.3-beta.1); two pre-releases of one version compare
 * as text.
 */
export function isNewerVersion(latest: string, current: string): boolean {

    const [mainA, preA] = latest.split("-", 2);
    const [mainB, preB] = current.split("-", 2);

    const a = mainA.split(".").map(Number);
    const b = mainB.split(".").map(Number);

    for (let at = 0; at < 3; at++)
        if ((a[at] ?? 0) !== (b[at] ?? 0))
            return (a[at] ?? 0) > (b[at] ?? 0);

    if (preA === preB)
        return false;

    if (!preA)
        return true;

    if (!preB)
        return false;

    return preA > preB;
}
