import { useId } from "react";
import styles from "./Logo.module.css";

export function Logo({ size = 24 }: { size?: number }) {
  const baseId = useId().replace(/:/g, "");
  const gradientId = `logo-${baseId}`;
  const shineId = `shine-${baseId}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={styles.logo}
    >
      <defs>
        <linearGradient id={gradientId} x1="3" y1="3" x2="29" y2="29">
          <stop offset="0" style={{ stopColor: "var(--violet-500)" }} />
          <stop offset="0.52" style={{ stopColor: "var(--violet-400)" }} />
          <stop offset="1" style={{ stopColor: "var(--cyan-500)" }} />
        </linearGradient>
        <linearGradient id={shineId} x1="8" y1="4" x2="24" y2="18">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.42" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="28" height="28" rx="9" fill={`url(#${gradientId})`} />
      <rect
        x="2.6"
        y="2.6"
        width="26.8"
        height="26.8"
        rx="8.4"
        stroke="#ffffff"
        strokeOpacity="0.22"
      />
      <path
        d="M7 12.4c2.9-3.1 7.5-3.4 10.7-.7l-1.9 2.3c-1.7-1.3-4.2-1.2-5.7.4l-3.1-2Z"
        fill={`url(#${shineId})`}
      />
      <path
        d="M10.6 21.6c0 1.5 1.9 2.6 4.3 2.6 2.7 0 4.5-1.2 4.5-3 0-1.6-1-2.5-3.5-3l-1.5-.3c-1.1-.2-1.6-.6-1.6-1.2 0-.8.9-1.4 2.2-1.4 1.2 0 2.1.5 2.4 1.3"
        stroke="#ffffff"
        strokeWidth="2.3"
        strokeLinecap="round"
      />
      <circle cx="22.7" cy="21" r="2.2" fill="#ffffff" fillOpacity="0.92" />
      <circle cx="22.7" cy="21" r="0.9" fill="var(--violet-600)" />
    </svg>
  );
}
