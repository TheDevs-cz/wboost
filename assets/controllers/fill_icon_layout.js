/**
 * Where the icon clusters of ONE fill surface go so that none covers another
 * — the PURE part (no DOM; variant-fill-overlay measures and applies).
 *
 * Every box hangs its cluster (pencil / picture / palette / ✥ / eye) from its
 * own corner, so two elements sharing a corner (a photo and the gradient over
 * it) put their icons on the very same spot and the later one hides the
 * other. Rules:
 *  - a cluster that collides with nothing never moves;
 *  - of the colliding ones the SMALLER element keeps its corner, the larger
 *    one yields (a background has room; a small one's icon must stay on it).
 *    Equal sizes: document order. `area` must therefore not depend on what
 *    the user types, or icons would swap places mid-sentence;
 *  - a cluster that yields goes to the nearest free spot inside the artwork,
 *    sliding along the edge rather than down, and staying over its own
 *    element whenever it can;
 *  - with no free spot at all it takes the least covered one.
 */

/** Space (px) kept around a cluster that had to move. */
export const ICON_GAP = 4;

const DOWN_WEIGHT = 1.2;
const OUTSIDE_WEIGHT = 4;
/** Sub-pixel noise of measured rects: touching is not covering. */
const EPSILON = 0.5;

function overlapArea(a, b, gap) {
    const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) + gap;
    const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) + gap;
    return width > EPSILON && height > EPSILON ? width * height : 0;
}

/**
 * All rects `{x, y, width, height}` share one coordinate space (px).
 *
 * @param items     [{ rect: the cluster at its own corner, box: the on-canvas
 *                  part of its element, area: the element's size }]
 * @param bounds    {width, height} of the artwork — moved clusters stay inside
 * @param obstacles rects nothing may cover that never move ("+ Řádek" chips)
 * @returns [{dx, dy}] per item, in the input order
 */
export function placeIcons(items, bounds, obstacles = []) {
    const shifts = items.map(() => ({ dx: 0, dy: 0 }));
    const placed = obstacles.slice();
    const order = items.map((item, index) => index).sort((a, b) => items[a].area - items[b].area || a - b);

    // First settle everything that can stay, so a moved cluster never pushes
    // away one that was fine where it was.
    const yielding = order.filter((index) => {
        const { rect } = items[index];
        if (placed.some((other) => overlapArea(rect, other, 0) > 0)) return true;
        placed.push(rect);
        return false;
    });

    yielding.forEach((index) => {
        const { rect, box } = items[index];
        const spot = nearestFree(rect, box, bounds, placed);
        shifts[index] = { dx: spot.x - rect.x, dy: spot.y - rect.y };
        placed.push(spot);
    });

    return shifts;
}

function nearestFree(rect, box, bounds, placed) {
    const { width, height } = rect;
    const maxX = Math.max(0, bounds.width - width);
    const maxY = Math.max(0, bounds.height - height);
    const clampX = (x) => Math.min(Math.max(x, 0), maxX);
    const clampY = (y) => Math.min(Math.max(y, 0), maxY);

    // The nearest free spot always touches something: the own row / column,
    // or the edge of a placed cluster.
    const xs = new Set([clampX(rect.x)]);
    const ys = new Set([clampY(rect.y)]);
    placed.forEach((other) => {
        xs.add(clampX(other.x - ICON_GAP - width)).add(clampX(other.x + other.width + ICON_GAP));
        ys.add(clampY(other.y - ICON_GAP - height)).add(clampY(other.y + other.height + ICON_GAP));
    });

    const spots = [];
    xs.forEach((x) => ys.forEach((y) => {
        const cx = x + width / 2;
        const cy = y + height / 2;
        const outside = Math.max(box.x - cx, 0, cx - box.x - box.width) + Math.max(box.y - cy, 0, cy - box.y - box.height);
        const cost = Math.abs(x - rect.x) + DOWN_WEIGHT * Math.abs(y - rect.y) + OUTSIDE_WEIGHT * outside;
        spots.push({ x, y, width, height, cost });
    }));
    spots.sort((a, b) => a.cost - b.cost);

    const covered = (spot, gap) => placed.reduce((sum, other) => sum + overlapArea(spot, other, gap), 0);
    return spots.find((spot) => covered(spot, ICON_GAP) === 0)
        || spots.reduce((best, spot) => (covered(spot, 0) < covered(best, 0) ? spot : best));
}
