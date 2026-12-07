import { buildLegacyQrArtwork } from './qrArtworkLegacy';

interface QrBarcode {
  qr: { version?: number | null; errorLevel?: number | null; mirror?: number | null };
  quietMargin?: number | null;
}

type QrArtwork = Readonly<{ size: number; total: number; quiet: number; path: string }>;
// Placement, the inspector and canvas share the symbol at every zoom and module size.
const artworkCache = new Map<string, QrArtwork>();
const errorLevels = ['0', '1', '2', '3'];

function renderQrArtwork(value: string, version: number, errorLevel: number, quiet: number, mirror: boolean) {
  const core = (globalThis as typeof globalThis & { glyphRust?: Window['glyphRust'] }).glyphRust;
  if (core) {
    // TextEncoder replaces lone UTF-16 surrogates while preserving valid pairs.
    const text = value.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]/g, match => match.length === 2 ? match : '\uFFFD');
    return core.call('qr.artwork', { value: text, version, errorLevel, quiet: quiet !== 0, mirror }) as QrArtwork | null;
  }
  return buildLegacyQrArtwork(value, version, errorLevel, quiet, mirror);
}

export function buildQrArtwork(value: string, barcode: QrBarcode) {
  if (!value || value.length > 7089 || value.includes('\0')) return null;
  const version = Number(barcode.qr.version ?? 0);
  const errorLevel = errorLevels.indexOf(String(barcode.qr.errorLevel ?? 1));
  if (!Number.isInteger(version) || version < 0 || version > 40 || errorLevel < 0) return null;
  const quiet = Number(barcode.quietMargin ?? 1) ? 4 : 0;
  const mirror = Boolean(Number(barcode.qr.mirror));
  const key = JSON.stringify([version, errorLevel, quiet, mirror, value]);
  const cached = artworkCache.get(key);
  if (cached) return cached;
  const artwork = renderQrArtwork(value, version, errorLevel, quiet, mirror);
  if (!artwork) return null;
  const frozen = Object.freeze(artwork);
  if (artworkCache.size >= 16) artworkCache.delete(artworkCache.keys().next().value!);
  artworkCache.set(key, frozen);
  return frozen;
}
