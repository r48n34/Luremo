export function HeroAtmosphere() {
  return (
    <div className="hero-atmosphere" aria-hidden="true">
      <svg
        viewBox="0 0 1200 680"
        fill="none"
        preserveAspectRatio="xMidYMax slice"
        className="hero-atmosphere-svg"
      >
        <defs>
          <radialGradient id="heroGlowCore" cx="50%" cy="62%" r="44%">
            <stop offset="0%" stopColor="#6b84f7" stopOpacity="0.24" />
            <stop offset="42%" stopColor="#d8dce8" stopOpacity="0.1" />
            <stop offset="76%" stopColor="#09090b" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="petalLeft" cx="42%" cy="56%" r="58%">
            <stop offset="0%" stopColor="#edeff5" stopOpacity="0.46" />
            <stop offset="48%" stopColor="#8d96ad" stopOpacity="0.2" />
            <stop offset="100%" stopColor="#09090b" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="petalRight" cx="58%" cy="52%" r="56%">
            <stop offset="0%" stopColor="#dfe4f2" stopOpacity="0.4" />
            <stop offset="50%" stopColor="#6b7aa8" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#09090b" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="petalTop" cx="50%" cy="38%" r="50%">
            <stop offset="0%" stopColor="#f5f6fa" stopOpacity="0.34" />
            <stop offset="52%" stopColor="#9aa3ba" stopOpacity="0.12" />
            <stop offset="100%" stopColor="#09090b" stopOpacity="0" />
          </radialGradient>
          <filter id="softPetal" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="22" />
          </filter>
          <radialGradient id="heroVignette" cx="50%" cy="58%" r="56%">
            <stop offset="50%" stopColor="#09090b" stopOpacity="0" />
            <stop offset="100%" stopColor="#09090b" stopOpacity="1" />
          </radialGradient>
          <filter id="heroDither">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.78"
              numOctaves="2"
              stitchTiles="stitch"
            />
            <feColorMatrix type="saturate" values="0" />
          </filter>
        </defs>

        <rect width="1200" height="680" fill="url(#heroGlowCore)" />

        <g filter="url(#softPetal)" opacity="0.88">
          <ellipse
            cx="455"
            cy="465"
            rx="220"
            ry="155"
            transform="rotate(-24 455 465)"
            fill="url(#petalLeft)"
          />
          <ellipse
            cx="745"
            cy="455"
            rx="230"
            ry="150"
            transform="rotate(22 745 455)"
            fill="url(#petalRight)"
          />
          <ellipse cx="600" cy="365" rx="195" ry="165" fill="url(#petalTop)" />
          <path
            d="M340 530 C410 360 540 315 600 410 C665 305 800 355 865 535 C740 590 465 595 340 530 Z"
            fill="#d6dae6"
            fillOpacity="0.14"
          />
          <ellipse cx="600" cy="520" rx="280" ry="110" fill="#2f6bff" fillOpacity="0.12" />
        </g>

        <rect width="1200" height="680" fill="url(#heroVignette)" />
        <rect
          width="1200"
          height="680"
          filter="url(#heroDither)"
          opacity="0.032"
          style={{ mixBlendMode: 'soft-light' }}
        />
      </svg>
    </div>
  );
}

