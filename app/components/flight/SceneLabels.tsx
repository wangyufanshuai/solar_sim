"use client";

/**
 * Roadmap F3 / C4: the /flight scene-label layer — event diamonds and labels, the craft label and the
 * Sun / planet marker labels — laid out per frame so labels do not overlap (labelLayout.ts).
 *
 * One DOM layer over the canvas, updated imperatively in a frame callback that runs after the
 * scene's positions and the orbit controls (priority 0.5; the post pipeline renders at 1). Anchors
 * are projected in float64 from the same render-origin-relative positions the meshes use. Events
 * whose anchors fall within CLUSTER_PX of each other share one label naming the event nearest the
 * current time; hovering that label lists every member, and clicking an entry jumps to it.
 * Every label element carries `data-flight-label` (read by scripts/flight/measure-label-overlap.mts).
 */
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, type MutableRefObject } from "react";
import * as THREE from "three";
import { clusterAnchors, clusterText, placeLabels, type LabelAnchor, type LabelBox, type LabelCluster, type LabelKind } from "./labelLayout";

/** event anchors closer than this on screen share one label */
export const CLUSTER_PX = 18;
const DOT_PX = 9;

const LABEL_CLASS: Record<LabelKind, string> = {
  event: "rounded bg-black/45 px-1 text-amber-100/90",
  craft: "rounded bg-black/55 px-1.5 text-fuchsia-200",
  marker: "px-0.5 text-sky-100/80",
};

export type SceneLabelSource = {
  /** event ids, texts, times (TDB s) and positions in the geocentric group, scene units */
  events: { id: string; text: string; tdb: number; pos: readonly [number, number, number] }[];
  /** marker names and geocentric positions (scene units), written each frame by the marker layer */
  markers: { names: readonly string[]; pos: Float64Array };
};

type Slot = { el: HTMLDivElement; text: string; kind: LabelKind | null; w: number; h: number; listKey: string; list: HTMLDivElement };

