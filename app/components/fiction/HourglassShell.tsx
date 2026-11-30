"use client";

import dynamic from "next/dynamic";

// WebGL only runs in the browser
const HourglassView = dynamic(() => import("./HourglassView"), {
  ssr: false,
  loading: () => <div className="flex h-[100dvh] w-screen items-center justify-center bg-black text-sm text-slate-400">加载虚构回放…</div>,
});

export default function HourglassShell() {
  return <HourglassView />;
}
