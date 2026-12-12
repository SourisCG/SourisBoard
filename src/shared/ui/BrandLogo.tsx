export interface BrandLogoProps {
  size?: number;
  className?: string;
}

export function BrandLogo({ size = 18, className }: BrandLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 128 128"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <rect x="8" y="12" width="112" height="98" rx="18" fill="#44475A" />
      <rect x="16" y="20" width="96" height="82" rx="11" fill="#282A36" />
      <rect x="26" y="106" width="76" height="10" rx="5" fill="#6272A4" />
      <rect x="34" y="103" width="18" height="5" rx="2.5" fill="#F8F8F2" />
      <rect x="56" y="103" width="14" height="5" rx="2.5" fill="#FF79C6" />

      <path
        d="M 32 76 C 42 46, 62 76, 78 44"
        stroke="#BD93F9"
        strokeWidth="7.5"
        strokeLinecap="round"
      />
      <circle cx="32" cy="76" r="7.5" fill="#8BE9FD" />
      <circle cx="55" cy="60" r="6" fill="#50FA7B" />
      <circle cx="78" cy="44" r="7.5" fill="#FF79C6" />

      <path
        d="M 46 31 L 48.5 36.5 L 54 39 L 48.5 41.5 L 46 47 L 43.5 41.5 L 38 39 L 43.5 36.5 Z"
        fill="#F1FA8C"
      />

      <g transform="translate(83 41) rotate(-38)">
        <rect x="-2" y="-7.5" width="36" height="15" rx="4" fill="#F8F8F2" />
        <polygon points="-2,-6.5 -10,0 -2,6.5" fill="#F8F8F2" />
        <rect x="12" y="-7.5" width="16" height="15" rx="1.5" fill="#FF79C6" />
        <rect x="28" y="-7.5" width="6" height="15" rx="2" fill="#BD93F9" />
      </g>
    </svg>
  );
}
