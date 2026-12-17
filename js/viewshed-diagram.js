// side-view sketch of one camera's viewshed for the about modal's data process tab;
// the orange matches the map's shared viewshed fill on the outdoors basemap
const DIAGRAM_MARKUP = `
<svg viewBox="0 100 360 144" role="img" aria-labelledby="viewshed-diagram-title viewshed-diagram-desc">
  <title id="viewshed-diagram-title">Side view of a camera viewshed</title>
  <desc id="viewshed-diagram-desc">A camera on a mast looks across a valley. The near slope and the ridge top are in view. The valley behind the ridge is hidden until the far slope rises back into view, up to the 12 mile distance the viewshed is modeled to.</desc>

  <defs>
    <linearGradient id="viewshed-diagram-ground" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#4b4947"/>
      <stop offset="1" stop-color="#353433"/>
    </linearGradient>
    <!-- guides for the ground labels, running parallel to the terrain just under the ground line -->
    <path id="viewshed-diagram-visible-guide" d="M50.3,194.8 C77.4,209.3 110.9,216.9 134.0,189.8"/>
    <path id="viewshed-diagram-hidden-guide" d="M203.3,183.7 C224.5,208.0 261.8,204.7 286.0,186.7"/>
  </defs>

  <path d="M0,200 C3.7,198.3 14,193.3 22,190 C30,186.7 40,180.2 48,180 C56,179.8 61.3,184.7 70,187 C78.7,189.3 87.8,198 100,194 C112.2,190 131.7,173.2 143,163 C149.3,157.3 152.3,154.6 157,150.4 C163.2,144.7 169,142.4 175,143 C190,144.3 197,160 210,174 C220,184.8 231,190 244,190 C262,190 288,173.8 309.5,154.9 C316.5,148.8 324,142 329,138 C334.5,133.6 334.8,134 340,130.5 C345.2,127 356.7,119.2 360,117 L360,250 L0,250 Z"
        fill="url(#viewshed-diagram-ground)"/>

  <!-- terrain past the 12 mile limit -->
  <path d="M340,130.5 C345.2,127 356.7,119.2 360,117" fill="none" stroke="#777" stroke-width="2" stroke-linecap="round"/>

  <!-- camera post sits behind the ground line and the camera body -->
  <line x1="48" y1="181.5" x2="48" y2="130" stroke="#d9d9d9" stroke-width="2.5"/>

  <!-- hidden ground line sits under the visible ground where they meet -->
  <path d="M175,143 C190,144.3 197,160 210,174 C220,184.8 231,190 244,190 C262,190 288,173.8 309.5,154.9"
            fill="none" stroke="#8a8a8a" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>

  <!-- the sight line starts at the camera lens, grazes the ridge, and lands where the far slope comes back into view;
       it sits under the visible ground where they touch, shifted up by half the ground stroke so it rests on top of the crest -->
  <line x1="59" y1="129.5" x2="309.5" y2="151.7" stroke="#f8e109" stroke-width="1.4" stroke-dasharray="5 3" stroke-linecap="round"/>

  <!-- visible ends are pulled back by the cap radius so the rounded ends finish where the gray line starts -->
  <g fill="none" stroke="#F28D05" stroke-width="5" stroke-linecap="round" stroke-linejoin="round">
    <path d="M0,200 C3.7,198.3 14,193.3 22,190 C30,186.7 40,180.2 48,180 C56,179.8 61.3,184.7 70,187 C78.7,189.3 87.8,198 100,194 C112.2,190 131.7,173.2 143,163 C149.3,157.3 152.3,154.6 157,150.4 C162.3,145.5 167.4,143.1 172.5,142.9"/>
    <path d="M311.4,153.2 C317.4,148 324.7,141.5 329,138 C333.6,134.3 334.6,134 337.9,131.9"/>
  </g>

  <!-- modeled distance: spans from the camera to the 12 mile limit, dimmer than the other labels so it stays secondary -->
  <path d="M48,231 v8 M48,235 H340 M340,231 v8" fill="none" stroke="#8a8a8a" stroke-width="1.2" stroke-linecap="round"/>
  <text x="194" y="229" text-anchor="middle" fill="#b8b8b8" font-size="9" font-weight="500">Modeled viewshed distance: 12 mi</text>

  <rect x="40" y="124" width="14" height="11" rx="3" fill="#f8e109"/>
  <path d="M53,126.5 L59,124.5 L59,134.5 L53,132.5 Z" fill="#f8e109"
        stroke="#f8e109" stroke-width="1.5" stroke-linejoin="round"/>
  <text x="48" y="113" text-anchor="middle" fill="#fff" font-size="11" font-weight="600">Camera</text>

  <path d="M57,138 h5 v38 h-5" fill="none" stroke="#c8c8c8" stroke-width="1.2"
        stroke-linecap="round" stroke-linejoin="round"/>
  <text x="67" y="161" fill="#fff" font-size="11" font-weight="600">Height</text>

  <text x="175" y="126" text-anchor="middle" fill="#fff" font-size="11" font-weight="600">Ridge blocks the view</text>

  <!-- ground labels follow the terrain and match the color of the ground line they describe -->
  <g font-size="10" font-weight="600" text-anchor="middle">
    <text fill="#F28D05"><textPath href="#viewshed-diagram-visible-guide" startOffset="50%">Visible ground</textPath></text>
    <text fill="#c8c8c8"><textPath href="#viewshed-diagram-hidden-guide" startOffset="50%">Hidden ground</textPath></text>
  </g>
</svg>`;

export function viewshedDiagram() {
  const figure = document.createElement('figure');
  figure.className = 'about-modal__diagram';
  figure.innerHTML = DIAGRAM_MARKUP;
  return figure;
}
