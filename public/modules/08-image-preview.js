// CIFF graphic payload: CiffHelper!LoadImage 41C0BE4F accepts ##ASCII##
// followed by the complete BMP file in hexadecimal. External files are read
// through the local desktop/dev bridge; browsers never fetch arbitrary URLs.
const graphicPreviewCache = new Map();
const graphicPreviewPending = new Map();
const graphicUploadSources = new WeakMap();
const GRAPHIC_MAX_PIXELS = 16 * 1024 * 1024;
const GRAPHIC_MAX_BYTES = 16 * 1024 * 1024;

function isGraphicField(field) {
  return !!field && (!!field.graphic || /^(?:Static|Variable|Embedded)Graphic$/.test(field.fldType));
}

function buildGraphicPropertiesXml(graphic) {
  const kind = graphic.embedded ? 'EmbeddedGfx' : graphic.static === false ? 'VariableGfx' : 'StaticGfx';
  const settings = [['AspectRatio','aspectRatio',1],['ResizeFrame','resizeFrame',0],['LogoReferencePrinter','logoReferencePrinter',0]]
    .filter(([,key,defaultValue]) => graphic[key] != null && Number(graphic[key]) !== defaultValue)
    .map(([tag,key]) => `<${tag}>${Number(graphic[key])}</${tag}>`).join('');
  return `<Graphic><GfxW>${Number(graphic.width) || 0}</GfxW><GfxH>${Number(graphic.height) || 0}</GfxH>` +
    (settings ? `<${kind}>${settings}</${kind}>` : `<${kind}/>` ) + '</Graphic>';
}

function patchGraphicPropertiesLossless(block, graphic) {
  const range = findDirectChildElementRangeLossless(block, 'Graphic');
  if (!range || range.selfClosing) return block;
  let value = block.slice(range.start, range.end);
  value = patchDirectChildScalarLossless(value, 'GfxW', graphic.width);
  value = patchDirectChildScalarLossless(value, 'GfxH', graphic.height);
  const kind = graphic.embedded ? 'EmbeddedGfx' : graphic.static === false ? 'VariableGfx' : 'StaticGfx';
  const oldKind = ['StaticGfx','VariableGfx','EmbeddedGfx'].find(tag => findDirectChildElementRangeLossless(value, tag));
  if (oldKind && oldKind !== kind) value = value.replace(new RegExp(`(<\\/?)${oldKind}(?=[\\s/>])`, 'g'), `$1${kind}`);
  value = patchDirectChildBlockLossless(value, kind, mode => {
    for (const [tag,key,defaultValue] of [['AspectRatio','aspectRatio',1],['ResizeFrame','resizeFrame',0],['LogoReferencePrinter','logoReferencePrinter',0]]) {
      if (graphic[key] != null) mode = patchDirectChildScalarLossless(mode, tag, graphic[key], { insert: Number(graphic[key]) !== defaultValue });
    }
    return mode;
  });
  return block.slice(0, range.start) + value + block.slice(range.end);
}

function getGraphicSource(field) {
  return String(field?.calcData || field?.data?.defaultValue || '');
}

function graphicBytesDataUrl(bytes, mime = 'image/bmp') {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 16384) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 16384));
  }
  return `data:${mime};base64,${btoa(binary)}`;
}

async function requestGraphicAsset(sourcePath) {
  const source = String(sourcePath || '');
  if (source.startsWith('##ASCII##')) {
    const hex = source.slice(9);
    if (!hex.length || hex.length % 2 || hex.length > GRAPHIC_MAX_BYTES * 2 || !/^[0-9a-f]+$/i.test(hex)) {
      throw new Error('Invalid embedded image.');
    }
    const bytes = new Uint8Array(hex.length / 2);
    for (let index = 0; index < bytes.length; index++) bytes[index] = parseInt(hex.slice(index * 2, index * 2 + 2), 16);
    if (bytes[0] !== 66 || bytes[1] !== 77) throw new Error('Embedded image is not a BMP.');
    return { sourcePath: source, dataUrl: graphicBytesDataUrl(bytes) };
  }
  if (globalThis.glyphGraphics?.read) return globalThis.glyphGraphics.read({ sourcePath: source });
  const response = await fetch('/__glyph_graphics/read', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sourcePath: source }),
  });
  if (!response.ok) throw new Error('Image file could not be read.');
  const result = await response.json();
  if (!/^data:image\/(?:bmp|png|jpeg);base64,/.test(result.dataUrl || '')) throw new Error('Invalid image response.');
  return result;
}

