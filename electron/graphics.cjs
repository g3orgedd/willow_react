const fs = require('node:fs/promises');
const path = require('node:path');

const MAX_GRAPHIC_BYTES = 16 * 1024 * 1024;
function graphicMime(bytes) {
  if (bytes.length >= 54 && bytes[0] === 0x42 && bytes[1] === 0x4d) return 'image/bmp';
  if (bytes.length >= 24 && bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'image/png';
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  throw new Error('Unsupported image. Choose BMP, PNG or JPEG.');
}

// CIFF graphics can refer to a local bitmap. Never fetch network references or
// expose arbitrary text files through the renderer bridge.
async function readGraphic(request = {}) {
  const sourcePath = String(request.sourcePath || '');
  if (!path.isAbsolute(sourcePath) || sourcePath.length > 32767 || /[\x00-\x1f]/.test(sourcePath) ||
      /^(?:\\\\|\/\/)/.test(sourcePath) || !/\.(bmp|png|jpe?g)$/i.test(sourcePath) ||
      (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(sourcePath))) {
    throw new Error('A local BMP, PNG or JPEG file is required.');
  }
  const file = await fs.open(sourcePath, 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size < 4 || stat.size > MAX_GRAPHIC_BYTES) throw new Error('Image size must be at most 16 MB.');
    const bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      const result = await file.read(bytes, offset, bytes.length - offset, offset);
      if (!result.bytesRead) throw new Error('The image changed while it was being read.');
      offset += result.bytesRead;
    }
    const mime = graphicMime(bytes);
    return { sourcePath, dataUrl: `data:${mime};base64,${bytes.toString('base64')}` };
  } finally { await file.close(); }
}

module.exports = { readGraphic, graphicMime, MAX_GRAPHIC_BYTES };