export function LandscapeBackdrop() {
  return (
    <svg
      viewBox="0 0 800 500"
      fill="none"
      preserveAspectRatio="xMidYMid slice"
      className="tile-backdrop-svg"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="duskSky" x1="0" y1="0" x2="0" y2="500" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#262b38" />
          <stop offset="44%" stopColor="#323846" />
          <stop offset="68%" stopColor="#3d3f47" />
          <stop offset="100%" stopColor="#1b1d24" />
        </linearGradient>
        <radialGradient id="mistGlow" cx="62%" cy="54%" r="48%">
          <stop offset="0%" stopColor="#9aa3b2" stopOpacity="0.28" />
          <stop offset="60%" stopColor="#5a6170" stopOpacity="0.08" />
          <stop offset="100%" stopColor="#262b38" stopOpacity="0" />
        </radialGradient>
        <linearGradient
          id="farRidge"
          x1="0"
          y1="220"
          x2="800"
          y2="360"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#212530" />
          <stop offset="55%" stopColor="#2b303c" />
          <stop offset="100%" stopColor="#1d2028" />
        </linearGradient>
        <linearGradient
          id="nearSlope"
          x1="80"
          y1="280"
          x2="800"
          y2="500"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#191b22" />
          <stop offset="65%" stopColor="#2a282c" />
          <stop offset="100%" stopColor="#15161b" />
        </linearGradient>
        <filter id="painterlyBlur" x="-10%" y="-10%" width="120%" height="120%">
          <feGaussianBlur stdDeviation="8" />
        </filter>
      </defs>

      <rect width="800" height="500" fill="url(#duskSky)" />
      <rect width="800" height="500" fill="url(#mistGlow)" />

      <g filter="url(#painterlyBlur)">
        <path
          d="M0 305 Q140 265 290 292 T590 250 Q710 232 800 262 L800 500 L0 500 Z"
          fill="url(#farRidge)"
          opacity="0.9"
        />
        <ellipse cx="480" cy="312" rx="340" ry="38" fill="#8b95a6" opacity="0.16" />
        <path
          d="M0 365 Q185 350 385 368 Q620 330 800 280 L800 500 L0 500 Z"
          fill="url(#nearSlope)"
          opacity="0.94"
        />
        <path
          d="M0 398 Q260 390 520 404 Q680 412 800 392 L800 500 L0 500 Z"
          fill="#121318"
          opacity="0.72"
        />
      </g>
      <rect width="800" height="500" fill="rgba(9,9,11,0.2)" />
    </svg>
  );
}

// Simplified continent rectangles/polygons (normalized 0..56 cols, 0..28 rows)
// so the dotted world map reads unmistakably as Earth without shipping a heavy geo library.
const WORLD_REGIONS: [number, number, number, number][] = [
  // North America
  [4, 4, 15, 7],
  [6, 7, 16, 11],
  [8, 11, 13, 14],
  // Greenland
  [18, 2, 23, 5],
  // Central & South America
  [12, 14, 15, 16],
  [13, 16, 19, 20],
  [14, 20, 18, 23],
  [15, 23, 17, 26],
  // Europe
  [25, 5, 32, 9],
  [24, 9, 31, 11],
  // Africa
  [24, 12, 33, 16],
  [26, 16, 33, 21],
  [28, 21, 31, 24],
  // Asia
  [33, 4, 49, 8],
  [32, 8, 48, 12],
  [34, 12, 46, 15],
  [38, 15, 44, 17],
  // Japan / SE Asia islands
  [47, 10, 50, 12],
  [44, 17, 48, 19],
  // Australia
  [44, 20, 51, 24],
];

function isLand(col: number, row: number): boolean {
  for (const [x1, y1, x2, y2] of WORLD_REGIONS) {
    if (col >= x1 && col <= x2 && row >= y1 && row <= y2) {
      // Softly trim corners so silhouettes feel organic instead of blocky
      const onCorner = (col === x1 || col === x2) && (row === y1 || row === y2);
      if (!onCorner) return true;
    }
  }
  return false;
}

const WORLD_DOTS: { x: number; y: number }[] = [];
for (let row = 0; row < 28; row += 1) {
  for (let col = 0; col < 54; col += 1) {
    if (isLand(col, row)) {
      WORLD_DOTS.push({ x: 18 + col * 8.4, y: 80 + row * 8.4 });
    }
  }
}

