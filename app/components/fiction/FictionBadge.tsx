/**
 * The always-on "虚构 · 反事实参数" badge of the fiction pages (X0 §6). It is pointer-transparent and
 * contains no control, so nothing on the page can hide or close it. Pages pass the second line.
 */
export default function FictionBadge({ note }: { note: string }) {
  return (
    <div className="pointer-events-none absolute right-3 top-3 z-30 rounded border border-fuchsia-300/60 bg-fuchsia-950/70 px-2.5 py-1.5 text-right text-fuchsia-100 shadow" data-testid="fiction-badge">
      <div className="text-[13px] font-semibold tracking-wide">虚构 · 反事实参数</div>
      <div className="text-[11px] text-fuchsia-100/80">{note}</div>
    </div>
  );
}
