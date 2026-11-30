/**
 * Roadmap F3 / C4: screen-space layout of the /flight scene labels (event labels, the craft label,
 * Sun / planet marker labels), so that labels do not draw over each other.
 *
 * Two steps, both on screen pixels of the current frame:
 *
 * 1. Clustering (`clusterAnchors`). Event anchors closer than `radiusPx` are joined by single
 *    linkage (union–find over all pairs; there are tens of events, not thousands). A cluster gets one
 *    label naming its most important member — the event nearest the current time — plus the count of
 *    the others. Craft and marker anchors are never merged.
 *
 * 2. Placement (`placeLabels`). Greedy in priority order (lower number first). For each label a fixed
 *    list of candidate rectangles around its anchor is tried in order: the six adjacent positions
 *    (right, above-right, below-right, left, above-left, below-left; the craft label starts at
 *    above-right), then rows stacked further up and down in a column to the right and to the left.
 *    The first candidate that stays inside the viewport and does not intersect an already placed
 *    label or another anchor's dot is taken. If none does, the candidates are tried again ignoring
 *    the anchor dots; if still none, the label is hidden (its anchor dot stays). Stacked candidates
 *    are flagged `leader`, and the renderer draws a line from the anchor to the label.
 *
 * Greedy placement is not an optimal packing; it guarantees no label–label overlap among the labels
 * it shows, not that every label is shown.
 */

export type LabelKind = "event" | "craft" | "marker";

export type LabelAnchor = {
  id: string;
  kind: LabelKind;
  /** screen px, origin top-left */
  x: number;
  y: number;
  text: string;
  /** lower is more important */
  priority: number;
};

export type LabelCluster = { key: string; kind: LabelKind; x: number; y: number; primary: LabelAnchor; members: LabelAnchor[]; priority: number };

export function clusterAnchors(anchors: readonly LabelAnchor[], radiusPx: number): LabelCluster[] {
  const n = anchors.length;
  const parent = anchors.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!;
      i = parent[i]!;
    }
    return i;
  };
  const r2 = radiusPx * radiusPx;
  for (let i = 0; i < n; i++) {
    const a = anchors[i]!;
    if (a.kind !== "event") continue;
    for (let j = i + 1; j < n; j++) {
      const b = anchors[j]!;
      if (b.kind !== "event") continue;
      const dx = a.x - b.x, dy = a.y - b.y;
      if (dx * dx + dy * dy <= r2) parent[find(j)] = find(i);
    }
  }
  const groups = new Map<number, LabelAnchor[]>();
  anchors.forEach((a, i) => {
    const root = find(i);
    const g = groups.get(root);
    if (g) g.push(a);
    else groups.set(root, [a]);
  });
  return [...groups.values()].map((members) => {
    members.sort((a, b) => a.priority - b.priority);
    const primary = members[0]!;
    return {
      key: members.map((m) => m.id).join("|"),
      kind: primary.kind,
      x: primary.x,
      y: primary.y,
      primary,
      members,
      priority: primary.priority,
    };
  });
}

export type LabelBox = { key: string; ax: number; ay: number; w: number; h: number; priority: number; prefer: "right" | "above" };
export type PlacedLabel = { key: string; x: number; y: number; w: number; h: number; leader: boolean; hidden: boolean };
export type Rect = { x: number; y: number; w: number; h: number };

const GAP = 6;
const STACK_ROWS = 8;
const STACK_INDENT = 14;

function candidates(b: LabelBox): { x: number; y: number; leader: boolean }[] {
  const { ax, ay, w, h } = b;
  const right = ax + GAP, left = ax - GAP - w;
  const mid = ay - h / 2, above = ay - h - GAP + 2, below = ay + GAP - 2;
  const adjacent = b.prefer === "above"
    ? [[right, above], [right, mid], [right, below], [left, above], [left, mid], [left, below]]
    : [[right, mid], [right, above], [right, below], [left, mid], [left, above], [left, below]];
  const out = adjacent.map(([x, y]) => ({ x: x!, y: y!, leader: false }));
  for (const x of [right + STACK_INDENT, left - STACK_INDENT]) {
    for (let k = 1; k <= STACK_ROWS; k++) {
      out.push({ x, y: mid - k * (h + 2), leader: true });
      out.push({ x, y: mid + k * (h + 2), leader: true });
    }
  }
  return out;
}

export function rectsOverlap(a: Rect, b: Rect, tol = 0.5): boolean {
  return Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > tol && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > tol;
}

/**
 * @param dots anchor dots to keep clear (each with the key of the label it belongs to, which may cover its own dot)
 */
export function placeLabels(
  boxes: readonly LabelBox[],
  dots: readonly (Rect & { key: string })[],
  viewport: { w: number; h: number },
): PlacedLabel[] {
  const order = boxes.map((_, i) => i).sort((i, j) => boxes[i]!.priority - boxes[j]!.priority);
  const placed: Rect[] = [];
  const out: PlacedLabel[] = new Array(boxes.length);
  for (const i of order) {
    const b = boxes[i]!;
    const cands = candidates(b);
    let hit: { x: number; y: number; leader: boolean } | null = null;
    for (const avoidDots of [true, false]) {
      for (const c of cands) {
        const r = { x: c.x, y: c.y, w: b.w, h: b.h };
        if (r.x < 0 || r.y < 0 || r.x + r.w > viewport.w || r.y + r.h > viewport.h) continue;
        if (placed.some((p) => rectsOverlap(p, r))) continue;
        if (avoidDots && dots.some((d) => d.key !== b.key && rectsOverlap(d, r))) continue;
        hit = c;
        break;
      }
      if (hit) break;
    }
    if (hit) {
      placed.push({ x: hit.x, y: hit.y, w: b.w, h: b.h });
      out[i] = { key: b.key, x: hit.x, y: hit.y, w: b.w, h: b.h, leader: hit.leader, hidden: false };
    } else {
      out[i] = { key: b.key, x: 0, y: 0, w: b.w, h: b.h, leader: false, hidden: true };
    }
  }
  return out;
}

/** label text of a cluster: the primary member's text, plus the count when events were merged */
export function clusterText(c: LabelCluster): string {
  return c.members.length > 1 ? `${c.primary.text} 等 ${c.members.length} 个事件` : c.primary.text;
}
