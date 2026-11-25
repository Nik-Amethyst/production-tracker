/** The production line as a mark: seven stations on a rail — the same seven workflow steps. */
export function BrandMark({ className }: { className?: string }) {
  const stations = [0, 1, 2, 3, 4, 5, 6];
  return (
    <svg viewBox="0 0 64 16" aria-hidden className={className}>
      <line x1="4" y1="8" x2="60" y2="8" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1.5" />
      {stations.map((i) => (
        <circle
          key={i}
          cx={4 + i * (56 / 6)}
          cy="8"
          r={i === 4 ? 3.5 : 2.75}
          fill={i < 4 ? 'currentColor' : 'var(--card)'}
          stroke="currentColor"
          strokeWidth="1.5"
        />
      ))}
    </svg>
  );
}
