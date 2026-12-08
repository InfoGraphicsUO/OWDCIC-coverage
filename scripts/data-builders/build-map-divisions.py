#!/usr/bin/env python3
"""builds the simplified division copies the web map loads, plus a names-only search index

data/source/divisions/ keeps full detail for the metrics and data release builds;
this writes lighter copies to data/live/map-divisions/ with the same properties,
and data/live/map-divisions/options.json so the filter search can list names
without downloading any geometry. rerun it after any division or metrics
build. needs shapely 2.1 or newer, which the QGIS Python ships
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from shapely import coverage_is_valid, coverage_simplify, set_precision, simplify, to_geojson
from shapely.geometry import MultiPolygon, shape

from division_common import OUT as SOURCE, ROOT, band_radii, extract_polygons, write_collection

DEFAULT_OUTPUT = ROOT / "data" / "live" / "map-divisions"

# degrees, about 10 m in Oregon and Washington, finer than a pixel at the map's zoom-10 fit
TOLERANCE = 0.0001
# coarser copies the map draws zoomed out (see DIVISION_LEVELS in js/map-layers.js), each in its own
# folder: (folder, tolerance in degrees, smallest part kept in square degrees). tolerances are
# about half a pixel where each copy is drawn, so the edges smooth out instead of keeping every
# wiggle; smaller parts are dropped, but every area keeps its largest part so none disappear
LOW_ZOOM_COPIES = (
    ("far", 0.015, 0.0005),  # below zoom 6.5: about 1.5 km and 4 km²
    ("mid", 0.005, 0.0001),  # zoom 6.5 to 8: about 500 m and 1 km²
)
# 5 decimals is about 1 m
PRECISION = 1e-5

# the only properties the filter list and search read
OPTION_FIELDS = ("divisionId", "name", "label", "shortName", "state", "memberDivisionIds", "partOfDivisionId")


def is_shared(feature: dict) -> bool:
    """a combined option or a state portion overlaps the base areas, so it is simplified on its own"""
    properties = feature["properties"]
    return "memberDivisionIds" in properties or "partOfDivisionId" in properties


def polygonal(geometry, min_area: float = 0):
    """drops the points and lines simplification can leave behind, and parts under min_area"""
    polygons = extract_polygons(geometry)
    if min_area and polygons:
        largest = max(polygons, key=lambda polygon: polygon.area)
        polygons = [polygon for polygon in polygons if polygon.area >= min_area or polygon is largest]
    return MultiPolygon(polygons) if len(polygons) != 1 else polygons[0]


def simplified(features: list[dict], tolerance: float, min_area: float = 0) -> list:
    base = [index for index, feature in enumerate(features) if not is_shared(feature)]
    shapes = [shape(feature["geometry"]) for feature in features]
    out = list(shapes)

    # neighbors that share edges keep sharing them, so no gaps open between districts
    if base and coverage_is_valid([shapes[index] for index in base]):
        for index, geometry in zip(base, coverage_simplify([shapes[index] for index in base], tolerance)):
            out[index] = geometry
    else:
        for index in base:
            out[index] = simplify(shapes[index], tolerance, preserve_topology=True)

    for index, feature in enumerate(features):
        if is_shared(feature):
            out[index] = simplify(shapes[index], tolerance, preserve_topology=True)

    return [polygonal(set_precision(geometry, PRECISION), min_area) for geometry in out]


def write_copy(kind: str, collection: dict, source: list[dict], tolerance: float, path: Path,
               min_area: float = 0) -> None:
    features = collection["features"]
    for feature, geometry in zip(features, simplified(source, tolerance, min_area)):
        feature["geometry"] = json.loads(to_geojson(geometry))
        # how thick each part is, so the map's inner band fits inside small parts;
        # combined options and portions never draw the band
        if is_shared(feature):
            feature["properties"].pop("bandRadii", None)
        else:
            feature["properties"]["bandRadii"] = band_radii(feature["geometry"])

    collection.setdefault("metadata", {})["mapCopy"] = {
        "source": f"data/source/divisions/{kind}.geojson",
        "simplifyToleranceDegrees": tolerance,
    }
    write_collection(path, collection)


def build(kind: str, output: Path) -> list[dict]:
    collection = json.loads((SOURCE / f"{kind}.geojson").read_text())
    features = collection["features"]
    # every copy simplifies the full-detail source, not another copy
    source = [dict(feature) for feature in features]

    # the detailed copy for zoomed in, and coarser ones the map draws when zoomed out
    write_copy(kind, collection, source, TOLERANCE, output / f"{kind}.geojson")
    for folder, tolerance, min_area in LOW_ZOOM_COPIES:
        write_copy(kind, collection, source, tolerance, output / folder / f"{kind}.geojson", min_area)

    return [{field: feature["properties"][field] for field in OPTION_FIELDS if field in feature["properties"]}
            for feature in features]


def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    args = ap.parse_args()
    for folder, *_ in LOW_ZOOM_COPIES: (args.output / folder).mkdir(parents=True, exist_ok=True)
    options = {}

    for path in sorted(SOURCE.glob("*.geojson")):
        kind = path.stem
        options[kind] = build(kind, args.output)
        before, after = path.stat().st_size, (args.output / path.name).stat().st_size
        zoomed_out = ", ".join(f"{(args.output / folder / path.name).stat().st_size / 1e6:.1f} MB {folder}"
                               for folder, *_ in LOW_ZOOM_COPIES)
        print(f"{kind}: {before / 1e6:.1f} MB -> {after / 1e6:.1f} MB, {zoomed_out}")

    write_collection(args.output / "options.json", options)


if __name__ == "__main__": main()
