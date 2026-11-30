import type { Metadata } from "next";
import FlightShell from "../components/flight/FlightShell";

export const metadata: Metadata = {
  title: "飞行视图 | Orbit Atlas",
  description: "真实比例的地心航天器轨迹视图（路线图 F / C1，契约适配）。",
};

export default function FlightPage() {
  return <FlightShell />;
}
