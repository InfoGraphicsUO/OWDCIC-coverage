"""helpers shared by the builders that write data/source/divisions/

the builders run as standalone scripts, and this folder is on their import
path, so each one imports this module directly. Shapely is imported lazily
so builders that only need OGR do not load it
"""

from __future__ import annotations

from functools import cache
import hashlib
import json
from pathlib import Path
import re
import time
from urllib.parse import urlencode
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "data" / "source" / "divisions"
# matches REGION_DATA_BOUNDS in js/config.js
REGION_BOUNDS = (-124.85, 41.99, -116.4, 49.01)

_UNSET = object()


def arcgis_query(url: str, params: dict[str, str], timeout: int = 120) -> tuple[dict, str, str]:
    """returns an ArcGIS query's payload, its full request URL and a hash of the raw response"""
    source = f"{url}?{urlencode(params)}"

    with urlopen(source, timeout=timeout) as response:
        raw = response.read()

    payload = json.loads(raw.decode("utf-8"))
    if "error" in payload:
        raise RuntimeError(f"{source}: {payload['error']}")

    # f=json flags truncation at the top level, f=geojson under properties
    if payload.get("exceededTransferLimit") or payload.get("properties", {}).get("exceededTransferLimit"):
        raise RuntimeError(f"{url}: query was truncated by the service")

    return payload, source, hashlib.sha256(raw).hexdigest()


def arcgis_post_query(url: str, params: dict, timeout: int = 180) -> dict:
    """POSTs an ArcGIS query, retrying dropped requests with 1, 2, 4, 8 s waits"""
    body = urlencode({"f": "geojson", **params}).encode()

    for attempt in range(5):
        try:
            with urlopen(Request(url, body), timeout=timeout) as response:
                result = json.load(response)
            if "error" in result:
                raise RuntimeError(result["error"])
            return result
        except Exception:
            if attempt == 4:
                raise
            time.sleep(2 ** attempt)

    raise AssertionError("unreachable")


def geojson_params(out_fields: str, order_by: str, where: str = "1=1", precision: str = "5") -> dict[str, str]:
    """standard WGS84 GeoJSON query parameters for single-layer ArcGIS division services"""
    return {
        "where": where,
        "outFields": out_fields,
        "orderByFields": order_by,
        "returnGeometry": "true",
        "outSR": "4326",
        "geometryPrecision": precision,
        "f": "geojson",
    }


def slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def pending_metrics() -> dict:
    """area and coverage fields, null until scripts/build-selection-metrics.py fills them"""
    return {
        "landAreaSqKm": None,
        "cameraViewshedAreaSqKm": None,
        "cameraViewshedCoveragePct": None,
        "landMix": [],
        "providerCoverage": [],
    }


def feature_collection(division_type: str, features: list[dict], **metadata) -> dict:
    return {
        "type": "FeatureCollection",
        "features": features,
        "metadata": {
            "schemaVersion": 1,
            "divisionType": division_type,
            **metadata,
            "areaCrs": "EPSG:5070",
            "metricsStatus": "pending-gdal-coverage-build",
        },
    }


def write_collection(path: Path, collection: dict) -> None:
    path.write_text(json.dumps(collection, ensure_ascii=False, separators=(",", ":")) + "\n",
                    encoding="utf-8")


def extract_polygons(geometry) -> list:
    """collects positive-area shapely Polygons from a Polygon, MultiPolygon, or GeometryCollection"""
    from shapely.geometry import GeometryCollection, MultiPolygon, Polygon

    polygons = []

    def collect(value):
        if isinstance(value, Polygon):
            if value.area > 0:
                polygons.append(value)
        elif isinstance(value, (MultiPolygon, GeometryCollection)):
            for child in value.geoms:
                collect(child)

    collect(geometry)
    return polygons


def repaired_geometry(geometry: dict):
    """returns a valid shapely polygonal geometry, dropping non-area artifacts"""
    from shapely.geometry import MultiPolygon, shape
    from shapely.validation import make_valid

    polygons = extract_polygons(make_valid(shape(geometry)))

    if not polygons:
        raise ValueError("Source feature has no positive-area polygon after make_valid")

    return polygons[0] if len(polygons) == 1 else MultiPolygon(polygons)


def union_geometries(geometries):
    """unions shapely geometries and returns a valid polygonal geometry"""
    from shapely.geometry import mapping
    from shapely.ops import unary_union

    return repaired_geometry(mapping(unary_union(geometries)))


def division_feature(
    division_type: str,
    division_id: str,
    name: str,
    source_id: str,
    geometry,
    *,
    state=_UNSET,
    extra: dict | None = None,
) -> dict:
    """builds a normalized division GeoJSON feature from a shapely geometry"""
    from shapely.geometry import mapping

    # a point guaranteed to fall inside the shape, unlike a bbox center
    label_point = geometry.representative_point()
    properties = {
        "divisionId": division_id,
        "divisionType": division_type,
        "name": name,
        "label": name,
        "labelPoint": [round(label_point.x, 5), round(label_point.y, 5)],
    }
    if state is not _UNSET:
        properties["state"] = state
    properties["sourceFeatureId"] = source_id
    properties.update(pending_metrics())
    if extra:
        properties.update(extra)

    return {
        "type": "Feature",
        "id": division_id,
        "geometry": mapping(geometry),
        "bbox": list(geometry.bounds),
        "properties": properties,
    }


