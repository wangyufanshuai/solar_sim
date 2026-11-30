import { describe, expect, it } from "vitest";
import { clusterAnchors, clusterText, placeLabels, rectsOverlap, type LabelAnchor, type LabelBox } from "./labelLayout";

const ev = (id: string, x: number, y: number, priority: number): LabelAnchor => ({ id, kind: "event", x, y, text: `event ${id}`, priority });

describe("clusterAnchors", () => {
  it("joins event anchors within the radius by single linkage and names the most important member", () => {
    const c = clusterAnchors([ev("a", 100, 100, 3), ev("b", 110, 100, 1), ev("c", 125, 100, 2), ev("d", 300, 100, 0)], 18);
    expect(c).toHaveLength(2);
    const big = c.find((k) => k.members.length === 3)!;
    expect(big.primary.id).toBe("b");
    expect([big.x, big.y]).toEqual([110, 100]);
    expect(clusterText(big)).toBe("event b 等 3 个事件");
    expect(clusterText(c.find((k) => k.members.length === 1)!)).toBe("event d");
  });

  it("never merges the craft or marker anchors", () => {
    const craft: LabelAnchor = { id: "craft", kind: "craft", x: 100, y: 100, text: "craft", priority: 0 };
    const marker: LabelAnchor = { id: "m", kind: "marker", x: 101, y: 100, text: "土星", priority: 10 };
    expect(clusterAnchors([craft, marker, ev("a", 102, 100, 1)], 18)).toHaveLength(3);
  });
});

describe("placeLabels", () => {
  const viewport = { w: 1440, h: 900 };

  it("keeps the default position when nothing is in the way", () => {
    const [p] = placeLabels([{ key: "a", ax: 500, ay: 400, w: 100, h: 15, priority: 1, prefer: "right" }], [], viewport);
    expect(p).toMatchObject({ x: 506, y: 392.5, leader: false, hidden: false });
  });

  it("places a crowded set with no two labels overlapping", () => {
    const boxes: LabelBox[] = Array.from({ length: 12 }, (_, i) => ({ key: String(i), ax: 700 + (i % 3), ay: 450 + (i % 4), w: 160, h: 15, priority: i, prefer: i === 0 ? "above" : "right" }));
    const placed = placeLabels(boxes, [], viewport);
    const shown = placed.filter((p) => !p.hidden);
    expect(shown).toHaveLength(12);
    for (let i = 0; i < shown.length; i++) for (let j = i + 1; j < shown.length; j++) expect(rectsOverlap(shown[i]!, shown[j]!)).toBe(false);
    expect(shown.some((p) => p.leader)).toBe(true);
  });

  it("gives the more important label the default position", () => {
    const placed = placeLabels(
      [
        { key: "low", ax: 500, ay: 400, w: 100, h: 15, priority: 5, prefer: "right" },
        { key: "high", ax: 500, ay: 400, w: 100, h: 15, priority: 1, prefer: "right" },
      ],
      [],
      viewport,
    );
    expect(placed[1]).toMatchObject({ x: 506, y: 392.5 });
    expect(placed[0]!.x === 506 && placed[0]!.y === 392.5).toBe(false);
  });

  it("keeps labels off other anchors' dots when it can, and hides a label that cannot fit", () => {
    const [p] = placeLabels([{ key: "a", ax: 500, ay: 400, w: 100, h: 15, priority: 1, prefer: "right" }], [{ key: "b", x: 540, y: 396, w: 9, h: 9 }], viewport);
    expect(rectsOverlap(p!, { x: 540, y: 396, w: 9, h: 9 })).toBe(false);
    const [q] = placeLabels([{ key: "a", ax: 5, ay: 5, w: 2000, h: 15, priority: 1, prefer: "right" }], [], viewport);
    expect(q!.hidden).toBe(true);
  });
});