async function decodeGraphicImage(dataUrl) {
  const image = new Image(); image.src = dataUrl;
  await image.decode();
  if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > GRAPHIC_MAX_PIXELS) {
    throw new Error('Image must contain at most 16 million pixels.');
  }
  return image;
}

function graphicMonochromeCanvas(image, options = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth || image.width; canvas.height = image.naturalHeight || image.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  const threshold = Math.max(0, Math.min(255, Number(options.threshold ?? 128)));
  applyGraphicMonochrome(pixels.data, canvas.width, canvas.height, threshold, !!options.invert);
  context.putImageData(pixels, 0, 0);
  return canvas;
}

// CLGraphicConvertor 3B41A84B + 3B4190B1: integer luminance followed by
// bottom-up Floyd–Steinberg. Clamp after EVERY truncated contribution, not
// just once per pixel. Native full-size COM oracle matches all 200000 pixels.
function applyGraphicMonochrome(rgba, width, height, threshold = 128, invert = false) {
  const gray = new Uint8Array(width * height);
  for (let index = 0; index < gray.length; index++) {
    gray[index] = (306 * rgba[index * 4] + 601 * rgba[index * 4 + 1] + 117 * rgba[index * 4 + 2]) >> 10;
  }
  const diffuse = (index, error, factor) => { gray[index] = Math.max(0, Math.min(255, gray[index] + Math.trunc(error * factor / 16))); };
  for (let y = height - 1; y >= 0; y--) for (let x = 0; x < width; x++) {
    const index = y * width + x;
    const black = gray[index] <= threshold;
    const error = gray[index] - (black ? 0 : 255);
    const value = black !== invert ? 0 : 255;
    rgba[index * 4] = rgba[index * 4 + 1] = rgba[index * 4 + 2] = value;
    rgba[index * 4 + 3] = 255;
    if (x + 1 < width) diffuse(index + 1, error, 7);
    if (y > 0) {
      if (x > 0) diffuse(index - width - 1, error, 3);
      diffuse(index - width, error, 5);
      if (x + 1 < width) diffuse(index - width + 1, error, 1);
    }
  }
  return rgba;
}

function encodeGraphicBmp(canvas) {
  const width = canvas.width, height = canvas.height;
  const stride = Math.ceil(width / 32) * 4;
  const bytes = new Uint8Array(62 + stride * height), view = new DataView(bytes.buffer);
  bytes[0] = 66; bytes[1] = 77;
  view.setUint32(2, bytes.length, true); view.setUint32(10, 62, true);
  view.setUint32(14, 40, true); view.setInt32(18, width, true); view.setInt32(22, height, true);
  view.setUint16(26, 1, true); view.setUint16(28, 1, true);
  view.setUint32(34, stride * height, true); view.setUint32(46, 2, true);
  bytes[58] = bytes[59] = bytes[60] = 255;
  const pixels = canvas.getContext('2d').getImageData(0, 0, width, height).data;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (pixels[(y * width + x) * 4] >= 128) bytes[62 + (height - 1 - y) * stride + (x >> 3)] |= 0x80 >> (x & 7);
  }
  return bytes;
}