export function TwilightMapBackdrop() {
  return (
    <svg
      viewBox="0 0 480 420"
      fill="none"
      preserveAspectRatio="xMidYMid slice"
      className="tile-backdrop-svg"
      aria-hidden="true"
    >
      <defs>
        <linearGradient
          id="twilightBg"
          x1="0"
          y1="0"
          x2="0"
          y2="420"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#1e2026" />
          <stop offset="65%" stopColor="#25262e" />
          <stop offset="100%" stopColor="#352f38" />
        </linearGradient>
        <radialGradient id="twilightHorizon" cx="50%" cy="100%" r="60%">
          <stop offset="0%" stopColor="#695358" stopOpacity="0.45" />
          <stop offset="55%" stopColor="#2e2d35" stopOpacity="0.1" />
          <stop offset="100%" stopColor="#1e2026" stopOpacity="0" />
        </radialGradient>
        <filter id="nodeGlow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="4" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      <rect width="480" height="420" fill="url(#twilightBg)" />
      <rect width="480" height="420" fill="url(#twilightHorizon)" />

      {/* Dotted world grid */}
      <g fill="rgba(235, 238, 246, 0.34)">
        {WORLD_DOTS.map((dot, idx) => (
          <circle key={idx} cx={dot.x} cy={dot.y} r="1.55" />
        ))}
      </g>

      {/* Subtle sync arcs connecting local devices to private GitHub repo */}
      <path
        d="M122 172 Q210 112 276 156"
        stroke="rgba(142, 168, 255, 0.45)"
        strokeWidth="1.25"
        strokeDasharray="3 4"
        fill="none"
      />
      <path
        d="M276 156 Q340 120 392 164"
        stroke="rgba(142, 168, 255, 0.45)"
        strokeWidth="1.25"
        strokeDasharray="3 4"
        fill="none"
      />

      {/* Device nodes */}
      <g filter="url(#nodeGlow)">
        <circle cx="122" cy="172" r="5" fill="#8ea8ff" />
        <circle cx="276" cy="156" r="6" fill="#f5f5f7" />
        <circle cx="392" cy="164" r="5" fill="#8ea8ff" />
      </g>
      <circle cx="122" cy="172" r="11" stroke="rgba(142,168,255,0.4)" strokeWidth="1" fill="none" />
      <circle cx="276" cy="156" r="14" stroke="rgba(255,255,255,0.3)" strokeWidth="1" fill="none" />
      <circle cx="392" cy="164" r="11" stroke="rgba(142,168,255,0.4)" strokeWidth="1" fill="none" />
    </svg>
  );
}

export function CtaWireframe() {
  return (
    <svg viewBox="0 0 460 280" fill="none" className="cta-wireframe-svg" aria-hidden="true">
      <defs>
        <pattern
          id="ctaHatch"
          width="8"
          height="8"
          patternTransform="rotate(45 0 0)"
          patternUnits="userSpaceOnUse"
        >
          <line x1="0" y1="0" x2="0" y2="8" stroke="rgba(255,255,255,0.08)" strokeWidth="1" />
        </pattern>
      </defs>

      <rect
        x="24"
        y="46"
        width="260"
        height="250"
        rx="14"
        stroke="rgba(255,255,255,0.08)"
        strokeWidth="1"
        fill="rgba(255,255,255,0.012)"
      />
      <circle cx="44" cy="64" r="3" fill="rgba(255,255,255,0.1)" />
      <circle cx="56" cy="64" r="3" fill="rgba(255,255,255,0.1)" />
      <circle cx="68" cy="64" r="3" fill="rgba(255,255,255,0.1)" />

      <rect
        x="198"
        y="24"
        width="28"
        height="270"
        fill="url(#ctaHatch)"
        stroke="rgba(255,255,255,0.06)"
        strokeWidth="1"
      />

      <rect
        x="226"
        y="20"
        width="260"
        height="280"
        rx="16"
        stroke="rgba(255,255,255,0.12)"
        strokeWidth="1"
        fill="#0c0c10"
      />
      <line x1="252" y1="62" x2="364" y2="62" stroke="rgba(255,255,255,0.07)" strokeWidth="1.5" />
      <line x1="252" y1="84" x2="412" y2="84" stroke="rgba(255,255,255,0.05)" strokeWidth="1.5" />
      <line x1="252" y1="106" x2="390" y2="106" stroke="rgba(255,255,255,0.05)" strokeWidth="1.5" />
    </svg>
  );
}
