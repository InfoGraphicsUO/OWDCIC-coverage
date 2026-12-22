// the two lists at the bottom of this file decide which filters and map layers the site shows
// edit them, save, and reload the page; nothing else needs to change
// anything left out is only switched off, the code that builds it stays in place

// ---------------------------------------------------------------------------
// EVERYTHING AVAILABLE (reference only, copy lines from here into the lists below)
// ---------------------------------------------------------------------------
//
// FILTER GROUPS
//   'Group name': 'all'                    shows every option in the group
//   'Group name': ['Option', 'Option']     shows only the named options
//   'Group name': 'none'                   removes the group from the filter panel
//   a group left blank ('' or []) is removed the same way, as is one deleted from the list
//   names are written as they appear on the site and ignore upper/lower case
//   groups appear in the filter panel in the order they are listed
//
//   a group can also be put inside a folder that opens and closes in the panel:
//   'Folder name': { 'Group name': 'all', 'Other group': ['Option'] },
//   folders can hold other folders, and a folder with nothing showing is not shown
//   the folder name is free text; to hide a whole folder, delete it or comment it out
//   groups and folders appear in the panel in the order they are first listed
//
//   'State': 'all',
//     // or pick from:
//     // ['Oregon', 'Washington'],
//
//   'County': 'all',
//     // 75 options, see data/source/divisions/county.geojson
//     // a name shared by both states (e.g. 'Columbia') matches both; use the
//     // divisionId instead to pick one, e.g. 'county:41009'
//
//   'State House': 'all',
//     // 109 options, see data/source/divisions/house.geojson
//
//   'US House': 'all',
//     // 16 options, see data/source/divisions/us-house.geojson
//     // district names repeat across states; use the divisionId to pick one, e.g. 'us-house:4101'
//
//   'State Senate': 'all',
//     // 79 options, see data/source/divisions/senate.geojson
//
//   'Utility provider': 'all',
//     // or pick from:
//     // [
//     //   'Avista Utilities',
//     //   'Idaho Power',
//     //   'Pacific Power (PacifiCorp)',
//     //   'Portland General Electric (PGE)',
//     //   'Puget Sound Energy (PSE)',
//     // ],
//
//   'National Forest': 'all',
//     // opens from the 'National Forest' option of 'Federal land' when both are shown,
//     // otherwise it is a group of its own; 'All National Forests' is every forest together
//     // or pick from:
//     // [
//     //   'All National Forests',
//     //   'Columbia River Gorge National Scenic Area',
//     //   'Colville National Forest',
//     //   'Deschutes National Forest',
//     //   'Fremont-Winema National Forest',
//     //   'Gifford Pinchot National Forest',
//     //   'Humboldt-Toiyabe National Forest',
//     //   'Idaho Panhandle National Forests',
//     //   'Klamath National Forest',
//     //   'Malheur National Forest',
//     //   'Modoc National Forest',
//     //   'Mt. Baker-Snoqualmie National Forest',
//     //   'Mt. Hood National Forest',
//     //   'Ochoco National Forest',
//     //   'Okanogan-Wenatchee National Forest',
//     //   'Olympic National Forest',
//     //   'Payette National Forest',
//     //   'Rogue River-Siskiyou National Forests',
//     //   'Siuslaw National Forest',
//     //   'Six Rivers National Forest',
//     //   'Umatilla National Forest',
//     //   'Umpqua National Forest',
//     //   'Wallowa-Whitman National Forest',
//     //   'Willamette National Forest',
//     // ],
//
//   'National Park': 'all',
//     // or pick from:
//     // [
//     //   'Crater Lake National Park',
//     //   "Ebey's Landing National Historical Reserve",
//     //   'Fort Vancouver National Historic Site',
//     //   'John Day Fossil Beds National Monument',
//     //   'Lake Chelan National Recreation Area',
//     //   'Lake Roosevelt National Recreation Area',
//     //   'Lewis and Clark National Historical Park',
//     //   'Mount Rainier National Park',
//     //   'North Cascades National Park',
//     //   'Olympic National Park',
//     //   'Oregon Caves National Monument and Preserve',
//     //   'Ross Lake National Recreation Area',
//     //   'San Juan Island National Historical Park',
//     //   'Whitman Mission National Historic Site',
//     // ],
//
//   'Federal land': 'all',
//     // or pick from:
//     // [
//     //   'Bureau of Land Management',
//     //   'National Forest',
//     //   'National Park Service',
//     //   'Other federal fee manager',
//     //   'U.S. Bureau of Reclamation',
//     //   'U.S. Department of Defense',
//     //   'U.S. Fish and Wildlife Service',
//     //   'US Wildland Fire Service',
//     // ],
//     // 'National Forest' opens the 'National Forest' group when it is shown, otherwise it is
//     // the Forest Service land; 'US Wildland Fire Service' likewise opens its group of units,
//     // otherwise it is the union of the BLM, USFWS, and NPS options;
//     // the panel lists options in the order given here
//
//   'US Wildland Fire Service': 'all',
//     // opens from the 'US Wildland Fire Service' option of 'Federal land' when both are shown,
//     // otherwise it is a group of its own; each unit is the BLM, USFWS, and NPS land inside
//     // its boundary, and 'All USWFS units' is every unit together
//     // or pick from:
//     // [
//     //   'All USWFS units',
//     //   'Blitzen River Unit',
//     //   'Cascade Rivers Unit',
//     //   'Cascadia Unit',
//     //   'Coastal Cascades Unit',
//     //   "Nch'i-Wana Unit",
//     //   'Oregon High Desert Unit',
//     //   'South Central Oregon Unit',
//     //   'Upper Columbia Unit',
//     // ],
//
//   'Tribal land': 'all',
//     // 66 options, see data/source/divisions/tribal-land.geojson
//
//   'ODF protection district': 'all',
//     // or pick from:
//     // [
//     //   'All ODF districts',
//     //   'Central Oregon District',
//     //   'Coos FPA',
//     //   'Douglas FPA',
//     //   'Klamath-Lake District',
//     //   'North Cascade District',
//     //   'Northeast Oregon District',
//     //   'Northwest Oregon District',
//     //   'South Cascade District',
//     //   'Southwest Oregon District',
//     //   'Walker Range FPA',
//     //   'West Oregon District',
//     //   'Western Lane District',
//     // ],
//
//   'RFPA': 'all',
//     // Oregon rangeland fire protection associations; 'All RFPAs' is every association together
//     // or pick from:
//     // [
//     //   'All RFPAs',
//     //   'Ashwood-Antelope RFPA',
//     //   'Bakeoven-Shaniko RFPA',
//     //   'Blue Mountain RFPA',
//     //   'Brothers-Hampton RFPA',
//     //   'Burnt River RFPA',
//     //   'Crane RFPA',
//     //   'Fields-Andrews RFPA',
//     //   'Frenchglen RFPA',
//     //   'Gateway RFPA',
//     //   'Greater Pine Valley RFPA',
//     //   'Grizzly RFPA',
//     //   'High Desert RFPA',
//     //   'Ironside RFPA',
//     //   'Jordan Valley RFPA',
//     //   'Juntura RFPA',
//     //   'Lone Pine RFPA',
//     //   'Lookout Glasgow RFPA',
//     //   'Lower Bridge RFPA',
//     //   'North Harney RFPA',
//     //   'Petersburg RFPA',
//     //   'Post-Paulina RFPA',
//     //   'Silver Creek RFPA',
//     //   'Twickenham RFPA',
//     //   'Vale RFPA',
//     //   'WC Ranches RFPA',
//     //   'Wagontire RFPA',
//     //   'Warner Valley RFPA',
//     //   'Wheeler County Fire and Rescue',
//     // ],
//
//   'WA DNR region': 'all',
//     // Washington Department of Natural Resources regions; 'All WA DNR regions' is every region together
//     // or pick from:
//     // [
//     //   'All WA DNR regions',
//     //   'Northeast Region',
//     //   'Northwest Region',
//     //   'Olympic Region',
//     //   'Pacific Cascade Region',
//     //   'South Puget Sound Region',
//     //   'Southeast Region',
//     // ],
//
//   'Camera': 'all',
//     // cameras come from the live provider feeds, so this group is 'all' or 'none'
//
// MAP LAYERS
//   each key is a subheading in the Layers tab; its layers appear under it in list order
//   a layer left out has no legend row, is never drawn, and does not request its data
//   (camera and viewshed data still load because the filters and results use them)
//
//   'Cameras',
//   'Camera viewsheds',
//   'Standing lookouts',
//   'National forests',
//   'DOI lands',
//   'State lands',
//   'Tribal lands',
//   'Burn probability (QWRA)',
//   'Transmission lines',
//   'Current fires (NIFC)',
//   'Fire history',
//   'Prescribed fires (Watch Duty)',
//
// ---------------------------------------------------------------------------
// WHAT THE SITE SHOWS
// ---------------------------------------------------------------------------

export const VISIBLE_FILTERS = {
  'Federal land': ['National Forest', 'US Wildland Fire Service'],
  'Utility provider': 'all',
  'ODF protection district': 'all',
  'RFPA': 'all',
  'WA DNR region': 'all',
  'Camera': 'all',
  'Government boundaries': {
    'Legislative': {
      'State House': 'all',
      'US House': 'all',
      'State Senate': 'all',
    },
    'Tribal land': 'all',
    'State': 'all',
    'County': 'all',
  },
  // these two open from their options under 'Federal land'
  'National Forest': 'all',
  'US Wildland Fire Service': 'all',
  'National Park': 'none',
};

export const VISIBLE_LAYERS = {
  'Camera data': [
    'Cameras',
    'Camera viewsheds',
  ],
  'Land management': [
    'National forests',
    'DOI lands',
    'State lands',
    'Tribal lands',
  ],
  'Infrastructure': [
    'Transmission lines',
    'Standing lookouts',
  ],
  'Fire data': [
    'Current fires (NIFC)',
    'Fire history',
    'Prescribed fires (Watch Duty)',
    'Burn probability (QWRA)',
  ],
};