async function prepareGraphicUpload(file, options = {}) {
  if (!file || !/\.(?:bmp|png|jpe?g)$/i.test(file.name || '') || file.size > GRAPHIC_MAX_BYTES) {
    throw new Error(typeof t === 'function' ? t('image.invalidFile') : 'Choose a BMP, PNG or JPEG up to 16 MB.');
  }
  let original = graphicUploadSources.get(file);
  if (!original) {
    original = (async () => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const mime = bytes[0] === 66 && bytes[1] === 77 ? 'image/bmp'
        : bytes[0] === 137 && bytes[1] === 80 ? 'image/png'
        : bytes[0] === 255 && bytes[1] === 216 ? 'image/jpeg' : null;
      if (!mime) throw new Error('Unsupported image format.');
      return decodeGraphicImage(graphicBytesDataUrl(bytes, mime));
    })();
    graphicUploadSources.set(file, original);
  }
  const canvas = graphicMonochromeCanvas(await original, options);
  const bytes = encodeGraphicBmp(canvas);
  const hex = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('').toUpperCase();
  const resolution = getNativeTextRenderResolution();
  return { sourcePath: '##ASCII##' + hex, dataUrl: canvas.toDataURL('image/png'),
    widthPixels: canvas.width, heightPixels: canvas.height,
    width: Math.max(1, Math.round(canvas.width / resolution.xRes)),
    height: Math.max(1, Math.round(canvas.height / resolution.yRes)), embedded: true };
}

function requestGraphicPreview(field) {
  const source = getGraphicSource(field);
  if (graphicPreviewCache.has(source)) return graphicPreviewCache.get(source);
  if (!graphicPreviewPending.has(source)) {
    const pending = requestGraphicAsset(source).then(result => decodeGraphicImage(result.dataUrl))
      .then(image => ({ image: graphicMonochromeCanvas(image), error: null }))
      .catch(error => ({ image: null, error: String(error?.message || error) }))
      .then(entry => {
        graphicPreviewCache.set(source, entry); graphicPreviewPending.delete(source);
        // Limit retained bitmaps without evicting sources used by an open scene.
        if (graphicPreviewCache.size > 64) {
          const live = new Set(state.fields.filter(isGraphicField).map(getGraphicSource));
          for (const key of graphicPreviewCache.keys()) {
            if (!live.has(key)) graphicPreviewCache.delete(key);
            if (graphicPreviewCache.size <= 64) break;
          }
        }
        if (typeof scheduleNativeTextPreviewRefresh === 'function') scheduleNativeTextPreviewRefresh();
        return entry;
      });
    graphicPreviewPending.set(source, pending);
  }
  return null;
}

async function prepareGraphicPreview(field) {
  const entry = requestGraphicPreview(field);
  if (entry) return entry;
  return graphicPreviewPending.get(getGraphicSource(field));
}

