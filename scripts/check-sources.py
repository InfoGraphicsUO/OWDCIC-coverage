#!/usr/bin/env python3
"""checks the map's upstream sources for anything that needs a data update

the .github/workflows/source-check.yml workflow runs this every week and keeps one
GitHub issue open while it finds something. it checks:

- cameras: ALERTWest API sites and Pano AI viewer stations the site files don't have,
  and mapped ALERTWest sites that left the API
- boundaries: reruns the division builders in a temporary copy of the repo and
  compares them with data/source/divisions/, ignoring the metrics fields. the two
  that need QGIS (utility, federal land) are rebuilt with shapely and compared by area
- newer source layers the builders don't pick up by themselves (RFPA)
- the live map services in js/config.js still answer

needs shapely and pyproj for the builders. prints a Markdown report, empty when
nothing needs doing, and writes it to --report as well
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import traceback
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
BUILDERS = ROOT / 'scripts/data-builders'
DIVISIONS = ROOT / 'data/source/divisions'

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(BUILDERS))

import camera_inventory as inventory  # noqa: E402
from camera_providers import PANO_OWNERS  # noqa: E402
from division_common import MIN_CLIPPED_AREA_SQKM, equal_area_transformer, pending_metrics  # noqa: E402

METRICS = set(pending_metrics())
# recomputed on every build, or service row ids that change without the boundary changing
IGNORED_PROPERTIES = METRICS | {'labelPoint', 'sourceFeatureId'}
# rebuilding an unchanged source can reorder vertices, so geometry counts as changed
# only when the outline moves by more than this much area
MIN_CHANGE_SQKM = 0.05

METRICS_STEP = 'then `scripts/build-selection-metrics.py --only {types}` and `scripts/data-builders/build-map-divisions.py`'
REBUILD = {
    'state': 'build-division-datasets.py --only state',
    'county': 'build-division-datasets.py --only county',
    'house': 'build-division-datasets.py --only house',
    'senate': 'build-division-datasets.py --only senate',
    'us-house': 'build-division-datasets.py --only us-house',
    'national-forest': 'build-division-datasets.py --only national-forest',
    'national-park': 'build-official-park-tribal-data.py',
    'tribal-land': 'build-official-park-tribal-data.py',
    'odf-protection-district': 'build-odf-protection-districts.py',
    'rfpa': 'build-rfpas.py',
    'wa-dnr-region': 'build-wa-dnr-regions.py',
    'wildland-fire-unit': 'build-wildland-fire-units.py',
    'utility': 'build-utility-federal-land.py --only utility',
    'federal-land': ('scripts/fetch-padus-fee.py, build-utility-federal-land.py --only federal-land, '
                     'then build-wildland-fire-units.py'),
}
# plain Python builders, run in a temporary copy of the repo
PLAIN_BUILDERS = (
    'build-division-datasets.py',
    'build-official-park-tribal-data.py',
    'build-odf-protection-districts.py',
    'build-rfpas.py',
    'build-wa-dnr-regions.py',
    'build-wildland-fire-units.py',
)
RFPA_SERVICES = 'https://services1.arcgis.com/CD5mKowwN6nIaqd8/arcgis/rest/services'
RFPA_NAME = re.compile(r'library_bnd_or_rangeland_protection_associations_(\d{4})')
# z/y/x of a tile over central Oregon
SAMPLE_TILE = {'z': '6', 'y': '23', 'x': '10'}


class Report:
    def __init__(self):
        self.sections: dict[str, list[str]] = {}

    def add(self, section: str, line: str) -> None:
        self.sections.setdefault(section, []).append(line)

    def failed(self, section: str, what: str) -> None:
        error = traceback.format_exc(limit=1).strip().splitlines()[-1]
        self.add(section, f'Couldn\'t check {what}: `{error}`')

    def markdown(self) -> str:
        return '\n\n'.join(
            f'## {title}\n\n' + '\n'.join(f'- {line}' for line in lines)
            for title, lines in self.sections.items()
        )


def county_name(county: str | None) -> str:
    if not county:
        return 'unknown county'
    return county if county.endswith('County') else f'{county} County'


def check_cameras(report: Report) -> None:
    section = 'Cameras'
    try:
        sites = inventory.load_sites('pano')
        stations = [station for owner in PANO_OWNERS for station in inventory.pano_stations(owner)]
        for station in inventory.unmapped_pano_stations(sites, stations):
            place = station.get('place') or {}
            report.add(section, (
                f"New Pano AI station **{station['name']}** ({station['owner']}, {county_name(place.get('county'))}, "
                f"{place.get('state')}) at {station['latitude']:.5f}, {station['longitude']:.5f} is not "
                f"in the site sheet. Ask the owner for its camera height, add it to the sheet and run a Live site "
                f"run, or list it under `excluded` in `data/source/camera-site-supplements.json`. "
                f"[viewer]({station['link']})"))
        linked = {station['link'] for station in stations}
        for name, link in inventory.read_pano_links().items():
            if link and link not in linked:
                report.add(section, f'The Pano AI viewer page for **{name}** is no longer listed: {link}')
    except Exception:
        report.failed(section, 'the Pano AI viewers')

    try:
        new, gone = inventory.compare_alertwest(inventory.load_sites('alertwest'), inventory.alertwest_api_sites())
        for site in new:
            names = ', '.join(sorted(site['names']))
            report.add(section, (
                f"New ALERTWest site in the API: **{names}** ({county_name(site['county'])}, {site['state']}) at "
                f"{site['point'][1]:.5f}, {site['point'][0]:.5f}. It shows on the map already, but needs a "
                f"row in the site sheet and a viewshed."))
        for feature in gone:
            report.add(section, (
                f"Mapped ALERTWest site **{feature['properties']['name']}** is no longer in the ALERTWest API. "
                f"Check whether it was removed or renamed."))
    except Exception:
        report.failed(section, 'the ALERTWest API')


def repo_copy(directory: Path) -> None:
    """the files the division builders read and write, so they can run without touching the repo"""
    shutil.copytree(ROOT / 'scripts', directory / 'scripts', ignore=shutil.ignore_patterns('__pycache__'))
    shutil.copytree(DIVISIONS, directory / 'data/source/divisions')
    shutil.copy2(ROOT / 'data/source/or-wa-boundary.geojson', directory / 'data/source/or-wa-boundary.geojson')
    (directory / 'data/live').mkdir(parents=True)


def equal_area(geometry):
    """a GeoJSON dict or shapely geometry, repaired and projected to EPSG:5070 so areas come out in m²"""
    import numpy
    import shapely
    from shapely.geometry import shape

    transformer = equal_area_transformer()
    geometry = shape(geometry) if isinstance(geometry, dict) else geometry
    # repaired first, since some source rings self-intersect
    return shapely.transform(geometry.buffer(0),
                             lambda xy: numpy.column_stack(transformer.transform(xy[:, 0], xy[:, 1])))


def changed_features(old: dict, new: dict) -> list[str]:
    before = {feature['id']: feature for feature in old['features']}
    after = {feature['id']: feature for feature in new['features']}
    changes = []

    for key in sorted(after.keys() - before.keys()):
        changes.append(f"added {after[key]['properties'].get('name', key)}")
    for key in sorted(before.keys() - after.keys()):
        changes.append(f"removed {before[key]['properties'].get('name', key)}")

    for key in sorted(before.keys() & after.keys()):
        a, b = before[key], after[key]
        name = a['properties'].get('name', key)
        props_a = {k: v for k, v in a['properties'].items() if k not in IGNORED_PROPERTIES}
        props_b = {k: v for k, v in b['properties'].items() if k not in IGNORED_PROPERTIES}
        if props_a != props_b:
            fields = sorted(k for k in props_a.keys() | props_b.keys() if props_a.get(k) != props_b.get(k))
            changes.append(f"{name}: {', '.join(fields)} changed")
        if a['geometry'] != b['geometry']:
            shape_a, shape_b = equal_area(a['geometry']), equal_area(b['geometry'])
            moved = shape_a.symmetric_difference(shape_b).area / 1e6
            if moved > MIN_CHANGE_SQKM:
                changes.append(f'{name}: boundary moved by {moved:,.1f} km² ({100 * moved / shape_a.area * 1e6:.2f}%)')

    return changes


def report_division(report: Report, kind: str, changes: list[str]) -> None:
    shown = '; '.join(changes[:6]) + (f'; and {len(changes) - 6} more' if len(changes) > 6 else '')
    report.add('Boundaries', (
        f"**{kind}**: {shown}. Rebuild with {REBUILD[kind]}, "
        f"{METRICS_STEP.format(types=kind)}."))


def check_boundaries(report: Report) -> None:
    section = 'Boundaries'
    with tempfile.TemporaryDirectory() as temp:
        copy = Path(temp)
        repo_copy(copy)
        environment = {**os.environ, 'PYTHONPATH': os.pathsep.join([str(copy / 'scripts/data-builders'), str(copy / 'scripts')])}

        for builder in PLAIN_BUILDERS:
            result = subprocess.run([sys.executable, str(copy / 'scripts/data-builders' / builder)],
                                    cwd=copy, env=environment, capture_output=True, text=True)
            if result.returncode:
                tail = (result.stderr or result.stdout).strip().splitlines()[-1:] or ['no output']
                report.add(section, f'`{builder}` failed, so its source may have moved or changed shape: `{tail[0]}`')

        for path in sorted((copy / 'data/source/divisions').glob('*.geojson')):
            kind = path.stem
            if kind in ('utility', 'federal-land'):
                continue
            new = json.loads(path.read_text())
            old = json.loads((DIVISIONS / path.name).read_text())
            if new['metadata'].get('sourceSha256') == old['metadata'].get('sourceSha256'):
                continue
            try:
                changes = changed_features(old, new)
            except Exception:
                report.failed(section, kind)
                continue
            if changes:
                report_division(report, kind, changes)

    # these two need QGIS to build, so they're rebuilt here with shapely and compared by area
    try:
        for kind, changes in qgis_built_changes():
            if changes:
                report_division(report, kind, changes)
    except Exception:
        report.failed(section, 'the utility and federal land sources')


def qgis_built_changes() -> list[tuple[str, list[str]]]:
    """compares utility and federal land, which build-utility-federal-land.py builds with OGR, by area

    the PAD-US response hash changes without its content changing, so the hash alone isn't enough
    """
    import shapely
    from shapely.geometry import Polygon, shape

    spec = importlib.util.spec_from_file_location('utility_federal_land', BUILDERS / 'build-utility-federal-land.py')
    builder = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(builder)

    def polygon(row):
        rings = (row.get('geometry') or {}).get('rings')
        return shapely.make_valid(Polygon(rings[0], rings[1:])) if rings else None

    boundary = shape(json.loads((ROOT / 'data/source/or-wa-boundary.geojson').read_text())['features'][0]['geometry'])
    results = []

    rows, digest = builder.fetch(*builder.UTILITY_SOURCE)
    utilities = {
        f"utility:{row['attributes']['BES_NUM']}": geom.intersection(boundary)
        for row in rows
        if (geom := polygon(row)) is not None
    }
    results.append(('utility', area_changes('utility', utilities, digest)))

    rows, digest = builder.fetch(*builder.FEDERAL_SOURCE)
    parts: dict[str, list] = {}
    for row in rows:
        code = row['attributes']['Mang_Name']
        if code != 'TRIB' and (geometry := polygon(row)) is not None:
            parts.setdefault(code, []).append(geometry)
    managers = {f'federal-land:{code}': shapely.union_all(geometries) for code, geometries in parts.items()}
    managers['federal-land:DOI'] = shapely.union_all([managers[f'federal-land:{code}'] for code in builder.INTERIOR_MANAGERS
                                                      if f'federal-land:{code}' in managers])
    results.append(('federal-land', area_changes('federal-land', managers, digest)))
    return results


def area_changes(kind: str, rebuilt: dict, digest: str) -> list[str]:
    committed = json.loads((DIVISIONS / f'{kind}.geojson').read_text())
    if committed['metadata'].get('sourceSha256') == digest:
        return []
    before = {feature['id']: feature for feature in committed['features']}
    rebuilt_areas = {key: equal_area(geometry).area / 1e6 for key, geometry in rebuilt.items()}
    # clipping drops utilities with next to nothing in OR/WA, so only compare ones with real area
    after = {key: area for key, area in rebuilt_areas.items() if area >= MIN_CLIPPED_AREA_SQKM or key in before}
    changes = [f'added {key.split(":", 1)[1]}' for key in sorted(after.keys() - before.keys())]
    changes += [f"removed {before[key]['properties']['name']}" for key in sorted(before.keys() - after.keys())]
    for key in sorted(before.keys() & after.keys()):
        old_area = equal_area(before[key]['geometry']).area / 1e6
        new_area = after[key]
        # OGR and shapely repair a few rings differently, so allow a sliver more than the plain builders
        if abs(new_area - old_area) > max(MIN_CHANGE_SQKM, old_area * 1e-5):
            changes.append(f"{before[key]['properties']['name']}: area changed by {new_area - old_area:+,.1f} km²")
    return changes


def check_newer_layers(report: Report) -> None:
    section = 'Newer source versions'
    try:
        current = int(json.loads((DIVISIONS / 'rfpa.geojson').read_text())['metadata']['vintage'])
        services = inventory.fetch_json(f'{RFPA_SERVICES}?f=json')['services']
        years = sorted(int(match[1]) for service in services if (match := RFPA_NAME.fullmatch(service['name'])))
        if years and years[-1] > current:
            report.add(section, (
                f'ODF published a {years[-1]} rangeland fire protection association layer; the map uses {current}. '
                f'Update the layer year in `build-rfpas.py`, rebuild it, {METRICS_STEP.format(types="rfpa")}.'))
    except Exception:
        report.failed(section, 'for a newer RFPA layer')


def live_services() -> list[tuple[str, str]]:
    config = (ROOT / 'js/config.js').read_text()
    urls = re.findall(r"'(https://[^']+/(?:FeatureServer|MapServer)/\d+)'", config)
    tiles = re.findall(r"'(https://[^']+\{z\}[^']*)'", config)
    return [('layer', url) for url in urls] + [('tiles', url) for url in tiles]


def check_live_services(report: Report) -> None:
    section = 'Live map services'
    for kind, url in live_services():
        try:
            if kind == 'layer':
                info = inventory.fetch_json(f'{url}?f=json')
                if 'error' in info or 'name' not in info:
                    raise RuntimeError(info.get('error') or 'no layer info')
                # an answering layer can still refuse queries, so ask it for one count
                count = inventory.fetch_json(f"{url}/query?{urlencode({'where': '1=1', 'returnCountOnly': 'true', 'f': 'json'})}")
                if 'error' in count:
                    raise RuntimeError(count['error'])
            else:
                tile = url.format(**SAMPLE_TILE)
                with urlopen(Request(tile, headers={'User-Agent': 'owdcic-coverage-data-check'}), timeout=60) as response:
                    if not response.headers.get('Content-Type', '').startswith('image/'):
                        raise RuntimeError(f"returned {response.headers.get('Content-Type')}")
        except Exception:
            report.failed(section, f'{url} (set in `js/config.js`)')


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--report', type=Path, help='also write the report here')
    parser.add_argument('--skip-boundaries', action='store_true', help='skip the builder reruns, the slowest part')
    args = parser.parse_args()

    report = Report()
    check_cameras(report)
    if not args.skip_boundaries:
        check_boundaries(report)
    check_newer_layers(report)
    check_live_services(report)

    text = report.markdown()
    print(text or 'nothing to update')
    if args.report:
        args.report.write_text(text + '\n' if text else '')
    return 0


if __name__ == '__main__':
    sys.exit(main())
