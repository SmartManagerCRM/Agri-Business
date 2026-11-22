import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import jsQR from 'jsqr';
import { ScanLine } from 'lucide-react';
import { Button, Field, Sheet } from './kit';

/** Camera QR scanner (jsQR on a canvas — no Google Play Services needed). Falls back to typing the code. */
export function ScanSheet({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const { t } = useTranslation(); const video = useRef<HTMLVideoElement>(null); const [err, setErr] = useState<string | null>(null); const [manual, setManual] = useState('');
  useEffect(() => {
    let stop = false, stream: MediaStream | null = null, raf = 0; const canvas = document.createElement('canvas'); const ctx = canvas.getContext('2d', { willReadFrequently: true });
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
        if (stop) { stream.getTracks().forEach((x) => x.stop()); return; }
        const v = video.current!; v.srcObject = stream; v.setAttribute('playsinline', 'true'); await v.play();
        let last = 0;
        const tick = (ts: number) => {
          if (stop) return;
          if (ts - last > 120 && v.videoWidth && ctx) {
            last = ts; const w = Math.min(640, v.videoWidth), h = Math.round((v.videoHeight / v.videoWidth) * w); canvas.width = w; canvas.height = h; ctx.drawImage(v, 0, 0, w, h);
            const r = jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' }); if (r?.data) { stop = true; onCode(r.data.trim()); return; }
          }
          raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
      } catch { setErr(t('scan.noCamera')); }
    })();
    return () => { stop = true; cancelAnimationFrame(raf); stream?.getTracks().forEach((x) => x.stop()); };
    // eslint-disable-next-line
  }, []);
  return (
    <Sheet title={t('scan.title')} onClose={onClose}>
      <div className="space-y-3">
        <div className="relative overflow-hidden rounded-2xl bg-black"><video ref={video} muted className="aspect-square w-full object-cover" /><div className="pointer-events-none absolute inset-8 rounded-2xl border-2 border-fresh/80" /></div>
        {err ? <p className="text-sm text-danger">{err}</p> : <p className="flex items-center gap-2 text-sm text-muted"><ScanLine size={16} aria-hidden />{t('scan.hint')}</p>}
        <Field label={t('scan.manual')} value={manual} onChange={(e) => setManual(e.target.value)} autoCapitalize="characters" dir="ltr" />
        <Button variant="ghost" className="w-full" disabled={!manual.trim()} onClick={() => onCode(manual.trim())}>{t('common.ok')}</Button>
      </div>
    </Sheet>
  );
}
