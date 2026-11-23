/** SmartManager mark: a leaf (agriculture) whose vein forks into connected nodes (smart technology / management). Legible at 48px. */
import logo from './logo.png';
import logoLarge from './logo-512.png';
/** The official SmartManager Agri-Business logo (rounded tile with its own background). */
export function LogoMark({ size = 40 }: { size?: number; tile?: boolean }) {
  return <img src={size > 96 ? logoLarge : logo} width={size} height={size} alt="SmartManager Agri-Business" className="rounded-[22%] shadow-md shadow-black/20" />;
}
export function Wordmark({ light = false }: { light?: boolean }) {
  return (
    <div className="flex items-center gap-3">
      <LogoMark size={44} />
      <div className="leading-tight">
        <div className={`text-[15px] font-semibold tracking-tight ${light ? 'text-white' : 'text-forest'}`}>SmartManager</div>
        <div className={`text-[11px] font-medium uppercase tracking-[.14em] ${light ? 'text-mint/80' : 'text-leaf'}`}>Agri-Business</div>
      </div>
    </div>
  );
}
