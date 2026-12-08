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

  <path d="M0,200 L30,185 L48,180 L70,188 L100,195 L130,180 L160,150 L175,140 L195,160 L220,195 L245,205 L270,195 L300,165 L330,140 L360,135 L360,250 L0,250 Z"
        fill="url(#viewshed-diagram-ground)"/>

  <!-- ground between the terrain and the sight line that just clears the ridge -->
  <path d="M175,140 L316.7,151.1 L300,165 L270,195 L245,205 L220,195 L195,160 Z"
        fill="url(#viewshed-diagram-hatch)" opacity="0.85"/>

  <!-- terrain past the 12 mile limit -->
  <polyline points="340,138.3 360,135" fill="none" stroke="#777" stroke-width="2"/>

  <g fill="none" stroke="#F28D05" stroke-width="5" stroke-linecap="round" stroke-linejoin="round">
    <polyline points="0,200 30,185 48,180 70,188 100,195 130,180 160,150 175,140"/>
    <polyline points="316.7,151.1 330,140 340,138.3"/>
  </g>
  <polyline points="175,140 195,160 220,195 245,205 270,195 300,165 316.7,151.1"
            fill="none" stroke="#8a8a8a" stroke-width="2" stroke-linejoin="round"/>

  <line x1="54" y1="130" x2="316.7" y2="151.1" stroke="#f8e109" stroke-width="1.4" stroke-dasharray="5 3"/>

  <line x1="340" y1="118" x2="340" y2="136" stroke="#c8c8c8" stroke-width="1.5"/>
  <text x="340" y="111" text-anchor="middle" fill="#c8c8c8" font-size="11" font-weight="600">12 mi</text>

  <line x1="48" y1="180" x2="48" y2="136" stroke="#d9d9d9" stroke-width="2.5"/>
  <rect x="40" y="124" width="14" height="11" rx="2" fill="#f8e109"/>
  <path d="M54,126.5 L59,124.5 L59,134.5 L54,132.5 Z" fill="#f8e109"/>
  <text x="48" y="113" text-anchor="middle" fill="#fff" font-size="11" font-weight="600">Camera</text>

  <path d="M57,138 h5 v42 h-5" fill="none" stroke="#c8c8c8" stroke-width="1.2"/>
  <text x="67" y="163" fill="#c8c8c8" font-size="11" font-weight="600">height</text>

  <text x="175" y="125" text-anchor="middle" fill="#fff" font-size="11" font-weight="600">Ridge blocks the view</text>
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
