#!/usr/bin/env python3
"""build the selectable ODF forest protection district GeoJSON product

geometries come from the Oregon Department of Forestry district boundary
service, plus one "All ODF districts" feature holding their union so the
combined result is measured on the merged land, not summed per district. Area
and viewshed metrics stay null until scripts/build-selection-metrics.py is run
with --only odf-protection-district
"""

from __future__ import annotations

import re

from division_common import (
    OUT,
    arcgis_query,
    combined_feature,
    division_feature,
    feature_collection,
    geojson_params,
    repaired_geometry,
    slug,
    write_collection,
)

DIVISION_TYPE = "odf-protection-district"
QUERY = (
    "https://services.arcgis.com/uUvqNMGPm7axC2dD/arcgis/rest/services/"
    "District_Boundaries/FeatureServer/1/query"
)
PARAMS = geojson_params("OBJECTID,ODF_FPD", "ODF_FPD")
ALL_DISTRICTS_NAME = "All ODF districts"
# forest protective associations already carry their own suffix in the source
ASSOCIATION_SUFFIX = re.compile(r"\bFPA$")


def display_name(source_name: str) -> str:
    """returns the ODF unit name people use, e.g. Central Oregon District"""
    name = source_name.strip()
    return name if ASSOCIATION_SUFFIX.search(name) else f"{name} District"


def normalized_feature(feature: dict) -> dict:
    source_name = feature["properties"]["ODF_FPD"]
    return division_feature(
        DIVISION_TYPE,
        f"{DIVISION_TYPE}:{slug(source_name)}",
        display_name(source_name),
        source_name,
        repaired_geometry(feature["geometry"]),
        state="OR",
    )


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    payload, source, digest = arcgis_query(QUERY, PARAMS)
    districts = sorted((normalized_feature(feature) for feature in payload["features"]),
                       key=lambda item: item["id"])

    if len({feature["id"] for feature in districts}) != len(districts):
        raise ValueError("ODF district names must be unique")

    # listed first; the page also pins it to the top of the option list
    features = [combined_feature(DIVISION_TYPE, ALL_DISTRICTS_NAME, districts, state="OR"), *districts]
    write_collection(OUT / f"{DIVISION_TYPE}.geojson", feature_collection(
        DIVISION_TYPE,
        features,
        source=source,
        sourceLayer="ODF Forest Protection Districts",
        vintage="current",
        sourceSha256=digest,
    ))
    print(f"{DIVISION_TYPE}: {len(districts)} districts plus the combined feature")


if __name__ == "__main__":
    main()
