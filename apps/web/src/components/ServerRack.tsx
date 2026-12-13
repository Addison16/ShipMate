import { useId } from "react";

/** Decorative only. The text next to the rack always carries the connection state. */
export function ServerRack({ status }: { status: "setup" | "online" | "warning" | "offline" }) {
  const id = useId();
  const paint = (name: string) => `url(#${id}-${name})`;
  const light = {
    setup: "var(--color-accent-300)",
    online: "#5ee7b6",
    warning: "#fcd34d",
    offline: "#94a3b8",
  }[status];
  return (
    <svg aria-hidden="true" viewBox="0 0 350 214" fill="none" className="w-full overflow-visible">
      <defs>
        <linearGradient id={`${id}-lid`} x1="0" y1="1" x2="1" y2="0">
          <stop stopColor="#7091af" />
          <stop offset="0.45" stopColor="#385775" />
          <stop offset="1" stopColor="#203955" />
        </linearGradient>
        <linearGradient id={`${id}-face`} x1="0" y1="0" x2="1" y2="0.6">
          <stop stopColor="#294563" />
          <stop offset="0.65" stopColor="#122944" />
          <stop offset="1" stopColor="#192e48" />
        </linearGradient>
        <radialGradient id={`${id}-ambient`}>
          <stop stopColor={light} stopOpacity=".19" />
          <stop offset="1" stopColor={light} stopOpacity="0" />
        </radialGradient>
        <pattern id={`${id}-grille`} patternUnits="userSpaceOnUse" width="4" height="4">
          <circle cx="2" cy="2" r="1.3" fill="#020d1f" />
        </pattern>
      </defs>
      <ellipse cx="179" cy="102" rx="200" ry="140" fill={paint("ambient")} />
      <g stroke={light} strokeWidth=".8">
        <path
          opacity=".23"
          d="M125 145 31 196h-47m147-44-74 40v15M96 131H50L0 104m107 50H62l-46-25H-38M271 145l55 15 44-24m-129 44 49 13 39-21h47M266 32l56-30h49M95 42 53 30H23"
        />
        <path opacity=".27" d="M53 134 148 83l168 46-95 51z" transform="translate(0 19)" />
        <path opacity=".58" d="M49 150h34l29-16m161-13 45-24h32M112 57 74 47H44" />
      </g>
      <g fill={light}>
        <circle cx="49" cy="150" r="2.5" />
        <circle cx="44" cy="47" r="2" />
        <circle cx="318" cy="97" r="2" />
      </g>
      <path fill="#06101f" opacity=".64" d="m65 148 87-47 149 41-87 47z" />
      {[66, 33, 0].map((dy) => (
        <g key={dy} transform={`translate(-14 ${dy + 5})`} strokeLinejoin="round">
          <path
            d="m91 50 71-38 136 37-71 38z"
            fill={paint("lid")}
            stroke="#95b3ce"
            strokeWidth=".9"
          />
          <path d="m227 87 71-38v28l-71 38z" fill="#102138" stroke="#486984" />
          <g transform="matrix(1 -.535 0 1 227 87)">
            <rect x="7" y="4" width="57" height="18" rx="2" fill={paint("grille")} />
            <path d="M1 25h67" stroke={light} opacity=".4" />
          </g>
          <g transform="matrix(1 .272 0 1 91 50)">
            <rect width="136" height="28" rx="2" fill={paint("face")} stroke="#7494b0" />
            <path d="M4 1h128" stroke="#afe3fa" opacity=".65" />
            <rect x="6" y="5" width="86" height="18" rx="2" fill="#0a192c" />
            {[8, 29, 50, 71].map((x) => (
              <g key={x}>
                <rect x={x} y="7" width="19" height="14" rx="1.5" fill="#354f68" />
                <rect x={x + 1} y="8" width="17" height="11" rx="1" fill={paint("grille")} />
                <rect x={x + 11} y="16" width="5" height="1.75" rx="0.75" fill={light} />
              </g>
            ))}
            <path
              d="M98 9h17m-17 5h17m-17 5h17"
              strokeWidth="2"
              stroke="#09182b"
              strokeLinecap="round"
            />
            <circle cx="125" cy="14" r="11" fill={paint("ambient")} />
            <circle cx="125" cy="14" r="4" fill="#0b2034" stroke={light} />
            <circle cx="125" cy="14" r="1.7" fill={light} />
          </g>
        </g>
      ))}
      <g transform="matrix(1 .272 -1 .535 162 32)" stroke={light} strokeLinecap="round">
        <rect x="0" y="0" width="89" height="34" rx="4" fill="#142942" opacity=".66" />
        <path d="M9 18h20l5-7 6 16 7-23 6 17 5-7 4 4h17" strokeLinejoin="round" strokeWidth="2.8" />
      </g>
    </svg>
  );
}
