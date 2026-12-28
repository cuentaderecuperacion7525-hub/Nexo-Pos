import { useEffect, useRef, useState } from 'react';
import { Camera, Keyboard, X } from 'lucide-react';

interface BarcodeScannerModalProps {
  title?: string;
  onDetected: (code: string) => void;
  onClose: () => void;
}

interface DetectedBarcode {
  rawValue?: string;
}

interface BarcodeDetectorInstance {
  detect: (source: ImageBitmapSource) => Promise<DetectedBarcode[]>;
}

declare global {
  interface Window {
    BarcodeDetector?: new (options?: { formats?: string[] }) => BarcodeDetectorInstance;
  }
}

export function BarcodeScannerModal({
  title = 'Escanear código de barras',
  onDetected,
  onClose,
}: BarcodeScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const activeRef = useRef(true);

  const [manualCode, setManualCode] = useState('');
  const [camStatus, setCamStatus] = useState<'iniciando' | 'activa' | 'no_soportada' | 'error'>('iniciando');
  const [camMessage, setCamMessage] = useState('');

  useEffect(() => {
    activeRef.current = true;
    let rafId = 0;

    const stopStream = () => {
      if (rafId) cancelAnimationFrame(rafId);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };

    const startCamera = async () => {
      if (!navigator.mediaDevices?.getUserMedia || !window.BarcodeDetector) {
        setCamStatus('no_soportada');
        setCamMessage(
          'Tu navegador no permite lectura directa por cámara. Puedes usar un lector USB o escribir el código abajo.',
        );
        return;
      }

      try {
        const detector = new window.BarcodeDetector({
          formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code'],
        });
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (!activeRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        setCamStatus('activa');

        let lastScan = 0;
        const scanLoop = async (ts: number) => {
          if (!activeRef.current || !videoRef.current) return;
          if (ts - lastScan > 280 && videoRef.current.readyState >= 2) {
            lastScan = ts;
            try {
              const found = await detector.detect(videoRef.current);
              const raw = found.find((f) => f.rawValue)?.rawValue?.trim();
              if (raw) {
                stopStream();
                onDetected(raw);
                return;
              }
            } catch {
              // Skip transient frame detection errors
            }
          }
          rafId = requestAnimationFrame(scanLoop);
        };
        rafId = requestAnimationFrame(scanLoop);
      } catch {
        setCamStatus('error');
        setCamMessage(
          'No se pudo acceder a la cámara. Verifica los permisos o ingresa el código manualmente.',
        );
      }
    };

    startCamera();

    return () => {
      activeRef.current = false;
      stopStream();
    };
  }, [onDetected]);

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = manualCode.trim();
    if (!cleaned) return;
    onDetected(cleaned);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
      <div className="bg-white rounded-2xl border border-slate-200 max-w-md w-full overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Camera className="w-4 h-4 text-[#0D6E62]" />
            <h3 className="font-display text-base font-bold text-slate-900">{title}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
            aria-label="Cerrar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {camStatus === 'activa' || camStatus === 'iniciando' ? (
            <div className="relative aspect-[4/3] w-full rounded-xl overflow-hidden bg-slate-900">
              <video
                ref={videoRef}
                muted
                playsInline
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                <div className="w-3/4 h-28 border-2 border-[#0D6E62] rounded-xl bg-[#0D6E62]/5" />
              </div>
              <div className="absolute bottom-2 inset-x-0 text-center text-[11px] font-medium text-white/90">
                {camStatus === 'iniciando' ? 'Abriendo cámara...' : 'Apunta al código de barras'}
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600 flex items-start gap-2.5">
              <Keyboard className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
              <span>{camMessage}</span>
            </div>
          )}

          <form onSubmit={handleManualSubmit} className="space-y-2.5">
            <label className="block text-xs font-medium text-slate-600">
              O escribe / escanea con lector USB
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                autoFocus
                placeholder="Ej. 7501055300011"
                value={manualCode}
                onChange={(e) => setManualCode(e.target.value)}
                className="flex-1 min-h-[40px] border border-slate-200 rounded-lg px-3 text-sm font-mono focus:outline-none focus:border-[#0D6E62]"
              />
              <button
                type="submit"
                className="min-h-[40px] px-4 bg-[#0D6E62] hover:bg-[#0A584E] text-white text-xs font-semibold rounded-lg cursor-pointer"
              >
                Buscar
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
