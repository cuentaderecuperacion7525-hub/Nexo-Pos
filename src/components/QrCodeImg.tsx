import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

interface QrCodeImgProps {
  value: string;
  size?: number;
  className?: string;
}

export function QrCodeImg({ value, size = 112, className = '' }: QrCodeImgProps) {
  const [src, setSrc] = useState<string>('');

  useEffect(() => {
    let active = true;
    const content = (value || '').trim() || 'Nexo POS';
    void QRCode.toDataURL(content, {
      margin: 0,
      width: size * 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#0F172A',
        light: '#FFFFFF',
      },
    })
      .then((url) => {
        if (active) setSrc(url);
      })
      .catch(() => {
        if (active) setSrc('');
      });
    return () => {
      active = false;
    };
  }, [value, size]);

  if (!src) {
    return (
      <div
        className={`bg-slate-100 border border-slate-200 flex items-center justify-center text-[9px] text-slate-400 font-mono ${className}`}
        style={{ width: size, height: size }}
      >
        QR
      </div>
    );
  }

  return (
    <img
      src={src}
      alt="Código QR del documento"
      width={size}
      height={size}
      className={`block bg-white ${className}`}
      style={{ width: size, height: size }}
    />
  );
}
