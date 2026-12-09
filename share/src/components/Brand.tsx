import { useId } from "react";

export function Brand({ compact = false }: { compact?: boolean }) {
  const gradientId = `share-brand-${useId().replace(/:/g, "")}`;
  return (
    <span className="brand">
      <svg
        className="brand-mark"
        width="28"
        height="28"
        viewBox="0 0 32 32"
        fill="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={gradientId} x1="4" y1="4" x2="28" y2="28">
            <stop offset="0" stopColor="#9327FF" />
            <stop offset="1" stopColor="#00B5FF" />
          </linearGradient>
        </defs>
        <rect x="2" y="2" width="28" height="28" rx="9" fill={`url(#${gradientId})`} />
        <path
          d="M10 21V11h4.2c2.3 0 3.8 1.2 3.8 3.1 0 1.4-.8 2.4-2 2.8 1.5.4 2.5 1.5 2.5 3.1 0 2.1-1.6 3.4-4.1 3.4H10Z"
          fill="white"
        />
        <circle cx="22.5" cy="21.2" r="2.2" fill="white" fillOpacity="0.85" />
      </svg>
      {compact ? null : <span className="brand-name">SourisBoard</span>}
    </span>
  );
}