function makeGraphicPreviewNode(field, wPx, hPx, options = {}) {
  const entry = requestGraphicPreview(field);
  if (!entry?.image) {
    const group = new Konva.Group({ name: 'PreviewValue', listening: false });
    group.add(new Konva.Rect({ width: wPx, height: hPx, stroke: '#999', strokeWidth: 1, dash: [4, 3] }));
    group.add(new Konva.Text({ width: wPx, height: hPx, fontSize: 11, align: 'center', verticalAlign: 'middle',
      text: typeof t === 'function' ? t(entry?.error ? 'image.missing' : 'image.loading') : 'Image', fill: '#777' }));
    return group;
  }
  const image = entry.image;
  const resolution = options.resolution || getNativeTextRenderResolution();
  const angle = Number(field.orientation) || 0;
  const swap = angle === 90 || angle === 270;
  const widthDots = Math.max(1, Math.round(Math.fround(Math.fround(swap ? field.geom.h : field.geom.w) * Math.fround(resolution.xRes))));
  const heightDots = Math.max(1, Math.round(Math.fround(Math.fround(swap ? field.geom.w : field.geom.h) * Math.fround(resolution.yRes))));
  if (widthDots * heightDots > GRAPHIC_MAX_PIXELS) return new Konva.Group({ name: 'PreviewValue', listening: false });
  const original = image.getContext('2d').getImageData(0, 0, image.width, image.height).data;
  const ink = new Uint8Array(image.width * image.height);
  for (let index = 0; index < ink.length; index++) ink[index] = original[index * 4] < 128 ? 1 : 0;
  const rotated = rotateGraphicMonochrome(ink, image.width, image.height, angle);
  let drawnWidth = widthDots, drawnHeight = heightDots;
  if (field.graphic?.aspectRatio !== 0) {
    const scale = Math.min(widthDots / rotated.width, heightDots / rotated.height);
    drawnWidth = Math.max(1, Math.round(rotated.width * scale));
    drawnHeight = Math.max(1, Math.round(rotated.height * scale));
  }
  const scaled = resizeGraphicMonochrome(rotated.pixels, rotated.width, rotated.height, drawnWidth, drawnHeight);
  const frame = new Uint8Array(widthDots * heightDots);
  for (let y = 0; y < drawnHeight; y++) frame.set(scaled.subarray(y * drawnWidth, (y + 1) * drawnWidth), y * widthDots);
  // The common scene applies Orientation. Undo the bitmap rotation here after
  // native scaling, keeping the fitted image anchored at the oriented top-left.
  const local = rotateGraphicMonochrome(frame, widthDots, heightDots, (360 - angle) % 360);
  const raster = document.createElement('canvas'); raster.width = local.width; raster.height = local.height;
  const context = raster.getContext('2d');
  const pixels = context.createImageData(local.width, local.height);
  for (let index = 0; index < local.pixels.length; index++) pixels.data[index * 4 + 3] = local.pixels[index] ? 255 : 0;
  context.putImageData(pixels, 0, 0);
  const width = mmToPx(local.width / (swap ? resolution.yRes : resolution.xRes) / 100);
  const height = mmToPx(local.height / (swap ? resolution.xRes : resolution.yRes) / 100);
  const node = new Konva.Shape({ name: 'PreviewValue', width, height, listening: false, perfectDrawEnabled: false,
    sceneFunc(ctx) {
      ctx._context.imageSmoothingEnabled = false;
      ctx.drawImage(raster, 0, 0, width, height);
    },
  });
  node._glyphGraphicRaster = raster;
  return node;
}

function rotateGraphicMonochrome(source, sw, sh, angle) {
  const swap = angle === 90 || angle === 270;
  const width = swap ? sh : sw, height = swap ? sw : sh;
  const pixels = new Uint8Array(width * height);
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    const dx = angle === 90 ? sh - 1 - y : angle === 180 ? sw - 1 - x : angle === 270 ? y : x;
    const dy = angle === 90 ? x : angle === 180 ? sh - 1 - y : angle === 270 ? sw - 1 - x : y;
    pixels[dy * width + dx] = source[y * sw + x];
  }
  return { pixels, width, height };
}

// GDI BLACKONWHITE shrink combines black source pixels. Its half-pixel mapping
// rounds ties down and clips the final source positions. Enlargement instead
// samples destination pixel centers. Keep each axis independent for stretching.
function resizeGraphicMonochrome(source, sw, sh, dw, dh) {
  const horizontal = new Uint8Array(dw * sh);
  for (let y = 0; y < sh; y++) {
    if (dw < sw) {
      for (let x = 0; x < sw; x++) if (source[y * sw + x]) {
        const dx = Math.ceil(x * dw / sw - 0.5);
        if (dx >= 0 && dx < dw) horizontal[y * dw + dx] = 1;
      }
    } else for (let x = 0; x < dw; x++) horizontal[y * dw + x] = source[y * sw + Math.min(sw - 1, Math.floor((x + 0.5) * sw / dw))];
  }
  const result = new Uint8Array(dw * dh);
  if (dh < sh) {
    for (let y = 0; y < sh; y++) {
      const dy = Math.ceil(y * dh / sh - 0.5);
      if (dy < 0 || dy >= dh) continue;
      for (let x = 0; x < dw; x++) if (horizontal[y * dw + x]) result[dy * dw + x] = 1;
    }
  } else for (let y = 0; y < dh; y++) {
    const sy = Math.min(sh - 1, Math.floor((y + 0.5) * sh / dh));
    result.set(horizontal.subarray(sy * dw, (sy + 1) * dw), y * dw);
  }
  return result;
}
