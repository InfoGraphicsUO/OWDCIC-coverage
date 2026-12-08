// side-view sketch of one camera's viewshed for the about modal's data process tab;
// the orange matches the map's shared viewshed fill on the outdoors basemap
const DIAGRAM_MARKUP = `
<svg viewBox="0 100 360 122" role="img" aria-labelledby="viewshed-diagram-title viewshed-diagram-desc">
  <title id="viewshed-diagram-title">Side view of a camera viewshed</title>
  <desc id="viewshed-diagram-desc">A camera on a mast looks across a valley. The near slope and the ridge top are in view. The valley behind the ridge is hidden until the far slope rises back into view, up to the 12 mile limit.</desc>

  <defs>
    <linearGradient id="viewshed-diagram-ground" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#4b4947"/>
      <stop offset="1" stop-color="#353433"/>
    </linearGradient>
    <pattern id="viewshed-diagram-hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <line x1="0" y1="0" x2="0" y2="5" stroke="#8a8a8a" stroke-width="1.4"/>
    </pattern>
  </defs>

  <path d="M0,200 C3.7,198.3 14,193.3 22,190 C30,186.7 40,180.2 48,180 C56,179.8 61.3,184.7 70,187 C78.7,189.3 87.8,198 100,194 C112.2,190 131.7,173.2 143,163 C149.3,157.3 152.3,154.6 157,150.4 C163.2,144.7 169,142.4 175,143 C181.7,143.7 184.7,149 189,153 C193.3,157 195.7,160.5 201,167 C206.3,173.5 213.7,185.8 221,192 C228.3,198.2 237.3,203.2 245,204 C252.7,204.8 259.3,202.5 267,197 C274.7,191.5 284.4,177.6 291,171 C297.6,164.4 300.6,162.7 306.9,157.2 C313.2,151.7 323.5,142.4 329,138 C334.5,133.6 334.8,134 340,130.5 C345.2,127 356.7,119.2 360,117 L360,250 L0,250 Z"
        fill="url(#viewshed-diagram-ground)"/>

  <!-- ground between the terrain and the dotted sight line above it -->
  <path d="M175,143 C181.7,143.7 184.7,149 189,153 C193.3,157 195.7,160.5 201,167 C206.3,173.5 213.7,185.8 221,192 C228.3,198.2 237.3,203.2 245,204 C252.7,204.8 259.3,202.5 267,197 C274.7,191.5 284.4,177.6 291,171 C297.6,164.4 300.6,162.7 306.9,157.2 C307.7,156.5 308.6,155.7 309.5,154.9 L309.5,151.7 L175,139.8 Z"
        fill="url(#viewshed-diagram-hatch)" opacity="0.85"/>

  <!-- terrain past the 12 mile limit -->
  <path d="M340,130.5 C345.2,127 356.7,119.2 360,117" fill="none" stroke="#777" stroke-width="2" stroke-linecap="round"/>

  <!-- camera post sits behind the ground line and the camera body -->
  <line x1="48" y1="181.5" x2="48" y2="130" stroke="#d9d9d9" stroke-width="2.5"/>

  <!-- hidden ground line sits under the visible ground where they meet -->
  <path d="M175,143 C181.7,143.7 184.7,149 189,153 C193.3,157 195.7,160.5 201,167 C206.3,173.5 213.7,185.8 221,192 C228.3,198.2 237.3,203.2 245,204 C252.7,204.8 259.3,202.5 267,197 C274.7,191.5 284.4,177.6 291,171 C297.6,164.4 300.6,162.7 306.9,157.2 C307.7,156.5 308.6,155.7 309.5,154.9"
            fill="none" stroke="#8a8a8a" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>

  <!-- sight lines start at the camera lens and sit under the visible ground where they touch it -->
  <!-- solid: the camera's reach to the ground at the 12 mile limit -->
  <line x1="59" y1="129.5" x2="338.3" y2="130.8" stroke="#f8e109" stroke-width="1.4" stroke-linecap="round"/>
  <!-- dotted: the sight line that grazes the ridge and lands where the far slope comes back into view;
       shifted up by half the ground stroke so it rests on top of the crest -->
  <line x1="59" y1="129.5" x2="309.5" y2="151.7" stroke="#f8e109" stroke-width="1.4" stroke-dasharray="5 3" stroke-linecap="round"/>

  <!-- visible ends are pulled back by the cap radius so the rounded ends finish where the gray line starts -->
  <g fill="none" stroke="#F28D05" stroke-width="5" stroke-linecap="round" stroke-linejoin="round">
    <path d="M0,200 C3.7,198.3 14,193.3 22,190 C30,186.7 40,180.2 48,180 C56,179.8 61.3,184.7 70,187 C78.7,189.3 87.8,198 100,194 C112.2,190 131.7,173.2 143,163 C149.3,157.3 152.3,154.6 157,150.4 C162.3,145.5 167.4,143.1 172.5,142.9"/>
    <path d="M311.4,153.2 C317.4,148 324.7,141.5 329,138 C333.6,134.3 334.6,134 337.9,131.9"/>
  </g>


  <line x1="340" y1="116" x2="340" y2="125" stroke="#c8c8c8" stroke-width="1.5" stroke-linecap="round"/>
  <text x="340" y="111" text-anchor="middle" fill="#fff" font-size="11" font-weight="600">12 mi</text>

  <rect x="40" y="124" width="14" height="11" rx="3" fill="#f8e109"/>
  <path d="M53,126.5 L59,124.5 L59,134.5 L53,132.5 Z" fill="#f8e109"
        stroke="#f8e109" stroke-width="1.5" stroke-linejoin="round"/>
  <text x="48" y="113" text-anchor="middle" fill="#fff" font-size="11" font-weight="600">Camera</text>

  <path d="M57,138 h5 v38 h-5" fill="none" stroke="#c8c8c8" stroke-width="1.2"
        stroke-linecap="round" stroke-linejoin="round"/>
  <text x="67" y="161" fill="#fff" font-size="11" font-weight="600">Height</text>

  <text x="175" y="120" text-anchor="middle" fill="#fff" font-size="11" font-weight="600">Ridge blocks the view</text>
  <text x="252" y="176" text-anchor="middle" fill="#e6e6e6" font-size="11" font-weight="600"
        stroke="#2f2e2e" stroke-width="3" paint-order="stroke">Hidden</text>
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
