#!/usr/bin/env python3
"""build the selectable Oregon rangeland fire protection association GeoJSON product

geometries come from the 2023 Oregon Rangeland Protection Associations layer ODF
publishes through Oregon Explorer, plus one "All RFPAs" feature holding their
union so the combined result is measured on the merged land, not summed per
association. Area and viewshed metrics stay null until
scripts/build-selection-metrics.py is run with --only rfpa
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
    union_geometries,
    write_collection,
)

DIVISION_TYPE = "rfpa"
QUERY = (
    "https://services1.arcgis.com/CD5mKowwN6nIaqd8/arcgis/rest/services/"
    "library_bnd_or_rangeland_protection_associations_2023/FeatureServer/55/query"
)
PARAMS = geojson_params("OBJECTID,RPA_Name", "RPA_Name")
ALL_NAME = "All RFPAs"
# the source mixes RPA and RFPA; the associations go by RFPA
RPA_SUFFIX = re.compile(r"\bR(?:F)?PA$")


def display_name(source_name: str) -> str:
    """returns the name people use, e.g. Burnt River RFPA"""
    return RPA_SUFFIX.sub("RFPA", " ".join(source_name.split()))


def associations(features: list[dict]) -> list[dict]:
    """one feature per association; High Desert RFPA comes as two polygons from separate years"""
    parts: dict[str, list] = {}
    for feature in features:
        name = display_name(feature["properties"]["RPA_Name"])
        parts.setdefault(name, []).append(repaired_geometry(feature["geometry"]))

    return sorted(
        (
            division_feature(
                DIVISION_TYPE,
                f"{DIVISION_TYPE}:{slug(RPA_SUFFIX.sub('', name))}",
                name,
                name,
                union_geometries(shapes),
                state="OR",
            )
            for name, shapes in parts.items()
        ),
        key=lambda item: item["id"],
    )


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    payload, source, digest = arcgis_query(QUERY, PARAMS)
    members = associations(payload["features"])

    if len({feature["id"] for feature in members}) != len(members):
        raise ValueError("RFPA names must be unique")

    # listed first; the page also pins it to the top of the option list
    features = [combined_feature(DIVISION_TYPE, ALL_NAME, members, state="OR"), *members]
    write_collection(OUT / f"{DIVISION_TYPE}.geojson", feature_collection(
        DIVISION_TYPE,
        features,
        source=source,
        sourceLayer="Oregon Rangeland Protection Associations (2023)",
        vintage="2023",
        sourceSha256=digest,
    ))
    print(f"{DIVISION_TYPE}: {len(members)} associations plus the combined feature")


if __name__ == "__main__":
    main()
