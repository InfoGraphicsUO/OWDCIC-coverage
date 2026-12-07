#!/usr/bin/env python3
"""fills in data/source/pano-camera-links.csv from each Pano AI owner's public viewer

each mapped Pano site gets the viewer page of the station at the same spot. existing
links are kept while their station is still listed, so a renamed station doesn't churn
the file; sites with no station yet keep an empty link and the panel's general viewer.
rerun scripts/csv-to-geojson.py afterwards to copy the links onto the sites
"""

from __future__ import annotations

import argparse
import sys

from camera_inventory import (
    PANO_LINKS,
    load_sites,
    match_pano_stations,
    pano_stations,
    read_pano_links,
    write_pano_links,
)
from camera_providers import PANO_OWNERS


def updated_links() -> tuple[dict[str, str], list[str]]:
    sites = load_sites('pano')
    stations = [station for owner in PANO_OWNERS for station in pano_stations(owner)]
    listed = {station['link'] for station in stations}
    matches = match_pano_stations(sites, stations)
    old = read_pano_links()
    links, changes = {}, []

    for site in sites:
        name = site['properties']['name']
        current = old.get(name, '')
        if current in listed:
            links[name] = current
            continue
        link = matches[name]['link'] if name in matches else ''
        # a link whose station left the viewer is dropped rather than left broken
        if link != current:
            changes.append(f'{name}: {current or "(none)"} -> {link or "(none)"}')
        links[name] = link

    return links, changes


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true', help='only report changes, exit 1 if there are any')
    args = parser.parse_args()

    links, changes = updated_links()
    for change in changes:
        print(change)
    if args.check:
        return 1 if changes else 0
    if changes:
        write_pano_links(links)
        print(f'updated {PANO_LINKS.name}; rerun scripts/csv-to-geojson.py')
    else:
        print(f'{PANO_LINKS.name} is up to date')
    return 0


if __name__ == '__main__':
    sys.exit(main())
