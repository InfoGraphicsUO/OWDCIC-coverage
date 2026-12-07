"""reads the providers' public camera lists and matches them to the mapped sites

used by scripts/update-pano-links.py, which fills in data/source/pano-camera-links.csv,
and scripts/check-sources.py, which reports cameras the site files don't have yet
"""

from __future__ import annotations

import csv
import json
import math
import re
import time
from pathlib import Path
from urllib.request import Request, urlopen

from camera_providers import PANO_OWNERS

PROJECT_ROOT = Path(__file__).resolve().parents[1]
LIVE = PROJECT_ROOT / 'data/live'
SOURCE = PROJECT_ROOT / 'data/source'
PANO_LINKS = SOURCE / 'pano-camera-links.csv'
SUPPLEMENTS = SOURCE / 'camera-site-supplements.json'
ALERTWEST_API = 'https://api.cdn.prod.alertwest.com/api/firecams/v0/cameras'

# a station this close to a mapped site is the same camera; sheet and viewer points
# for the same site agree to a few meters, while separate sites are kilometers apart
SAME_SITE_KM = 1.0
# ALERTWest's API points can sit a few km from the sheet or digitized location,
# so a nearby site with a shared name word still counts as the same one
NAMED_SITE_KM = 10.0
# Idaho is listed because a few Avista stations there see into Washington
NEARBY_STATES = {'OR', 'WA', 'ID'}


def fetch_json(url: str):
    # the ALERTWest API refuses requests without a user agent, and both APIs drop one now and then
    request = Request(url, headers={'User-Agent': 'owdcic-coverage-data-check'})
    for attempt in range(4):
        try:
            with urlopen(request, timeout=60) as response:
                return json.load(response)
        except Exception:
            if attempt == 3:
                raise
            time.sleep(2 ** attempt)
    raise AssertionError('unreachable')


def distance_km(a, b) -> float:
    """equirectangular distance, close enough at these distances"""
    x = (a[0] - b[0]) * math.cos(math.radians((a[1] + b[1]) / 2))
    return math.hypot(x, a[1] - b[1]) * 111.2


def name_words(name: str) -> set[str]:
    return {word for word in re.findall(r'[a-z0-9]+', name.lower()) if word not in {'mt', 'mount', 'mountain', 'the', 'or', 'wa'}}


def load_sites(provider: str) -> list[dict]:
    return json.loads((LIVE / f'{provider}-sites.geojson').read_text())['features']


def held_out_names(provider: str) -> set[str]:
    """sheet sites deliberately left off the map, which a provider list will still show"""
    supplements = json.loads(SUPPLEMENTS.read_text())
    return {row['sheetName'] for row in supplements.get('excluded', []) if row['provider'] == provider}


def pano_stations(owner: str) -> list[dict]:
    """every station on an owner's public Wildfire Watch viewer, with its viewer page"""
    viewer = PANO_OWNERS[owner]['viewerUrl']
    host = viewer.split('//')[1].split('.')[0]
    # the endpoint pages at 25 by default; pageSize lifts that
    url = f'https://{host}.api.wildfirewatch.com/public/camera-stations?pageSize=1000'
    result = fetch_json(url)
    if result.get('pagination', {}).get('totalPages', 1) > 1:
        raise RuntimeError(f'{url} returned more than one page')
    return [{**station, 'owner': owner, 'link': f"{viewer}station/{station['id']}"} for station in result['data']]


def match_pano_stations(sites: list[dict], stations: list[dict]) -> dict[str, dict]:
    """maps each Pano site name to its owner's station at the same spot"""
    matches = {}
    for site in sites:
        props = site['properties']
        point = site['geometry']['coordinates']
        candidates = [
            (distance_km(point, (station['longitude'], station['latitude'])), station)
            for station in stations if station['owner'] == props['owner']
        ]
        if not candidates:
            continue
        km, station = min(candidates, key=lambda item: item[0])
        if km <= SAME_SITE_KM:
            matches[props['name']] = station
    return matches


def read_pano_links() -> dict[str, str]:
    rows = csv.DictReader(PANO_LINKS.read_text(encoding='utf-8-sig').splitlines())
    return {row['name'].strip(): (row.get('link') or '').strip() for row in rows}


def write_pano_links(links: dict[str, str]) -> None:
    with PANO_LINKS.open('w', newline='', encoding='utf-8') as handle:
        writer = csv.writer(handle, lineterminator='\n')
        writer.writerow(['name', 'link'])
        # sites without a station page are left out, as the panel falls back to the general viewer
        for name in sorted((name for name in links if links[name]), key=str.lower):
            writer.writerow([name, links[name]])


def unmapped_pano_stations(sites: list[dict], stations: list[dict]) -> list[dict]:
    """stations near the region that no mapped or held-out site accounts for"""
    matched = {station['id'] for station in match_pano_stations(sites, stations).values()}
    held_out = {name.lower() for name in held_out_names('pano')}
    return [
        station for station in stations
        if station['id'] not in matched
        and station['name'].lower() not in held_out
        and (station.get('place') or {}).get('state') in NEARBY_STATES
    ]


def alertwest_api_sites() -> list[dict]:
    """one entry per ALERTWest site in Oregon and Washington, keyed by its API site id"""
    sites = {}
    for camera in fetch_json(ALERTWEST_API):
        site = camera.get('site') or {}
        if site.get('state') not in {'OR', 'WA'} or not site.get('latitude'):
            continue
        entry = sites.setdefault(site['id'], {
            'id': site['id'],
            'point': (float(site['longitude']), float(site['latitude'])),
            'county': site.get('county'),
            'state': site['state'],
            'names': set(),
        })
        entry['names'].add(camera.get('source') or camera.get('name') or '')
    return list(sites.values())


def same_alertwest_site(api_site: dict, feature: dict) -> bool:
    km = distance_km(api_site['point'], feature['geometry']['coordinates'])
    if km <= SAME_SITE_KM:
        return True
    names = set().union(*(name_words(name.replace('_', ' ')) for name in api_site['names']))
    names = {re.sub(r'\d+$', '', name) for name in names} - {''}
    props = feature['properties']
    mapped = set().union(*(name_words(name) for name in [props['name'], *props.get('aliases', [])]))
    return km <= NAMED_SITE_KM and bool(names & mapped)


def compare_alertwest(features: list[dict], api_sites: list[dict]) -> tuple[list[dict], list[dict]]:
    """returns API sites with no mapped site, and mapped sites missing from the API"""
    supplements = json.loads(SUPPLEMENTS.read_text())
    # sites ALERTWest keeps out of its API on purpose, and ones deliberately left off the map
    off_api = {row['sheetName'] for row in supplements.get('outsideApi', []) if row['provider'] == 'alertwest'}
    new = [site for site in api_sites if not any(same_alertwest_site(site, feature) for feature in features)]
    gone = [
        feature for feature in features
        if feature['properties']['name'] not in off_api
        # placed from an archived API record, so already known to be missing from the live API
        and feature['properties'].get('alertWestLive') is not False
        and not any(same_alertwest_site(site, feature) for site in api_sites)
    ]
    return new, gone
