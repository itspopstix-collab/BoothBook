import React, { useEffect, useRef, useState } from 'react';

interface Props {
  value: string;
  onChange: (hex: string) => void;
}

function normalizeHex(input: string): string | null {
  const cleaned = input.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) return `#${cleaned.toLowerCase()}`;
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    const [r, g, b] = cleaned.split('');
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return null;
}

function hexToHsv(hex: string): { h: number; s: number; v: number } {
  const norm = normalizeHex(hex) || '#118cd1';
  const r = parseInt(norm.slice(1, 3), 16) / 255;
  const g = parseInt(norm.slice(3, 5), 16) / 255;
  const b = parseInt(norm.slice(5, 7), 16) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;

  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = max === 0 ? 0 : (d / max) * 100;
  const v = max * 100;
  return { h, s, v };
}

function hsvToHex(h: number, s: number, v: number): string {
  const sn = Math.max(0, Math.min(100, s)) / 100;
  const vn = Math.max(0, Math.min(100, v)) / 100;
  const hn = ((h % 360) + 360) % 360;

  const c = vn * sn;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = vn - c;

  let r = 0;
  let g = 0;
  let b = 0;
  if (hn < 60) [r, g, b] = [c, x, 0];
  else if (hn < 120) [r, g, b] = [x, c, 0];
  else if (hn < 180) [r, g, b] = [0, c, x];
  else if (hn < 240) [r, g, b] = [0, x, c];
  else if (hn < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];

  const toHex = (n: number) =>
    Math.max(0, Math.min(255, Math.round((n + m) * 255)))
      .toString(16)
      .padStart(2, '0');

  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export const ColorSpectrumPicker: React.FC<Props> = ({ value, onChange }) => {
  const [hsv, setHsv] = useState(() => hexToHsv(value));
  const [hexDraft, setHexDraft] = useState(() => (normalizeHex(value) || '#118cd1').toUpperCase());
  const svBoxRef = useRef<HTMLDivElement>(null);
  const hueBarRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef<'sv' | 'hue' | null>(null);

  // Sync external value changes (e.g. preset click / reset) without clobbering hue while dragging
  useEffect(() => {
    const norm = normalizeHex(value);
    if (!norm) return;
    setHexDraft(norm.toUpperCase());
    if (draggingRef.current) return;
    const currentHex = hsvToHex(hsv.h, hsv.s, hsv.v);
    if (currentHex.toLowerCase() !== norm.toLowerCase()) {
      const next = hexToHsv(norm);
      setHsv((prev) => ({
        h: next.s === 0 ? prev.h : next.h,
        s: next.s,
        v: next.v,
      }));
    }
  }, [value]);

  const updateSvFromPointer = (clientX: number, clientY: number) => {
    const el = svBoxRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    const nextS = x * 100;
    const nextV = (1 - y) * 100;
    const nextHex = hsvToHex(hsv.h, nextS, nextV);
    setHsv((prev) => ({ ...prev, s: nextS, v: nextV }));
    setHexDraft(nextHex.toUpperCase());
    onChange(nextHex);
  };

  const updateHueFromPointer = (clientY: number) => {
    const el = hueBarRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const y = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    // Rainbow bar runs red(360) -> magenta(300) -> blue(240) -> cyan(180) -> green(120) -> yellow(60) -> red(0)
    const nextH = (1 - y) * 360;
    const nextHex = hsvToHex(nextH, hsv.s, hsv.v);
    setHsv((prev) => ({ ...prev, h: nextH }));
    setHexDraft(nextHex.toUpperCase());
    onChange(nextHex);
  };

  const handleSvPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    draggingRef.current = 'sv';
    e.currentTarget.setPointerCapture(e.pointerId);
    updateSvFromPointer(e.clientX, e.clientY);
  };

  const handleSvPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingRef.current !== 'sv') return;
    updateSvFromPointer(e.clientX, e.clientY);
  };

  const handleHuePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    draggingRef.current = 'hue';
    e.currentTarget.setPointerCapture(e.pointerId);
    updateHueFromPointer(e.clientY);
  };

  const handleHuePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingRef.current !== 'hue') return;
    updateHueFromPointer(e.clientY);
  };

  const handlePointerUp = () => {
    draggingRef.current = null;
  };

  const handleHexInputChange = (raw: string) => {
    setHexDraft(raw.toUpperCase());
    const norm = normalizeHex(raw);
    if (norm) {
      const next = hexToHsv(norm);
      setHsv((prev) => ({
        h: next.s === 0 ? prev.h : next.h,
        s: next.s,
        v: next.v,
      }));
      onChange(norm);
    }
  };

  const pureHueHex = hsvToHex(hsv.h, 100, 100);
  const hueTopPct = Math.max(0, Math.min(100, (1 - hsv.h / 360) * 100));

  return (
    <div className="space-y-2.5">
      {/* 2D Saturation/Brightness Square + Vertical Rainbow Hue Bar */}
      <div className="flex gap-2.5 items-stretch">
        <div
          ref={svBoxRef}
          onPointerDown={handleSvPointerDown}
          onPointerMove={handleSvPointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className="relative flex-1 h-40 rounded-xl overflow-hidden cursor-crosshair touch-none select-none border border-black/15 shadow-inner"
          style={{ backgroundColor: pureHueHex }}
        >
          <div
            className="absolute inset-0"
            style={{ background: 'linear-gradient(to right, #ffffff, transparent)' }}
          />
          <div
            className="absolute inset-0"
            style={{ background: 'linear-gradient(to top, #000000, transparent)' }}
          />
          {/* Draggable Color Reticle */}
          <div
            className="absolute w-4 h-4 -ml-2 -mt-2 rounded-full border-2 border-white shadow-[0_0_0_1.5px_rgba(0,0,0,0.65)] pointer-events-none"
            style={{
              left: `${hsv.s}%`,
              top: `${100 - hsv.v}%`,
              backgroundColor: normalizeHex(value) || pureHueHex,
            }}
          />
        </div>

        {/* Vertical Rainbow Hue Slider */}
        <div
          ref={hueBarRef}
          onPointerDown={handleHuePointerDown}
          onPointerMove={handleHuePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className="relative w-7 h-40 rounded-xl cursor-ns-resize touch-none select-none border border-black/15 shadow-inner shrink-0"
          style={{
            background:
              'linear-gradient(to bottom, #ff0000 0%, #ff00ff 17%, #0000ff 33%, #00ffff 50%, #00ff00 67%, #ffff00 83%, #ff0000 100%)',
          }}
        >
          <div
            className="absolute -left-0.5 -right-0.5 h-2.5 -mt-[5px] rounded-full bg-white border border-black/50 shadow-sm pointer-events-none"
            style={{ top: `${hueTopPct}%` }}
          />
        </div>
      </div>

      {/* Editable Hex Code Input + Live Swatch */}
      <div className="flex items-center gap-2">
        <span
          className="w-8 h-8 rounded-lg border border-black/15 shrink-0 shadow-2xs"
          style={{ backgroundColor: normalizeHex(value) || '#118cd1' }}
        />
        <input
          type="text"
          value={hexDraft}
          onChange={(e) => handleHexInputChange(e.target.value)}
          maxLength={7}
          placeholder="#118CD1"
          aria-label="โค้ดสี Hex"
          className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-[#eae3cf] bg-white text-xs font-mono font-bold text-[#0d3a57] uppercase focus:outline-none focus:border-[#118cd1]"
        />
      </div>
    </div>
  );
};
