/** OpenDiag's mark: an open ring with a signal running out through the gap. Inherits currentColor. */
export function Logo({ size = 16 }: { size?: number }) {
  return (
    <svg className="ui-logo" width={size} height={size} viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M26.4 10A12 12 0 1 0 26.4 22" />
      <path className="ui-logo-signal" d="M8 16h5l2.5-5 4 10 2.5-5h8" />
    </svg>
  );
}
