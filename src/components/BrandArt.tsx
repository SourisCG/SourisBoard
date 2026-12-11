import { useId } from "react";
import { cx } from "@/lib/cx";
import styles from "./BrandArt.module.css";

export interface BrandArtProps {
  size?: "sm" | "md" | "lg";
  className?: string;
}

export function BrandArt({ size = "md", className }: BrandArtProps) {
  const baseId = useId().replace(/:/g, "");
  const brandId = `brand-${baseId}`;
  const softId = `soft-${baseId}`;
  const glowId = `glow-${baseId}`;
  const filterId = `filter-${baseId}`;

  return (
    <svg
      viewBox="0 0 180 128"
      className={cx(styles.art, styles[size], className)}
      role="presentation"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={brandId} x1="24" y1="20" x2="156" y2="112">
          <stop offset="0" style={{ stopColor: "var(--violet-500)" }} />
          <stop offset="0.52" style={{ stopColor: "var(--violet-400)" }} />
          <stop offset="1" style={{ stopColor: "var(--cyan-500)" }} />
        </linearGradient>
        <linearGradient id={softId} x1="30" y1="24" x2="150" y2="108">
          <stop offset="0" style={{ stopColor: "var(--action-soft)" }} />
          <stop offset="1" style={{ stopColor: "var(--accent-secondary-soft)" }} />
        </linearGradient>
        <radialGradient id={glowId} cx="50%" cy="50%" r="50%">
          <stop offset="0" style={{ stopColor: "var(--violet-400)", stopOpacity: 0.32 }} />
          <stop offset="1" style={{ stopColor: "var(--violet-400)", stopOpacity: 0 }} />
        </radialGradient>
        <filter id={filterId} x="-30%" y="-30%" width="160%" height="160%">
          <feDropShadow
            dx="0"
            dy="7"
            stdDeviation="8"
            floodColor="var(--violet-700)"
            floodOpacity="0.16"
          />
        </filter>
      </defs>

      <ellipse cx="92" cy="70" rx="76" ry="46" fill={`url(#${glowId})`} />

      <g filter={`url(#${filterId})`}>
        <rect
          x="42"
          y="28"
          width="96"
          height="70"
          rx="14"
          fill={`url(#${softId})`}
          stroke="var(--border-subtle)"
        />
        <rect
          x="52"
          y="38"
          width="76"
          height="50"
          rx="10"
          fill="var(--bg-surface)"
          stroke="var(--border-subtle)"
        />
        <path
          d="M64 53h32M64 62h42M64 71h24"
          stroke="var(--action)"
          strokeWidth="3"
          strokeLinecap="round"
          opacity="0.5"
        />
        <circle cx="118" cy="76" r="6" fill={`url(#${brandId})`} />
      </g>

      <g transform="rotate(-7 78 48)" filter={`url(#${filterId})`}>
        <rect
          x="16"
          y="34"
          width="54"
          height="42"
          rx="9"
          fill="var(--bg-surface)"
          stroke="var(--border-subtle)"
        />
        <path
          d="M26 48h26M26 56h18M26 64h22"
          stroke="var(--text-tertiary)"
          strokeWidth="2.5"
          strokeLinecap="round"
          opacity="0.55"
        />
        <circle cx="60" cy="42" r="4" fill="var(--accent-secondary)" />
      </g>

      <g transform="rotate(8 134 62)" filter={`url(#${filterId})`}>
        <rect
          x="116"
          y="46"
          width="48"
          height="40"
          rx="9"
          fill="var(--bg-surface)"
          stroke="var(--border-subtle)"
        />
        <path
          d="M126 62c4-6 8 5 12-1s8 4 12-2"
          fill="none"
          stroke="var(--accent-secondary)"
          strokeWidth="2.6"
          strokeLinecap="round"
        />
        <path
          d="M126 72h20"
          stroke="var(--border-strong)"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
      </g>

      <path
        d="M96 84l5 21 4.4-8.2 9 2.3-18.4-15.1Z"
        fill="var(--text-primary)"
        stroke="var(--bg-surface)"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      <circle cx="118" cy="106" r="4" fill="var(--accent-secondary)" opacity="0.9" />
      <circle cx="132" cy="96" r="2.4" fill="var(--violet-400)" opacity="0.8" />
    </svg>
  );
}
