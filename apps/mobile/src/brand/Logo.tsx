/** SmartManager mark: a leaf (agriculture) whose vein forks into connected nodes (smart technology / management). Legible at 48px. */
export function LogoMark({ size = 40, tile = true }: { size?: number; tile?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label="SmartManager Agri-Business">
      {tile && <rect width="64" height="64" rx="16" fill="#164B35" />}
      <path d="M32 11c11 4 18 12 18 22 0 10-8 18-18 18S14 43 14 33c0-10 7-18 18-22Z" fill="#65A96B" />
      <path d="M32 11c11 4 18 12 18 22 0 10-8 18-18 18V11Z" fill="#267A50" />
      <path d="M32 52V30m0 8-8-7m8 1 8-8" stroke="#F7FAF7" strokeWidth="2.6" strokeLinecap="round" fill="none" />
      <circle cx="24" cy="31" r="3" fill="#D7A94B" /><circle cx="40" cy="24" r="3" fill="#D7A94B" /><circle cx="32" cy="30" r="3.2" fill="#F7FAF7" />
    </svg>
  );
}
export function Wordmark({ light = false }: { light?: boolean }) {
  return (
    <div className="flex items-center gap-3">
      <LogoMark size={40} tile={!light} />
      <div className="leading-tight">
        <div className={`text-[15px] font-semibold tracking-tight ${light ? 'text-white' : 'text-forest'}`}>SmartManager</div>
        <div className={`text-[11px] font-medium uppercase tracking-[.14em] ${light ? 'text-mint/80' : 'text-leaf'}`}>Agri-Business</div>
      </div>
    </div>
  );
}
