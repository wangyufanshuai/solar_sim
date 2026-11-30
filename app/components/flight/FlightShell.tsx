"use client";

import dynamic from "next/dynamic";

// WebGL only runs in the browser
const FlightView = dynamic(() => import("./FlightView"), {
  ssr: false,
  loading: () => <div className="flex h-[100dvh] w-screen items-center justify-center bg-black text-sm text-slate-400">加载飞行视图…</div>,
});

export default function FlightShell() {
  return <FlightView />;
}