export default function SceneLabels({
  source,
  clockRef,
  geoRef,
  craftRef,
  showEvents,
  showMarkers,
  craftLabel,
  onSelectEvent,
}: {
  source: SceneLabelSource;
  clockRef: MutableRefObject<{ tdb: number; t0: number; t1: number }>;
  geoRef: MutableRefObject<THREE.Group | null>;
  craftRef: MutableRefObject<THREE.Group | null>;
  showEvents: boolean;
  showMarkers: boolean;
  /** null hides the craft label */
  craftLabel: string | null;
  onSelectEvent?: (tdb: number) => void;
}) {
  const gl = useThree((s) => s.gl);
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const v = useMemo(() => new THREE.Vector3(), []);

  const layer = useMemo(() => {
    if (typeof document === "undefined") return null;
    const root = document.createElement("div");
    root.style.cssText = "position:absolute;inset:0;pointer-events:none;overflow:hidden;z-index:5";
    root.className = "font-mono text-[10px] leading-[15px]";
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("style", "position:absolute;inset:0;width:100%;height:100%;overflow:visible");
    root.appendChild(svg);
    return { root, svg, slots: [] as Slot[], dots: [] as HTMLSpanElement[], lines: [] as SVGLineElement[] };
  }, []);

  useEffect(() => {
    const parent = gl.domElement.parentElement;
    if (!layer || !parent) return;
    parent.appendChild(layer.root);
    return () => { layer.root.remove(); };
  }, [gl, layer]);

  // label widths change when a web font finishes loading: re-measure every slot
  useEffect(() => {
    if (!layer || typeof document === "undefined" || !document.fonts) return;
    const remeasure = () => { for (const s of layer.slots) s.text = ""; };
    document.fonts.addEventListener("loadingdone", remeasure);
    return () => document.fonts.removeEventListener("loadingdone", remeasure);
  }, [layer]);

  const selectRef = useRef(onSelectEvent);
  useEffect(() => { selectRef.current = onSelectEvent; }, [onSelectEvent]);

  useFrame(() => {
    if (!layer) return;
    const W = size.width, H = size.height;
    camera.updateMatrixWorld();
    const project = (x: number, y: number, z: number): [number, number] | null => {
      v.set(x, y, z).project(camera);
      // NDC z > 1: behind the camera (or past the far plane); its x, y would be mirrored, so no label
      if (v.z > 1 || v.z < -1 || Math.abs(v.x) > 1.05 || Math.abs(v.y) > 1.05) return null;
      return [(v.x + 1) * 0.5 * W, (1 - v.y) * 0.5 * H];
    };
    const geo = geoRef.current?.position;
    const now = clockRef.current.tdb;
    const span = Math.max(1, clockRef.current.t1 - clockRef.current.t0);
    const anchors: LabelAnchor[] = [];
    const eventTdb = new Map<string, number>();
    if (showEvents && geo) {
      for (const e of source.events) {
        const p = project(geo.x + e.pos[0], geo.y + e.pos[1], geo.z + e.pos[2]);
        if (!p) continue;
        eventTdb.set(e.id, e.tdb);
        // events nearer the current time first
        anchors.push({ id: e.id, kind: "event", x: p[0], y: p[1], text: e.text, priority: 1 + Math.abs(e.tdb - now) / span });
      }
    }
    const craft = craftRef.current?.position;
    if (craftLabel && craft) {
      const p = project(craft.x, craft.y, craft.z);
      if (p) anchors.push({ id: "craft", kind: "craft", x: p[0], y: p[1], text: craftLabel, priority: 0 });
    }
    if (showMarkers && geo) {
      source.markers.names.forEach((name, i) => {
        const m = source.markers.pos;
        const p = project(geo.x + m[3 * i]!, geo.y + m[3 * i + 1]!, geo.z + m[3 * i + 2]!);
        if (p) anchors.push({ id: `marker:${name}`, kind: "marker", x: p[0], y: p[1], text: name, priority: 10 + i });
      });
    }

    const clusters = clusterAnchors(anchors, CLUSTER_PX);
    // grow the element pools
    while (layer.slots.length < clusters.length) {
      const el = document.createElement("div");
      el.style.cssText = "position:absolute;left:0;top:0;white-space:nowrap";
      const list = document.createElement("div");
      list.className = "absolute left-0 top-full hidden min-w-full flex-col rounded border border-white/15 bg-black/85 py-0.5 group-hover:flex";
      layer.slots.push({ el, text: "", kind: null, w: 0, h: 0, listKey: "", list });
      layer.root.appendChild(el);
    }
    const eventAnchors = anchors.filter((a) => a.kind === "event");
    while (layer.dots.length < eventAnchors.length) {
      const d = document.createElement("span");
      d.textContent = "◆";
      d.className = "text-amber-300";
      d.style.cssText = `position:absolute;left:0;top:0;width:${DOT_PX}px;height:15px;text-align:center;line-height:15px`;
      layer.dots.push(d);
      layer.root.appendChild(d);
    }

    // texts and sizes (reads happen only when a slot's text changes)
    const boxes: LabelBox[] = clusters.map((c, i) => {
      const s = layer.slots[i]!;
      const text = c.kind === "event" ? clusterText(c) : c.primary.text;
      if (s.text !== text || s.kind !== c.kind) {
        s.el.firstChild?.remove();
        s.el.prepend(document.createTextNode(text));
        s.el.className = `${LABEL_CLASS[c.kind]} group hover:z-10`;
        s.el.dataset.flightLabel = text;
        s.text = text;
        s.kind = c.kind;
        s.el.style.display = "block";
        s.el.style.transform = "translate(-9999px,-9999px)";
        s.w = s.el.offsetWidth;
        s.h = s.el.offsetHeight;
        // not laid out yet (layer not attached on the first frames): measure again next frame
        if (s.w === 0 || s.h === 0) s.text = "";
      }
      updateList(s, c, eventTdb, selectRef);
      return { key: c.key, ax: c.x, ay: c.y, w: s.w, h: s.h, priority: c.priority, prefer: c.kind === "craft" ? "above" : "right" };
    });
    const dotRects = anchors.map((a) => {
      const owner = clusters.find((c) => c.members.includes(a))!;
      return { key: owner.key, x: a.x - DOT_PX / 2, y: a.y - DOT_PX / 2, w: DOT_PX, h: DOT_PX };
    });
    const placed = placeLabels(boxes, dotRects, { w: W, h: H });

    // write
    let lineCount = 0;
    placed.forEach((p, i) => {
      const s = layer.slots[i]!;
      const c = clusters[i]!;
      if (p.hidden) {
        s.el.style.display = "none";
        return;
      }
      s.el.style.display = "block";
      s.el.style.transform = `translate(${Math.round(p.x)}px,${Math.round(p.y)}px)`;
      if (p.leader) {
        let line = layer.lines[lineCount];
        if (!line) {
          line = document.createElementNS("http://www.w3.org/2000/svg", "line");
          line.setAttribute("stroke", c.kind === "craft" ? "rgba(245,208,254,0.55)" : "rgba(252,211,77,0.55)");
          line.setAttribute("stroke-width", "1");
          layer.lines.push(line);
          layer.svg.appendChild(line);
        }
        const ex = p.x > c.x ? p.x : p.x + p.w;
        line.setAttribute("x1", String(c.x));
        line.setAttribute("y1", String(c.y));
        line.setAttribute("x2", String(ex));
        line.setAttribute("y2", String(p.y + p.h / 2));
        line.style.display = "";
        lineCount++;
      }
    });
    for (let i = clusters.length; i < layer.slots.length; i++) layer.slots[i]!.el.style.display = "none";
    for (let i = lineCount; i < layer.lines.length; i++) layer.lines[i]!.style.display = "none";
    eventAnchors.forEach((a, i) => {
      const d = layer.dots[i]!;
      d.style.display = "block";
      d.style.transform = `translate(${Math.round(a.x - DOT_PX / 2)}px,${Math.round(a.y - 7.5)}px)`;
    });
    for (let i = eventAnchors.length; i < layer.dots.length; i++) layer.dots[i]!.style.display = "none";
  }, 0.5);

  return null;
}

/** the hover list of a merged label: one button per member event, which jumps the clock to it */
function updateList(s: Slot, c: LabelCluster, eventTdb: Map<string, number>, selectRef: { current?: (tdb: number) => void }) {
  const listKey = c.members.length > 1 ? c.key : "";
  if (s.listKey === listKey) return;
  s.listKey = listKey;
  s.list.replaceChildren();
  if (!listKey) {
    s.list.remove();
    s.el.style.pointerEvents = "none";
    return;
  }
  for (const m of c.members) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = m.text;
    b.className = "px-1.5 text-left text-amber-100/90 hover:bg-white/10";
    const tdb = eventTdb.get(m.id);
    b.onclick = () => { if (tdb !== undefined) selectRef.current?.(tdb); };
    s.list.appendChild(b);
  }
  s.el.appendChild(s.list);
  s.el.style.pointerEvents = "auto";
  s.el.style.cursor = "default";
}
