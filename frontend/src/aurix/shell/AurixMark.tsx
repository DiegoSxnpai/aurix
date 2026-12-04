/**
 * The AURIX mark: a light point inside an open orbit. Drawn, not an image, so
 * it stays sharp at any size and takes the accent colour.
 */
export function AurixMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id="ax-mark-core" cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.45" stopColor="#3EE6D9" />
          <stop offset="1" stopColor="#3EE6D9" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="16" cy="16" r="7" fill="url(#ax-mark-core)" />
      <path
        d="M27.82 18.08A12 12 0 1 1 19.8 4.6"
        fill="none"
        stroke="#3EE6D9"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        d="M26.93 9.28A13 4.6 -28 1 1 4.32 21.31"
        fill="none"
        stroke="#8E7BFF"
        strokeWidth="1.4"
        strokeLinecap="round"
        opacity="0.9"
      />
    </svg>
  );
}
