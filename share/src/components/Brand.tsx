export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <span className="brand">
      <span className="brand-name">SourisBoard</span>
      {compact ? null : <span className="brand-accent" aria-hidden="true" />}
    </span>
  );
}