def combined_feature(
    division_type: str,
    name: str,
    members: list[dict],
    *,
    state=_UNSET,
    extra: dict | None = None,
) -> dict:
    """the union of every member; the map highlights the members, not this shape"""
    from shapely.geometry import shape

    geometry = union_geometries([shape(item["geometry"]) for item in members])
    return division_feature(
        division_type,
        f"{division_type}:all",
        name,
        "all",
        geometry,
        state=state,
        extra={**(extra or {}), "memberDivisionIds": [item["id"] for item in members]},
    )


def polygon_coords(geometry: dict) -> list:
    """returns a list of polygon ring-lists for either a Polygon or MultiPolygon GeoJSON geometry"""
    coords = geometry["coordinates"]
    return [coords] if geometry["type"] == "Polygon" else coords


def point_in_ring(point: tuple[float, float], ring: list[list[float]]) -> bool:
    """even-odd ray casting test for a single polygon ring"""
    x, y = point
    inside = False

    for index, current in enumerate(ring):
        x1, y1 = current
        x2, y2 = ring[index - 1]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            inside = not inside

    return inside


def coordinates(geometry: dict):
    """yields every position in a GeoJSON geometry"""

    def walk(value):
        if isinstance(value, (list, tuple)) and value and isinstance(value[0], (int, float)):
            yield value
        elif isinstance(value, (list, tuple)):
            for child in value:
                yield from walk(child)

    yield from walk(geometry.get("coordinates", []))


def bbox(geometry: dict) -> list[float]:
    points = list(coordinates(geometry))
    return [
        min(point[0] for point in points),
        min(point[1] for point in points),
        max(point[0] for point in points),
        max(point[1] for point in points),
    ]


@cache
def equal_area_transformer():
    """EPSG:4326 -> EPSG:5070 transformer, cached so PROJ is initialized once"""
    from pyproj import Transformer

    return Transformer.from_crs(4326, 5070, always_xy=True)


def geometry_area_sqkm(geometry) -> float:
    """measures a WGS84 shapely geometry's area in square km via EPSG:5070"""
    from shapely.ops import transform

    # / 1e6 turns square meters into square km
    return transform(equal_area_transformer().transform, geometry).area / 1e6


# what is left of a unit after clipping can be a sliver where the two boundaries disagree by a hair
MIN_CLIPPED_AREA_SQKM = 10


def clip_to_project_boundary(features):
    """cuts each feature to the OR/WA project boundary and drops those with next to nothing inside it

    Forest Service units and utility service areas run into CA, ID and NV, so each is clipped to
    data/source/or-wa-boundary.geojson, which keeps the shown area and the coverage
    metrics to the project region
    """
    from shapely import set_precision, to_geojson
    from shapely.geometry import MultiPolygon, shape
    from shapely.validation import make_valid

    boundary = shape(json.loads((ROOT / "data" / "source" / "or-wa-boundary.geojson").read_text())["features"][0]["geometry"])
    clipped, dropped = [], []

    for feature in features:
        # source rings can self-intersect, so repair before intersecting
        inside = make_valid(shape(feature["geometry"])).intersection(boundary)
        polygons = extract_polygons(inside)

        if not polygons:
            dropped.append({"id": feature["id"], "name": feature["properties"]["name"]})
            continue

        # snap to 5 decimals, matching the precision the service returns
        geometry = set_precision(MultiPolygon(polygons), 1e-5)
        if geometry.is_empty or geometry_area_sqkm(geometry) < MIN_CLIPPED_AREA_SQKM:
            dropped.append({"id": feature["id"], "name": feature["properties"]["name"]})
            continue

        feature["geometry"] = json.loads(to_geojson(geometry))
        feature["bbox"] = list(geometry.bounds)
        # the unclipped center can fall outside what is left, so use a point known to be inside
        label = feature["properties"]["labelPoint"]
        if not geometry.contains(shape({"type": "Point", "coordinates": label})):
            point = geometry.representative_point()
            feature["properties"]["labelPoint"] = [round(point.x, 5), round(point.y, 5)]

        clipped.append(feature)

    return clipped, dropped


# web mercator meters per degree of longitude, the units the map's pixels scale from
_MERCATOR_RADIUS = 6378137.0


def band_radii(geometry_json: dict) -> list[int]:
    """the radius in web mercator meters of the biggest circle inside each polygon part, in the
    order the GeoJSON lists them; the map narrows a part's inner band so it never outgrows this"""
    import numpy as np
    from shapely import maximum_inscribed_circle, transform
    from shapely.geometry import shape

    def mercator(coords):
        lon, lat = np.radians(coords[:, 0]), np.radians(np.clip(coords[:, 1], -85, 85))
        return np.column_stack((_MERCATOR_RADIUS * lon, _MERCATOR_RADIUS * np.log(np.tan(np.pi / 4 + lat / 2))))

    geometry = shape(geometry_json)
    parts = list(geometry.geoms) if geometry.geom_type == "MultiPolygon" else [geometry]
    radii = []
    for part in parts:
        projected = transform(part, mercator)
        # a tolerance of a few meters is far finer than a pixel at any zoom the band is drawn
        radii.append(round(maximum_inscribed_circle(projected, 5).length) if not projected.is_empty else 0)
    return radii
