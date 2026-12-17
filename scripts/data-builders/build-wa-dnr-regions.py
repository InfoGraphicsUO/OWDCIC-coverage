#!/usr/bin/env python3
"""build the selectable Washington DNR region GeoJSON product

geometries come from the WA DNR Regions layer of the department's public
cadastre service, plus one "All WA DNR regions" feature holding their union so
the combined result is measured on the merged land, not summed per region. Area
and viewshed metrics stay null until scripts/build-selection-metrics.py is run
with --only wa-dnr-region
"""

from __future__ import annotations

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

DIVISION_TYPE = "wa-dnr-region"
QUERY = (
    "https://gis.dnr.wa.gov/site3/rest/services/Public_Boundaries/"
    "WADNR_PUBLIC_Cadastre_OpenData/MapServer/3/query"
)
PARAMS = geojson_params("OBJECTID,JURISDICT_LABEL_NM,JURISDICT_NM", "JURISDICT_NM")
ALL_NAME = "All WA DNR regions"


def normalized_feature(feature: dict) -> dict:
    properties = feature["properties"]
    # e.g. Pacific Cascade Region
    name = " ".join(properties["JURISDICT_NM"].split())
    return division_feature(
        DIVISION_TYPE,
        f"{DIVISION_TYPE}:{slug(properties['JURISDICT_LABEL_NM'])}",
        name,
        name,
        repaired_geometry(feature["geometry"]),
        state="WA",
    )


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    payload, source, digest = arcgis_query(QUERY, PARAMS)
    regions = sorted((normalized_feature(feature) for feature in payload["features"]),
                     key=lambda item: item["id"])

    if len({feature["id"] for feature in regions}) != len(regions):
        raise ValueError("WA DNR region names must be unique")

    # listed first; the page also pins it to the top of the option list
    features = [combined_feature(DIVISION_TYPE, ALL_NAME, regions, state="WA"), *regions]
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
