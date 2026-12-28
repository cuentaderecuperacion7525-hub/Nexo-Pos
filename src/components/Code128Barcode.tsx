import { useMemo } from 'react';
import { encodeCode128B } from '../utils/code128';

interface Code128BarcodeProps {
  value: string;
  height?: number;
  className?: string;
}

export function Code128Barcode({ value, height = 36, className = '' }: Code128BarcodeProps) {
  const encoded = useMemo(() => encodeCode128B(value), [value]);

  if (!encoded.totalModules) return null;

  const quietZone = 8;
  const viewWidth = encoded.totalModules + quietZone * 2;

  return (
    <svg
      role="img"
      aria-label={`Código de barras ${encoded.sanitized}`}
      viewBox={`0 0 ${viewWidth} ${height}`}
      preserveAspectRatio="none"
      className={`block w-full bg-white ${className}`}
      style={{ height: `${height}px` }}
    >
      <rect x={0} y={0} width={viewWidth} height={height} fill="#FFFFFF" />
      {encoded.bars.map((bar, idx) => (
        <rect
          key={idx}
          x={bar.x + quietZone}
          y={0}
          width={bar.width}
          height={height}
          fill="#000000"
        />
      ))}
    </svg>
  );
}
