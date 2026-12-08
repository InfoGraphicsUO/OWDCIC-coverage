// side-view sketch of one camera's viewshed for the about modal's data process tab;
// the orange matches the map's shared viewshed fill on the outdoors basemap
const DIAGRAM_MARKUP = `
<svg viewBox="0 100 360 122" role="img" aria-labelledby="viewshed-diagram-title viewshed-diagram-desc">
  <title id="viewshed-diagram-title">Side view of a camera viewshed</title>
  <desc id="viewshed-diagram-desc">A camera on a mast looks across a valley. The near slope and the ridge top are in view. The valley behind the ridge is hidden until the far slope rises back into view, up to the 12 mile limit. Smoke from a fire in the hidden valley rises above the line of sight, where the camera can see it.</desc>

  <defs>
    <linearGradient id="viewshed-diagram-ground" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#4b4947"/>
      <stop offset="1" stop-color="#353433"/>
    </linearGradient>
    <pattern id="viewshed-diagram-hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <line x1="0" y1="0" x2="0" y2="5" stroke="#8a8a8a" stroke-width="1.4"/>
    </pattern>
    <!-- smoke puffs: solid centers with soft edges -->
    <radialGradient id="viewshed-diagram-smoke-dim">
      <stop offset="0" stop-color="#8a847e"/>
      <stop offset=".55" stop-color="#8a847e" stop-opacity=".85"/>
      <stop offset="1" stop-color="#8a847e" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="viewshed-diagram-smoke-lit">
      <stop offset="0" stop-color="#ece8e3"/>
      <stop offset=".55" stop-color="#ece8e3" stop-opacity=".85"/>
      <stop offset="1" stop-color="#ece8e3" stop-opacity="0"/>
    </radialGradient>
    <!-- split along the sight line: smoke above it is what the camera sees -->
    <clipPath id="viewshed-diagram-above-sight">
      <path d="M0,0 H360 V155.3 L0,125.5 Z"/>
    </clipPath>
    <clipPath id="viewshed-diagram-below-sight">
      <path d="M0,250 H360 V155.3 L0,125.5 Z"/>
    </clipPath>
    <g id="viewshed-diagram-plume">
    <circle cx="248" cy="198" r="4"/>
    <circle cx="250.2" cy="188.9" r="5.2"/>
    <circle cx="248.6" cy="179.8" r="6.4"/>
    <circle cx="253.8" cy="170.7" r="7.7"/>
    <circle cx="252.9" cy="161.6" r="8.9"/>
    <circle cx="258.8" cy="152.4" r="10.1"/>
    <circle cx="257.9" cy="143.3" r="11.3"/>
    <circle cx="263.2" cy="134.2" r="12.6"/>
    <circle cx="264.8" cy="125.1" r="13.8"/>
    <circle cx="270" cy="116" r="15"/>
    <circle cx="255" cy="130" r="10"/>
    <circle cx="275" cy="120" r="10"/>
    </g>
  </defs>

  <path d="M0,200 C3.7,198.3 14,193.3 22,190 C30,186.7 40,180.2 48,180 C56,179.8 61.3,184.7 70,187 C78.7,189.3 87.8,198.5 100,194 C112.2,189.5 131.7,170.2 143,160 C149.3,154.3 152.3,151.6 157,147.4 C163,142 169,139.5 175,140 C181.7,140.6 184.7,146.5 189,151 C193.3,155.5 195.7,160.2 201,167 C206.3,173.8 213.7,185.8 221,192 C228.3,198.2 237.3,203.2 245,204 C252.7,204.8 259.3,201.8 267,197 C274.7,192.2 282.7,182.6 291,175 C299.3,167.4 310.4,157.2 316.7,151.7 C323,146.2 325.1,144.4 329,142 C332.9,139.6 334.8,139 340,137.5 C345.2,136 356.7,133.8 360,133 L360,250 L0,250 Z"
        fill="url(#viewshed-diagram-ground)"/>

  <!-- ground between the terrain and the sight line that just clears the ridge -->
  <path d="M175,140 C181.7,140.6 184.7,146.5 189,151 C193.3,155.5 195.7,160.2 201,167 C206.3,173.8 213.7,185.8 221,192 C228.3,198.2 237.3,203.2 245,204 C252.7,204.8 259.3,201.8 267,197 C274.7,192.2 282.7,182.6 291,175 C299.3,167.4 310.4,157.2 316.7,151.7 Z"
        fill="url(#viewshed-diagram-hatch)" opacity="0.85"/>

  <!-- terrain past the 12 mile limit -->
  <path d="M340,137.5 C345.2,136 356.7,133.8 360,133" fill="none" stroke="#777" stroke-width="2" stroke-linecap="round"/>

  <!-- camera post sits behind the ground line and the camera body -->
  <line x1="48" y1="181.5" x2="48" y2="130" stroke="#d9d9d9" stroke-width="2.5"/>

  <!-- hidden ground line sits under the visible ground where they meet -->
  <path d="M175,140 C181.7,140.6 184.7,146.5 189,151 C193.3,155.5 195.7,160.2 201,167 C206.3,173.8 213.7,185.8 221,192 C228.3,198.2 237.3,203.2 245,204 C252.7,204.8 259.3,201.8 267,197 C274.7,192.2 282.7,182.6 291,175 C299.3,167.4 310.4,157.2 316.7,151.7"
            fill="none" stroke="#8a8a8a" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>

  <!-- visible ends are pulled back by the cap radius so the rounded ends finish where the gray line starts -->
  <g fill="none" stroke="#F28D05" stroke-width="5" stroke-linecap="round" stroke-linejoin="round">
    <path d="M0,200 C3.7,198.3 14,193.3 22,190 C30,186.7 40,180.2 48,180 C56,179.8 61.3,184.7 70,187 C78.7,189.3 87.8,198.5 100,194 C112.2,189.5 131.7,170.2 143,160 C149.3,154.3 152.3,151.6 157,147.4 C162.2,142.8 167.3,140.3 172.5,140"/>
    <path d="M318.6,150 C323.5,145.8 325.5,144.1 329,142 C332.2,140 334.1,139.3 337.6,138.2"/>
  </g>

  <!-- smoke from a fire in the hidden valley, dim until it rises above the sight line -->
  <use href="#viewshed-diagram-plume" fill="url(#viewshed-diagram-smoke-dim)" clip-path="url(#viewshed-diagram-below-sight)"/>
  <use href="#viewshed-diagram-plume" fill="url(#viewshed-diagram-smoke-lit)" clip-path="url(#viewshed-diagram-above-sight)"/>
  <path d="M243.5,203.5 C242,199 244,195 246,192 C246,195 247.5,196 248.5,196 C247.5,192 249,188 251.5,186 C251,190 253,193 254,195.5 C255.5,199 254,202 252.5,203.5 Z" fill="#ff5a1f"/>
  <path d="M246.5,203.5 C246,201 247,199 248,197.5 C248.5,199.5 250,200 250.5,198.5 C251.5,200.5 251.5,202.5 250.5,203.5 Z" fill="#ffd23f"/>

  <line x1="54" y1="130" x2="316.7" y2="151.7" stroke="#f8e109" stroke-width="1.4" stroke-dasharray="5 3" stroke-linecap="round"/>

  <line x1="340" y1="118" x2="340" y2="134" stroke="#c8c8c8" stroke-width="1.5" stroke-linecap="round"/>
  <text x="340" y="111" text-anchor="middle" fill="#fff" font-size="11" font-weight="600">12 mi</text>

  <rect x="40" y="124" width="14" height="11" rx="3" fill="#f8e109"/>
  <path d="M53,126.5 L59,124.5 L59,134.5 L53,132.5 Z" fill="#f8e109"
        stroke="#f8e109" stroke-width="1.5" stroke-linejoin="round"/>
  <text x="48" y="113" text-anchor="middle" fill="#fff" font-size="11" font-weight="600">Camera</text>

  <path d="M57,138 h5 v38 h-5" fill="none" stroke="#c8c8c8" stroke-width="1.2"
        stroke-linecap="round" stroke-linejoin="round"/>
  <text x="67" y="161" fill="#fff" font-size="11" font-weight="600">Height</text>

  <text x="175" y="125" text-anchor="middle" fill="#fff" font-size="11" font-weight="600">Ridge blocks the view</text>
</svg>
<ul class="about-modal__diagram-legend">
  <li><span class="about-modal__swatch about-modal__swatch--visible"></span>Visible ground</li>
  <li><span class="about-modal__swatch about-modal__swatch--hidden"></span>Hidden behind terrain</li>
</ul>`;

export function viewshedDiagram() {
  const figure = document.createElement('figure');
  figure.className = 'about-modal__diagram';
  figure.innerHTML = DIAGRAM_MARKUP;
  return figure;
}
