import React, { useMemo } from 'react';

/**
 * Pure zero-dependency ISO/IEC 18004 QR Code (ECC Level L, Byte Mode, Versions 1–5)
 * Generates genuinely scannable QR code matrices for ZUNIVO profile links & room invites.
 */

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data: Uint8Array, ecLen: number): Uint8Array {
  const gen = rsGeneratorPoly(ecLen);
  const res = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ res[0];
    res.copyWithin(0, 1);
    res[ecLen - 1] = 0;
    for (let j = 0; j < ecLen; j++) {
      res[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return res;
}

// Version specs for ECC Level L (single-block versions 1–5 cover up to 106 UTF-8 bytes)
interface QrVersionSpec {
  version: number;
  size: number;
  dataCodewords: number;
  ecCodewords: number;
  alignCenters: number[];
}

const SPECS: QrVersionSpec[] = [
  { version: 1, size: 21, dataCodewords: 19, ecCodewords: 7, alignCenters: [] },
  { version: 2, size: 25, dataCodewords: 34, ecCodewords: 10, alignCenters: [6, 18] },
  { version: 3, size: 29, dataCodewords: 55, ecCodewords: 15, alignCenters: [6, 22] },
  { version: 4, size: 33, dataCodewords: 80, ecCodewords: 20, alignCenters: [6, 26] },
  { version: 5, size: 37, dataCodewords: 108, ecCodewords: 26, alignCenters: [6, 30] },
];

// Format info for ECC Level L (01) with Mask 0 (000) -> 15-bit BCH value 0x77C4
const FORMAT_BITS_L_MASK0 = 0x77c4;

export function generateQrMatrix(value: string): boolean[][] {
  const bytes = new TextEncoder().encode(value.slice(0, 104));
  const spec = SPECS.find((s) => bytes.length + 2 <= s.dataCodewords) ?? SPECS[SPECS.length - 1];
  const capped = bytes.slice(0, spec.dataCodewords - 2);

  // Build bit stream: Byte mode (0100) + 8-bit length + data + terminator + pad bytes
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(capped.length, 8);
  for (const b of capped) pushBits(b, 8);
  pushBits(0, Math.min(4, spec.dataCodewords * 8 - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const dataWords = new Uint8Array(spec.dataCodewords);
  for (let i = 0; i < bits.length / 8; i++) {
    let w = 0;
    for (let j = 0; j < 8; j++) w = (w << 1) | bits[i * 8 + j];
    dataWords[i] = w;
  }
  const padBytes = [0xec, 0x11];
  for (let i = bits.length / 8, p = 0; i < spec.dataCodewords; i++, p++) {
    dataWords[i] = padBytes[p % 2];
  }

  const ecWords = rsEncode(dataWords, spec.ecCodewords);
  const fullWords = new Uint8Array(spec.dataCodewords + spec.ecCodewords);
  fullWords.set(dataWords, 0);
  fullWords.set(ecWords, spec.dataCodewords);

  const n = spec.size;
  const modules: boolean[][] = Array.from({ length: n }, () => Array<boolean>(n).fill(false));
  const reserved: boolean[][] = Array.from({ length: n }, () => Array<boolean>(n).fill(false));

  const setFunc = (r: number, c: number, dark: boolean) => {
    if (r < 0 || r >= n || c < 0 || c >= n) return;
    modules[r][c] = dark;
    reserved[r][c] = true;
  };

  // Finder patterns + separators
  const drawFinder = (tr: number, tc: number) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = tr + r;
        const cc = tc + c;
        if (rr < 0 || rr >= n || cc < 0 || cc >= n) continue;
        const inBorder = r === 0 || r === 6 || c === 0 || c === 6;
        const inInner = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        const inBox = r >= 0 && r <= 6 && c >= 0 && c <= 6;
        setFunc(rr, cc, inBox && (inBorder || inInner));
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, n - 7);
  drawFinder(n - 7, 0);

  // Timing patterns
  for (let i = 8; i < n - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Alignment pattern(s)
  for (const cr of spec.alignCenters) {
    for (const cc of spec.alignCenters) {
      if ((cr === 6 && cc === 6) || (cr === 6 && cc === n - 7) || (cr === n - 7 && cc === 6)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setFunc(cr + dr, cc + dc, dark);
        }
      }
    }
  }

  // Reserve format info & dark module
  for (let i = 0; i < 9; i++) {
    if (!reserved[8][i]) reserved[8][i] = true;
    if (!reserved[i][8]) reserved[i][8] = true;
  }
  for (let i = n - 8; i < n; i++) {
    reserved[8][i] = true;
    reserved[i][8] = true;
  }
  setFunc(n - 8, 8, true);

  // Place data + ECC bits in zigzag columns with Mask 0 ((r + c) % 2 === 0)
  let bitIdx = 0;
  const totalBits = fullWords.length * 8;
  let upward = true;
  for (let col = n - 1; col >= 1; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < n; step++) {
      const r = upward ? n - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = col - dx;
        if (reserved[r][c]) continue;
        let bit = false;
        if (bitIdx < totalBits) {
          bit = ((fullWords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1) === 1;
          bitIdx++;
        }
        modules[r][c] = (r + c) % 2 === 0 ? !bit : bit;
      }
    }
    upward = !upward;
  }

  // Write format bits (ECC L, Mask 0)
  for (let i = 0; i <= 5; i++) modules[8][i] = ((FORMAT_BITS_L_MASK0 >>> (14 - i)) & 1) === 1;
  modules[8][7] = ((FORMAT_BITS_L_MASK0 >>> 8) & 1) === 1;
  modules[8][8] = ((FORMAT_BITS_L_MASK0 >>> 7) & 1) === 1;
  modules[7][8] = ((FORMAT_BITS_L_MASK0 >>> 6) & 1) === 1;
  for (let i = 9; i < 15; i++) modules[14 - i][8] = ((FORMAT_BITS_L_MASK0 >>> (14 - i)) & 1) === 1;

  for (let i = 0; i < 8; i++) modules[8][n - 1 - i] = ((FORMAT_BITS_L_MASK0 >>> i) & 1) === 1;
  for (let i = 8; i < 15; i++) modules[n - 15 + i][8] = ((FORMAT_BITS_L_MASK0 >>> i) & 1) === 1;

  return modules;
}

export const QrCodeSvg: React.FC<{ value: string; size?: number; label?: string }> = ({
  value,
  size = 168,
  label = 'ZUNIVO QR Code',
}) => {
  const matrix = useMemo(() => generateQrMatrix(value), [value]);
  const n = matrix.length;
  const quiet = 2;
  const viewSize = n + quiet * 2;

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${viewSize} ${viewSize}`}
      role="img"
      aria-label={label}
      style={{
        background: '#ffffff',
        borderRadius: 12,
        padding: 4,
        border: '1px solid var(--border-subtle)',
        display: 'block',
      }}
    >
      <rect width={viewSize} height={viewSize} fill="#ffffff" />
      {matrix.map((row, r) =>
        row.map((dark, c) =>
          dark ? <rect key={`${r}-${c}`} x={c + quiet} y={r + quiet} width={1} height={1} fill="#0f172a" /> : null,
        ),
      )}
    </svg>
  );
};
