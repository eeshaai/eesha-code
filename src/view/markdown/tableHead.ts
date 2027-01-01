/**
 * How far to move a table's header row down so it sits at the top of
 * the chat while the table is scrolled past it.
 *
 * All numbers are pixels on screen.
 *
 * @param viewTop Where the chat's visible area starts: its top edge,
 *   below the find bar when that is open.
 * @param tableTop Where the table's top edge is now.
 * @param tableHeight The table's full height.
 * @param headHeight The header row's height.
 * @returns 0 while the table's top is still on screen. Then the
 *   distance the top has gone above the view, but never so far that the
 *   header passes the table's last row: it leaves with the table.
 */
export function headShift(viewTop: number, tableTop: number, tableHeight: number, headHeight: number): number {

    const above = viewTop - tableTop;

    if (above <= 0)
        return 0;

    return Math.max(0, Math.min(above, tableHeight - headHeight));
}
