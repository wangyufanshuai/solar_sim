"""Render the two archived cruise comparisons with Matplotlib."""
import argparse
import json
import os
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.ticker import MultipleLocator


SECONDS_PER_DAY = 86_400
ROOT = Path(__file__).resolve().parents[1]
COMPARISON_COLUMNS = [
    "tdbSecondsSinceJ2000",
    "positionDifferenceKm",
    "velocityDifferenceKmPerSec",
    "referenceMarsDistanceKm",
]


def load_cruise(mission, directory):
    """Read the validated mission export using its named columns and launch epoch."""
    file = Path(directory) / f"{mission}-transfer-comparison.json"
    data = json.loads(file.read_text(encoding="utf-8"))
    if data["missionId"] != mission or data["comparisonColumns"] != COMPARISON_COLUMNS:
        raise ValueError(f"Unexpected cruise comparison schema in {file.name}")
    epoch = data["modelTrajectory"]["samples"][0]["tdb"]["secondsSinceJ2000"]
    days = [(row[0] - epoch) / SECONDS_PER_DAY for row in data["comparisonRows"]]
    position = [row[1] for row in data["comparisonRows"]]
    boundary = data["revisionDayEndTdb"]
    revision_day = (boundary["secondsSinceJ2000"] - epoch) / SECONDS_PER_DAY if boundary else None
    return days, position, revision_day


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "docs/handoff/f8-cruise-position-errors.png")
    args = parser.parse_args()

    figure, axes = plt.subplots(2, 1, sharex=True, figsize=(10, 6.5), layout="constrained")
    figure.suptitle("Modeled vs. archived positions on the 2020 Earth–Mars cruises", fontsize=19, weight="bold")
    missions = [
        ("mars2020", "SOLAR_SIM_MARS2020_DIR", "Perseverance  |  JPL Navigation solution", "#174E82", 1_000, "10³ km"),
        ("tianwen-1", "SOLAR_SIM_TIANWEN_DIR", "Tianwen-1  |  Volunteer tracking solution", "#A34820", 1_000_000, "10⁶ km"),
    ]
    for ax, (mission, env, title, color, units, label) in zip(axes, missions, strict=True):
        days, position, revision_day = load_cruise(mission, os.environ.get(env, f"D:/SolarSimData/missions/{mission}"))
        if revision_day is not None:
            ax.axvspan(revision_day, days[-1], color="#A34820", alpha=0.09, zorder=0)
            ax.axvline(revision_day, color="#A34820", alpha=0.65, lw=1, linestyle="--", zorder=1)
            ax.text(revision_day + 2.8, 0.96, "Post-revision extrapolation", transform=ax.get_xaxis_transform(),
                    va="top", fontsize=10, color="#6C381F", zorder=4)
        ax.plot(days, [value / units for value in position], color=color, lw=1.8, zorder=3)
        ax.set_title(title, loc="left", fontsize=13, pad=11)
        ax.set_ylabel(f"Position difference ({label})", fontsize=11)
        ax.set_ylim(bottom=0)
        ax.grid(axis="y", lw=0.6, color="#C7CFD8", alpha=0.65)
        ax.spines[["top", "right"]].set_visible(False)
        ax.tick_params(labelsize=10)

    axes[-1].set_xlabel("Days since each published launch (TDB)", fontsize=11)
    axes[-1].set_xlim(0, 205)
    axes[-1].xaxis.set_major_locator(MultipleLocator(25))
    figure.savefig(args.output, dpi=180, facecolor="white")
    plt.close(figure)


if __name__ == "__main__":
    main()
