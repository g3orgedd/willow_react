import qrcodegen from 'nayuki-qr-code-generator';

const { QrCode, QrSegment } = qrcodegen;
const levels = [QrCode.Ecc.LOW, QrCode.Ecc.MEDIUM, QrCode.Ecc.QUARTILE, QrCode.Ecc.HIGH];
const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
const numericBits = (length: number) => Math.ceil(length * 10 / 3);
const alphaBits = (length: number) => Math.ceil(length * 11 / 2);
const digit = (char: string) => char >= '0' && char <= '9';
const alpha = (char: string) => Boolean(char) && alphabet.includes(char);
const utf8 = new TextEncoder();

// CLARiSOFT starts a segment at each change away from byte characters. A run
// of digits inside an alphanumeric segment only splits if it pays for its header.
function makeSegments(value: string, version: number) {
  const segments: qrcodegen.QrSegment[] = [];
  const numericHeader = 4 + QrSegment.Mode.NUMERIC.numCharCountBits(version || 1);
  const alphaHeader = 4 + QrSegment.Mode.ALPHANUMERIC.numCharCountBits(version || 1);
  let start = 0;
  while (start < value.length) {
    let end = start;
    let mode = 'byte';
    if (digit(value[start])) {
      while (digit(value[end])) end++;
      const count = end - start;
      mode = 'numeric';
      if (value.charCodeAt(end) >= 128 && numericHeader + numericBits(count) > 8 * count) mode = 'byte';
      else if (alpha(value[end]) && numericHeader + numericBits(count) + 6 > alphaBits(count + 1)) mode = 'alpha';
    } else if (alpha(value[start])) mode = 'alpha';

    if (mode === 'alpha') {
      end = start;
      while (alpha(value[end])) {
        if (!digit(value[end])) { end++; continue; }
        let next = end + 1;
        while (digit(value[next])) next++;
        if (alphaBits(end - start) + numericHeader + numericBits(next - end) < alphaBits(next - start)) break;
        end = next;
      }
      if (value.charCodeAt(end) >= 128 && alphaHeader + alphaBits(end - start) > 8 * (end - start)) mode = 'byte';
    }

    if (mode === 'byte') {
      // When a short alpha/numeric prefix shares a byte segment with Unicode,
      // keep that prefix and then consume the consecutive byte characters.
      while (end < value.length && !alpha(value[end])) end++;
      segments.push(QrSegment.makeBytes(Array.from(utf8.encode(value.slice(start, end)))));
    } else if (mode === 'alpha') segments.push(QrSegment.makeAlphanumeric(value.slice(start, end)));
    else segments.push(QrSegment.makeNumeric(value.slice(start, end)));
    start = end;
  }
  return segments;
}

function runPenalty(runs: number[]) {
  let penalty = 0;
  for (let i = 0; i < runs.length; i++) {
    const length = runs[i];
    if (length >= 5) penalty += length - 2;
    if (i < 3 || i % 2 === 0 || i + 2 >= runs.length) continue;
    const unit = length / 3;
    if (runs[i - 2] === unit && runs[i - 1] === unit && runs[i + 1] === unit && runs[i + 2] === unit &&
        (runs[i - 3] < 0 || runs[i - 3] >= 4 * unit || i + 3 >= runs.length || runs[i + 3] >= 4 * unit)) penalty += 40;
  }
  return penalty;
}

// The component selects its mask before writing the two format-information
// copies. Include version bits, the fixed dark module and timing patterns.
function maskPenalty(code: qrcodegen.QrCode) {
  const n = code.size;
  const sample = (x: number, y: number) => {
    if (y === 8 && (x <= 8 && x !== 6 || x >= n - 8)) return false;
    if (x === 8 && (y <= 8 && y !== 6 || y >= n - 7)) return false;
    return code.getModule(x, y);
  };
  let dark = 0;
  let penalty = 0;
  for (let i = 0; i < n; i++) {
    const rowRuns = [0], colRuns = [0];
    let rowBlack = false, colBlack = false;
    for (let j = 0; j < n; j++) {
      const row = sample(j, i), col = sample(i, j);
      if (row !== rowBlack) { rowBlack = row; rowRuns.push(0); }
      if (col !== colBlack) { colBlack = col; colRuns.push(0); }
      rowRuns[rowRuns.length - 1]++;
      colRuns[colRuns.length - 1]++;
      dark += Number(row);
      if (i && j && row === sample(j - 1, i) && row === sample(j, i - 1) && row === sample(j - 1, i - 1)) penalty += 3;
    }
    if (rowRuns[0] === 0) rowRuns[0] = -1;
    if (colRuns[0] === 0) colRuns[0] = -1;
    penalty += runPenalty(rowRuns) + runPenalty(colRuns);
  }
  return penalty + 10 * Math.floor(Math.abs(Math.floor(dark * 100 / (n * n)) - 50) / 5);
}

export function buildLegacyQrArtwork(value: string, version: number, errorLevel: number, quiet: number, mirror: boolean) {
  const level = levels[errorLevel];
  const segments = makeSegments(value, version);
  let code: qrcodegen.QrCode;
  try {
    code = QrCode.encodeSegments(segments, level, version || 1, version || 40, 0, false);
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
  let best = maskPenalty(code);
  for (let mask = 1; mask < 8; mask++) {
    const candidate = QrCode.encodeSegments(segments, level, code.version, code.version, mask, false);
    const score = maskPenalty(candidate);
    if (score < best) { best = score; code = candidate; }
  }
  const size = code.size;
  const runs: string[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size;) {
      if (!code.getModule(x, y)) { x++; continue; }
      const start = x++;
      while (x < size && code.getModule(x, y)) x++;
      const length = x - start;
      runs.push(`M${quiet + (mirror ? size - x : start)} ${quiet + y}h${length}v1h-${length}z`);
    }
  }
  return { size, total: size + 2 * quiet, quiet, path: runs.join('') };
}
