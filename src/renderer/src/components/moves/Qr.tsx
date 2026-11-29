"use client";

import { useMemo } from "react";
import { create } from "qrcode";

/**
 * `text` as a QR code: one path of its dark modules on a light square, with the quiet zone round it that scanners
 * need. Always dark on light, in both themes, so every phone camera reads it.
 */
export function Qr({ text, size = 152, label }: { text: string; size?: number; label: string }) {
  const { n, d } = useMemo(() => {
    const m = create(text, { errorCorrectionLevel: "M" }).modules;
    let path = "";
    for (let y = 0; y < m.size; y++) {
      for (let x = 0; x < m.size; x++) if (m.data[y * m.size + x]) path += `M${x + 4} ${y + 4}h1v1h-1z`;
    }
    return { n: m.size + 8, d: path };
  }, [text]);
  return (
    <svg className="qr" role="img" aria-label={label} viewBox={`0 0 ${n} ${n}`} width={size} height={size} shapeRendering="crispEdges">
      <rect className="qr-paper" width={n} height={n} rx={2} />
      <path className="qr-ink" d={d} />
    </svg>
  );
}
