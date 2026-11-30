#!/usr/bin/env python3
"""build the selectable Washington DNR region GeoJSON product

geometries come from the WA DNR Regions layer of the department's public
cadastre service, plus one "All WA DNR regions" feature holding their union so
the combined result is measured on the merged land, not summed per region. Area
and viewshed metrics stay null until scripts/build-selection-metrics.py is run
with --only wa-dnr-region
"""

from __future__ import annotations

import re

from shapely.geometry import mapping, shape
from shapely.ops import unary_union

from division_common import (
    OUT,
    arcgis_query,
    feature_collection,
    pending_metrics,
    repaired_geometry,
    write_collection,
)

DIVISION_TYPE = "wa-dnr-region"
QUERY = (
    "https://gis.dnr.wa.gov/site3/rest/services/Public_Boundaries/"
    "WADNR_PUBLIC_Cadastre_OpenData/MapServer/3/query"
)
PARAMS = {
    "where": "1=1",
    "outFields": "OBJECTID,JURISDICT_LABEL_NM,JURISDICT_NM",
    "orderByFields": "JURISDICT_NM",
    "returnGeometry": "true",
    "outSR": "4326",
    "geometryPrecision": "5",
    "f": "geojson",
}
ALL_NAME = "All WA DNR regions"


def slug(label: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", label.lower()).strip("-")


def division_feature(division_id: str, name: str, source_name: str, geometry, **extra) -> dict:
    # a point guaranteed to fall inside the region, unlike a bbox center
    label_point = geometry.representative_point()
    return {
        "type": "Feature",
        "id": division_id,
        "geometry": mapping(geometry),
        "bbox": list(geometry.bounds),
        "properties": {
            "divisionId": division_id,
            "divisionType": DIVISION_TYPE,
            "name": name,
            "label": name,
            "labelPoint": [round(label_point.x, 5), round(label_point.y, 5)],
            "state": "WA",
            "sourceFeatureId": source_name,
            **pending_metrics(),
            **extra,
        },
    }


def normalized_feature(feature: dict) -> dict:
    properties = feature["properties"]
    # e.g. Pacific Cascade Region
    name = " ".join(properties["JURISDICT_NM"].split())
    return division_feature(f"{DIVISION_TYPE}:{slug(properties['JURISDICT_LABEL_NM'])}", name,
                            name, repaired_geometry(feature["geometry"]))


def combined_feature(regions: list[dict]) -> dict:
    """the union of every region; the map highlights the members, not this shape"""
    geometry = repaired_geometry(mapping(unary_union([shape(item["geometry"]) for item in regions])))
    return division_feature(f"{DIVISION_TYPE}:all", ALL_NAME, "all",
                            geometry, memberDivisionIds=[item["id"] for item in regions])


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    payload, source, digest = arcgis_query(QUERY, PARAMS)
    regions = sorted((normalized_feature(feature) for feature in payload["features"]),
                     key=lambda item: item["id"])

    if len({feature["id"] for feature in regions}) != len(regions):
        raise ValueError("WA DNR region names must be unique")

    # listed first; the page also pins it to the top of the option list
    features = [combined_feature(regions), *regions]
    write_collection(OUT / f"{DIVISION_TYPE}.geojson", feature_collection(
        DIVISION_TYPE,
        features,
        source=source,
        sourceLayer="WA DNR Regions",
        vintage="current",
        sourceSha256=digest,
    ))
    print(f"{DIVISION_TYPE}: {len(regions)} regions plus the combined feature")


if __name__ == "__main__":
    main()
