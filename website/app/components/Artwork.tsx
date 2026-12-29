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

/** Architectural wireframe outlining Luremo's real 3-zone desktop shell. */
export function CtaWireframe() {
  return (
    <svg viewBox="0 0 460 280" fill="none" className="cta-wireframe-svg" aria-hidden="true">
      {/* Main window outline */}
      <rect
        x="24"
        y="26"
        width="430"
        height="258"
        rx="14"
        stroke="var(--border-strong)"
        strokeWidth="1"
        fill="var(--surface-subtle-tint)"
      />
      {/* Top command bar */}
      <line x1="24" y1="58" x2="454" y2="58" stroke="var(--border-subtle)" strokeWidth="1" />
      <rect x="40" y="36" width="14" height="14" rx="4" fill="var(--border-strong)" />
      <rect
        x="154"
        y="34"
        width="170"
        height="18"
        rx="5"
        stroke="var(--border-strong)"
        strokeWidth="1"
        fill="var(--surface-1)"
      />
      <line x1="406" y1="43" x2="414" y2="43" stroke="var(--border-strong)" strokeWidth="1.2" />
      <rect x="422" y="39" width="7" height="7" stroke="var(--border-strong)" strokeWidth="1" />
      <path d="M437 39 L444 46 M444 39 L437 46" stroke="var(--border-strong)" strokeWidth="1.1" />

      {/* Left activity ribbon */}
      <line x1="58" y1="58" x2="58" y2="258" stroke="var(--border-subtle)" strokeWidth="1" />
      <rect x="34" y="72" width="14" height="14" rx="3.5" fill="var(--accent)" fillOpacity="0.4" />
      <rect x="35" y="96" width="12" height="12" rx="3" stroke="var(--border-strong)" />
      <rect x="35" y="118" width="12" height="12" rx="3" stroke="var(--border-strong)" />
      <rect x="35" y="140" width="12" height="12" rx="3" stroke="var(--border-strong)" />
      <circle cx="41" cy="236" r="5" stroke="var(--border-strong)" />

      {/* Vault sidebar */}
      <line x1="154" y1="58" x2="154" y2="258" stroke="var(--border-subtle)" strokeWidth="1" />
      <line x1="72" y1="80" x2="132" y2="80" stroke="var(--border-strong)" strokeWidth="1.4" />
      <line x1="72" y1="100" x2="122" y2="100" stroke="var(--border-subtle)" strokeWidth="1.4" />
      <line x1="72" y1="118" x2="138" y2="118" stroke="var(--border-subtle)" strokeWidth="1.4" />
      <line x1="72" y1="136" x2="116" y2="136" stroke="var(--border-subtle)" strokeWidth="1.4" />

      {/* Split editor panes */}
      <line x1="154" y1="84" x2="454" y2="84" stroke="var(--border-subtle)" strokeWidth="1" />
      <line x1="304" y1="84" x2="304" y2="258" stroke="var(--border-subtle)" strokeWidth="1" />
      <line
        x1="176"
        y1="108"
        x2="258"
        y2="108"
        stroke="var(--accent-text)"
        strokeWidth="1.6"
        strokeOpacity="0.65"
      />
      <line x1="176" y1="128" x2="278" y2="128" stroke="var(--border-subtle)" strokeWidth="1.5" />
      <line x1="176" y1="146" x2="246" y2="146" stroke="var(--border-subtle)" strokeWidth="1.5" />
      <line x1="324" y1="108" x2="412" y2="108" stroke="var(--border-strong)" strokeWidth="2" />
      <line x1="324" y1="128" x2="430" y2="128" stroke="var(--border-subtle)" strokeWidth="1.5" />
      <rect
        x="324"
        y="146"
        width="106"
        height="30"
        rx="6"
        stroke="var(--border-subtle)"
        fill="var(--surface-1)"
      />

      {/* Bottom status bar */}
      <line x1="24" y1="258" x2="454" y2="258" stroke="var(--border-subtle)" strokeWidth="1" />
      <line
        x1="40"
        y1="270"
        x2="150"
        y2="270"
        stroke="var(--border-subtle)"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <circle cx="404" cy="270" r="3" fill="#22c55e" fillOpacity="0.7" />
      <line
        x1="412"
        y1="270"
        x2="438"
        y2="270"
        stroke="var(--border-strong)"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}
