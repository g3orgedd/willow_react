export type InspectionIssue = {
  severity: 'error' | 'warning'; code: string; field?: string; related?: string; detail?: string; subImage?: number;
};
export type InspectionField = {
  name: string; type: string; printed: boolean; x: number; y: number; width: number; height: number;
  orientation: number; value: string; face: string; pitch: number; pitchResolution: number; xMag: number; yMag: number; charSpace: number; bold: boolean; italic: boolean;
  symbol?: string; quiet: number; module: number; segments: { source: string; value: string }[];
  maxChars: number | null; source: Element; subImage: number;
};
export type TemplateInspection = {
  name: string; model: string; widthMm: number; heightMm: number; fields: InspectionField[];
  issues: InspectionIssue[]; document: Document; xRes: number; yRes: number;
};
export type TemplateDifference = { field: string; subImage?: number; property: string; before: string; after: string };

type InspectionCore = { call(method: string, args: unknown): unknown };
type QrArtwork = { total: number; path: string };
const qrArtwork = new WeakMap<InspectionField, QrArtwork | null>();

export function getInspectionQrArtwork(field: InspectionField): QrArtwork | null | undefined {
  if (qrArtwork.has(field)) return qrArtwork.get(field);
  if (field.type !== 'Barcode' || !field.source.querySelector('Barcode > QR')) return undefined;
  const runtime = globalThis as {
    parseFieldNode?: (source: Element) => { barcode?: unknown };
    buildQrArtwork?: (value: string, barcode: unknown) => QrArtwork | null;
  };
  const barcode = runtime.parseFieldNode?.(field.source).barcode;
  if (!barcode || !runtime.buildQrArtwork) return undefined;
  const art = runtime.buildQrArtwork(field.value, barcode);
  qrArtwork.set(field, art);
  return art;
}

function inspectQrFields(fields: InspectionField[], issues: InspectionIssue[]) {
  for (const field of fields) {
    if (getInspectionQrArtwork(field) === null) {
      issues.push({ severity: 'error', code: 'qrCapacity', field: field.name, subImage: field.subImage });
    }
  }
}
const rust = () => (globalThis as typeof globalThis & { glyphRust?: InspectionCore }).glyphRust;
type PortableInspection = Omit<TemplateInspection, 'document' | 'fields'> & {
  fields: Omit<InspectionField, 'source'>[];
};
// DOM nodes stay in the host so existing preview/library callers retain their
// source identity. Only serializable domain values cross the WASM boundary.
function portableInspection(inspection: TemplateInspection) {
  const serializer = new XMLSerializer();
  const { document, fields, ...metadata } = inspection;
  return { ...metadata, documentXml: serializer.serializeToString(document),
    fields: fields.map(({ source, ...field }) => ({ ...field, sourceXml: serializer.serializeToString(source) })) };
}

const child = (node: Element | null, tag: string) => Array.from(node?.children ?? []).find(item => item.tagName === tag) ?? null;
const text = (node: Element | null, tag: string, fallback = '') => child(node, tag)?.textContent ?? fallback;
const number = (node: Element | null, tag: string, fallback = 0) => {
  const value = text(node, tag); return value.trim() && Number.isFinite(Number(value)) ? Number(value) : fallback;
};
const objects = (node: Element) => Array.from(child(node, 'Data')?.children ?? []).filter(item => item.tagName === 'Object')
  .map((item, index) => ({ item, index: Number(item.getAttribute('Index') ?? index) })).sort((a, b) => a.index - b.index).map(item => item.item);

export function decodeTemplateBytes(data: Uint8Array): string {
  if (data[0] === 0xfe && data[1] === 0xff) return new TextDecoder('utf-16be').decode(data);
  const sample = data.subarray(0, 2000);
  let zeros = 0; for (let i = 1; i < sample.length; i += 2) if (sample[i] === 0) zeros++;
  return new TextDecoder(data[0] === 0xff && data[1] === 0xfe || zeros > 20 ? 'utf-16le' : 'utf-8').decode(data);
}

export function inspectTemplate(xml: string, name = ''): TemplateInspection {
  if (xml.length > 8 * 1024 * 1024 || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('XML');
  const core = rust();
  if (core) {
    const document = new DOMParser().parseFromString(xml.replace(/^\uFEFF/, ''), 'application/xml');
    if (document.querySelector('parsererror') || document.documentElement.tagName !== 'ImageDesign') throw new Error('XML');
    const runtime = globalThis as {
      prepareCiffCalculatedData?: unknown; renderTemplateInspectionDataMatrix?: unknown;
      parseFieldNode?: unknown; buildQrArtwork?: unknown;
    };
    const result = core.call('inspection.inspect', { xml, name,
      calculate: typeof runtime.prepareCiffCalculatedData === 'function',
      encode: typeof runtime.renderTemplateInspectionDataMatrix === 'function',
      encodeQr: typeof runtime.parseFieldNode === 'function' && typeof runtime.buildQrArtwork === 'function' }) as PortableInspection;
    const sources = Array.from(document.documentElement.children).filter(node => node.tagName === 'SubImage')
      .flatMap(node => Array.from(node.children).filter(field => field.tagName === 'Field'));
    const fields = result.fields.map((field, index) => ({ ...field, source: sources[index] }));
    return { ...result, document, fields };
  }
  const document = new DOMParser().parseFromString(xml.replace(/^\uFEFF/, ''), 'application/xml');
  const root = document.documentElement;
  if (document.querySelector('parsererror') || root.tagName !== 'ImageDesign') throw new Error('XML');
  const header = child(root, 'Header');
  const subImages = Array.from(root.children).filter(item => item.tagName === 'SubImage');
  if (!subImages.length || !child(subImages[0], 'SubHeader')) throw new Error('XML');
  if (subImages.reduce((sum, image) => sum + Array.from(image.children).filter(node => node.tagName === 'Field').length, 0) > 2000) throw new Error('FIELDS');
  const firstHeader = child(subImages[0], 'SubHeader');
  const model = header?.getAttribute('DesignedFor')?.replace(/\s*-\s*(Continuous|Intermittent)$/i, '') ?? '';
  const issues: InspectionIssue[] = [];
  const units = text(header, 'Units').trim().toLowerCase();
  if (!['', 'hmm', '0'].includes(units)) issues.push({ severity: 'error', code: 'units' });
  const width = number(firstHeader, 'MaxImageWidth', number(firstHeader, 'ImageWidth'));
  const height = number(firstHeader, 'MaxImageHeight', number(firstHeader, 'ImageHeight'));
  const fields: InspectionField[] = [];
  subImages.forEach((subImage, subImageIndex) => {
    const sh = child(subImage, 'SubHeader');
    for (const tag of ['ImageWidth', 'ImageHeight']) {
      if (!/^\d+$/.test(text(sh, tag).trim())) issues.push({ severity: 'error', code: 'dimensions' });
    }
    for (const tag of ['MaxImageWidth', 'MaxImageHeight']) {
      if (child(sh, tag) && !/^\d+$/.test(text(sh, tag).trim())) issues.push({ severity: 'error', code: 'dimensions' });
    }
    const names = new Set<string>();
    for (const node of Array.from(subImage.children).filter(item => item.tagName === 'Field')) {
      const name = node.getAttribute('Name') ?? '';
      if (!name || names.has(name)) issues.push({ severity: 'error', code: 'name', field: name, subImage: subImageIndex });
      names.add(name);
      const data = objects(node), primary = data[0] ?? null;
      const barcode = child(node, 'Barcode'), dm = child(barcode, 'DataMatrix');
      const font = child(child(node, 'Text'), 'Font');
      const normalizedOrientation = ((number(node, 'Orientation') % 360) + 360) % 360;
      const field: InspectionField = {
        name, type: text(node, 'FldType', 'FixedText'), printed: text(node, 'Displayed').trim() !== '0',
        x: number(node, 'X') / 100, y: number(node, 'Y') / 100, width: number(node, 'W') / 100, height: number(node, 'H') / 100,
        orientation: normalizedOrientation, value: text(primary, 'Default', text(node, 'CalcData')),
        face: text(font, 'Face', 'Arial'), pitch: number(font, 'Pitch', 13), xMag: number(font, 'XMag', 100),
        pitchResolution: number(font, 'PitchResolution', 1), yMag: number(font, 'YMag', 100), charSpace: number(font, 'CharSpace'),
        bold: number(child(node, 'Text'), 'Bold') !== 0, italic: number(child(node, 'Text'), 'Italic') !== 0,
        quiet: number(barcode, 'QuietMargin'), module: number(dm, 'ModuleSize', 50) / 100,
        symbol: dm ? text(dm, 'SymbolSize', 'Auto') : undefined,
        segments: dm ? data.map(item => ({ source: child(item, 'SrcField')?.getAttribute('SrcFieldName') ?? '', value: text(item, 'Default') })) : [],
        maxChars: child(primary, 'MaxNoOfChars') ? number(primary, 'MaxNoOfChars') : null,
        source: node, subImage: subImageIndex,
      };
      fields.push(field);
    }
  });
  resolveInspectionValues(fields);
  const lookups = new Map<number, Map<string, InspectionField>>();
  for (const field of fields) {
    const group = lookups.get(field.subImage) ?? new Map<string, InspectionField>();
    group.set(field.name, field); lookups.set(field.subImage, group);
  }
  for (const field of fields) {
    const lookup = lookups.get(field.subImage)!;
    const addIssue = (severity: InspectionIssue['severity'], code: string, detail?: string) => {
      issues.push({ severity, code, field: field.name, subImage: field.subImage, ...(detail === undefined ? {} : { detail }) });
    };
    if (field.symbol) {
      if (!field.value) field.value = field.segments.map(segment => lookup.get(segment.source)?.value ?? segment.value).join('');
      for (const segment of field.segments) if (segment.source && !lookup.has(segment.source)) addIssue('error', 'reference', segment.source);
      issues.push(...checkGs1(field, lookup));
      const encoder = (globalThis as { renderTemplateInspectionDataMatrix?: (value: string, symbol: string) => unknown }).renderTemplateInspectionDataMatrix;
      if (encoder && !encoder(field.value, field.symbol)) addIssue('error', 'capacity');
    } else if (field.maxChars !== null && field.maxChars > 0 && field.value.length > field.maxChars &&
      !(field.source.querySelector('Barcode > QR') && number(objects(field.source)[0] ?? null, 'DataType') === 0 && !field.source.querySelector('Data > Object > VarText'))) {
      addIssue('error', 'length', String(field.maxChars));
    }
    const sourceReference = child(objects(field.source)[0] ?? null, 'SrcField')?.getAttribute('SrcFieldName');
    if (sourceReference && !lookup.has(sourceReference)) addIssue('error', 'reference', sourceReference);
    const offsetReference = child(objects(field.source)[0] ?? null, 'OffsetDate')?.getAttribute('SrcOffset');
    if (offsetReference && !Array.from(header?.children ?? []).some(item => item.tagName === 'DateOffset' && item.getAttribute('Name') === offsetReference)) addIssue('error', 'offset', offsetReference);
    if (!field.printed) continue;
    const sh = child(subImages[field.subImage], 'SubHeader');
    const areaWidth = number(sh, 'MaxImageWidth', number(sh, 'ImageWidth')) / 100;
    const areaHeight = number(sh, 'MaxImageHeight', number(sh, 'ImageHeight')) / 100;
    const bounds = fieldBounds(field);
    if (bounds.x < 0 || bounds.y < 0 || bounds.width <= 0 || bounds.height <= 0 || bounds.x + bounds.width > areaWidth + .001 || bounds.y + bounds.height > areaHeight + .001) {
      addIssue('error', 'bounds');
    }
    if (field.symbol && field.quiet < 1) addIssue('warning', 'quiet');
  }
  const printable = fields.filter(field => field.printed);
  const printableBounds = printable.map(fieldBounds);
  let overlapCount = 0;
  overlaps: for (let i = 0; i < printable.length; i++) for (let j = i + 1; j < printable.length; j++) {
    if (printable[i].subImage !== printable[j].subImage) continue;
    const a = printableBounds[i], b = printableBounds[j];
    if (Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > .01 && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > .01) {
      issues.push({ severity: 'warning', code: 'overlap', field: printable[i].name, related: printable[j].name, subImage: printable[i].subImage });
      if (++overlapCount === 100) break overlaps;
    }
  }
  const modelWidth = model.match(/\((32|53|107)mm\)/i)?.[1];
  const limit = modelWidth === '32' ? 3200 : modelWidth === '53' ? 5333 : modelWidth === '107' ? 10667 : null;
  if (limit !== null && (width > limit || height > 7500)) issues.push({ severity: 'error', code: 'hardware' });
  inspectQrFields(fields, issues);
  return { name, model, widthMm: width / 100, heightMm: height / 100, fields, issues, document, xRes: number(firstHeader, 'XRes', .12), yRes: number(firstHeader, 'YRes', number(firstHeader, 'XRes', .12)) };
}

export function inspectionFontRequest(inspection: TemplateInspection, field: InspectionField) {
  const runtime = globalThis as { getKnownPrinterCapabilities?: (model: string) => { xRes?: number; yRes?: number } | null };
  const capability = runtime.getKnownPrinterCapabilities?.(inspection.model);
  const core = rust();
  if (core) return core.call('inspection.fontRequest', { inspection: { xRes: inspection.xRes, yRes: inspection.yRes },
    field: { ...field, source: undefined }, capability }) as {
    text: string; face: string; pitch: number; pitchResolution: number; xMag: number; yMag: number; charSpace: number;
    bold: boolean; italic: boolean; xRes: number; yRes: number;
  };
  const x = capability?.xRes || inspection.xRes || .12, y = capability?.yRes || capability?.xRes || inspection.yRes || x;
  return { text: field.value, face: field.face, pitch: field.pitch, pitchResolution: field.pitchResolution, xMag: field.xMag,
    yMag: field.yMag, charSpace: field.charSpace, bold: field.bold, italic: field.italic, xRes: Math.round(x * 10000), yRes: Math.round(y * 10000) };
}

export function fieldBounds(field: InspectionField) {
  const core = rust();
  if (core) return core.call('inspection.bounds', { field: { x: field.x, y: field.y, width: field.width, height: field.height, orientation: field.orientation } }) as Pick<InspectionField, 'x' | 'y' | 'width' | 'height'>;
  const sideways = field.orientation === 90 || field.orientation === 270;
  return { x: field.x, y: field.y, width: sideways ? field.height : field.width, height: sideways ? field.width : field.height };
}

function resolveInspectionValues(fields: InspectionField[]) {
  type Model = { name: string; fldType: string; calcData: string; data: Record<string, unknown>; barcode: unknown };
  type Calculated = Map<Model, string | null> & { dataMatrixSegmentValues?: Map<Model, string[] | null> };
  const { prepareCiffCalculatedData: calculate, parseCode128SourceSegments } = globalThis as {
    prepareCiffCalculatedData?: (fields: Model[], now: Date, options: { fieldByName: Map<string, Model>; resolveDynamicValue: (field: Partial<Model>) => string | null }) => Calculated;
    parseCode128SourceSegments?: (field: Element) => unknown[] | null;
  };
  const modelObject = (object: Element | null) => {
    const source = child(object, 'SrcField'), fixed = child(object, 'FixedLen'), variable = child(object, 'VarText');
    return { dataType: child(object, 'DataType') ? number(object, 'DataType') : null, defaultValue: text(object, 'Default'),
      hasVarText: Boolean(variable), userEnterData: text(variable, 'UserEnterData'), staticAttr: object?.getAttribute('Static') ?? null,
      maxChars: number(object, 'MaxNoOfChars'), fixedLen: Boolean(fixed), padChar: text(fixed, 'PadChar', ' '), padMode: text(fixed, 'PadMode'),
      srcField: source?.getAttribute('SrcFieldName') ?? null, startChar: number(source, 'StartChar'), noOfChars: number(source, 'NoOfChars'), selectMode: text(source, 'SelectMode'),
      calendar: text(object, 'Calendar'), locale: text(object, 'Locale'), encryption: text(object, 'Encryption'), srcData: child(object, 'SrcData') ?? undefined };
  };
  const indices = new Set(fields.map(field => field.subImage));
  for (const subImage of indices) {
    const group = fields.filter(field => field.subImage === subImage);
    const models = group.map(field => {
      const dataObjects = objects(field.source);
      const code128Segments = child(child(field.source, 'Barcode'), 'Code128')
        ? parseCode128SourceSegments?.(field.source)
        : null;
      return { name: field.name, fldType: field.type, calcData: text(field.source, 'CalcData', field.value),
        data: { ...modelObject(dataObjects[0] ?? null), hasMultipleDataObjects: dataObjects.length > 1, code128Segments },
        barcode: field.symbol ? { dataMatrix: { symbolSize: field.symbol, segments: dataObjects.map((object, index) => ({ index, ...modelObject(object) })) } } : null };
    });
    let values: Calculated | undefined;
    if (calculate) try { values = calculate(models, new Date(), { fieldByName: new Map(models.map(model => [model.name, model])), resolveDynamicValue: field => field.calcData ?? null }); } catch { /* A standalone browser preview can use stored values. */ }
    group.forEach((field, index) => {
      const resolved = values?.get(models[index]);
      if (resolved !== null && resolved !== undefined) field.value = resolved;
      else if (field.symbol) field.value = field.segments.map(segment => group.find(item => item.name === segment.source)?.value ?? segment.value).join('');
      else if (!['FixedText', 'Barcode'].includes(field.type)) field.value = text(field.source, 'CalcData', field.value);
      const segments = values?.dataMatrixSegmentValues?.get(models[index]);
      if (segments) field.segments = field.segments.map((segment, position) => ({ ...segment, value: segments[position] ?? segment.value }));
    });
  }
}

// Variable-length AIs are checked at the actual CIFF segment boundaries. Guessing
// boundaries from digit sequences would mistake data for an Application Identifier.
function checkGs1(field: InspectionField, lookup: Map<string, InspectionField>): InspectionIssue[] {
  const gs1 = /^~1|^\u00e8/.test(field.value) || /^(true|1)$/i.test(field.source.querySelector('GS1')?.textContent ?? '') || field.segments.some(segment => segment.source === 'GTIN');
  if (!gs1) return [];
  const issues: InspectionIssue[] = [];
  const warn = (code: string, detail?: string) => issues.push({ severity: 'warning', code, field: field.name, detail, subImage: field.subImage });
  if (!field.value.startsWith('~1')) warn('fnc1');
  const segments = field.segments.map(segment => ({ ...segment, value: lookup.get(segment.source)?.value ?? segment.value }));
  const marker = (index: number) => (segments[index]?.value ?? '').replace(/^(?:~1|~d029|\u001d)/, '');
  const sourceIs = (index: number, name: string) => {
    const source = segments[index]?.source ?? '';
    return source === name || (source.startsWith(name) && /^(?:_\d+)+$/.test(source.slice(name.length)));
  };
  const partyCode = marker(0) === '01' && (sourceIs(1, 'GTIN') || sourceIs(1, 'GTIN2')) &&
    marker(2) === '11' && sourceIs(3, 'PRODUCT_DATE');
  for (let i = 0; i < segments.length; i++) {
    const current = segments[i];
    if (!/^C\d+$/.test(current.source)) continue;
    const ai = marker(i);
    if (ai === '01' || ai === '02') {
      const gtin = segments[i + 1]?.value ?? '';
      if (!/^\d{14}$/.test(gtin)) warn('gtin');
      else {
        const expected = (10 - [...gtin.slice(0, 13)].reduce((sum, digit, position) => sum + Number(digit) * (position % 2 ? 1 : 3), 0) % 10) % 10;
        if (expected !== Number(gtin[13])) warn('gtinCheck');
      }
    }
    if (!['10', '21', '91', '92', '93'].includes(ai)) continue;
    const payload = segments[i + 1];
    if (payload && (payload.value.length === 0 || payload.value.length > (ai === '10' || ai === '21' ? 20 : 90))) warn('aiLength', ai);
    const next = segments[i + 2];
    // Glyph party codes allow the box counter directly after the batch.
    if (partyCode && ai === '10' && sourceIs(i + 1, 'SN') && marker(i + 2) === '21' && sourceIs(i + 3, 'BOX_COUNTER')) continue;
    if (next && !/(?:~d029|~1|\u001d)$/.test(payload?.value ?? '') && !/^(?:~d029|~1|\u001d)/.test(next.value)) warn('separator', ai);
  }
  return issues;
}

export function validateTemplateForUpload(xml: string): InspectionIssue[] {
  try { return inspectTemplate(xml).issues; }
  catch (issue) { return [{ severity: 'error', code: issue instanceof Error && issue.message === 'FIELDS' ? 'fields' : 'xml' }]; }
}

const ignored = new Set(['ClStVersionInfo', 'LastDownloaded']);
function canonical(node: Element): string {
  if (ignored.has(node.tagName)) return '';
  // CalcData is derived for Data objects and may change during printer storage.
  if (node.tagName === 'CalcData' && child(node.parentElement, 'Data')) return '';
  const attrs = Array.from(node.attributes).filter(attr => !(attr.name === 'Reference' && !attr.value)).map(attr => [attr.name, attr.value]).sort((a, b) => a[0].localeCompare(b[0]));
  const content = node.children.length ? Array.from(node.children).map(canonical).filter(Boolean) : node.textContent ?? '';
  return JSON.stringify([node.tagName, attrs, content]);
}

function leafSettings(node: Element): Map<string, string> {
  const values = new Map<string, string>();
  function visit(current: Element, path: string) {
    if (ignored.has(current.tagName) || current.tagName === 'CalcData' && child(current.parentElement, 'Data')) return;
    for (const attribute of Array.from(current.attributes)) if (!(attribute.name === 'Reference' && !attribute.value)) values.set(`${path}/@${attribute.name}`, attribute.value);
    if (!current.children.length) values.set(path, current.textContent ?? '');
    else {
      const counts = new Map<string, number>();
      for (const next of Array.from(current.children)) {
        const index = counts.get(next.tagName) ?? 0; counts.set(next.tagName, index + 1);
        const identity = next.getAttribute('Name') ?? next.getAttribute('id');
        const suffix = identity !== null ? `[${identity}]` : next.tagName === 'Object' || next.tagName === 'SubImage' || index > 0 ? `[${next.getAttribute('Index') ?? index}]` : '';
        visit(next, `${path}/${next.tagName}${suffix}`);
      }
    }
  }
  visit(node, node.tagName);
  return values;
}

export function compareTemplates(leftXml: string, rightXml: string): TemplateDifference[] {
  return compareTemplateInspections(inspectTemplate(leftXml), inspectTemplate(rightXml));
}

export function compareTemplateInspections(left: TemplateInspection, right: TemplateInspection): TemplateDifference[] {
  const core = rust();
  if (core) return core.call('inspection.compare', { left: portableInspection(left), right: portableInspection(right) }) as TemplateDifference[];
  const result: TemplateDifference[] = [];
  const add = (field: string, property: string, before: unknown, after: unknown, subImage?: number) => {
    if (before !== after) result.push({ field, subImage, property, before: String(before ?? ''), after: String(after ?? '') });
  };
  add('', 'model', left.model, right.model);
  add('', 'size', `${left.widthMm} × ${left.heightMm}`, `${right.widthMm} × ${right.heightMm}`);
  const key = (field: InspectionField) => `${field.subImage}/${field.name}`;
  const l = new Map(left.fields.map(field => [key(field), field])), r = new Map(right.fields.map(field => [key(field), field]));
  for (const fieldKey of new Set([...l.keys(), ...r.keys()])) {
    const a = l.get(fieldKey), b = r.get(fieldKey), field = (a ?? b)!;
    const changed = (property: string, before: unknown, after: unknown) => add(field.name, property, before, after, field.subImage);
    if (!a || !b) { result.push({ field: field.name, subImage: field.subImage, property: a ? 'removed' : 'added', before: a?.type ?? '', after: b?.type ?? '' }); continue; }
    changed('type', a.type, b.type); changed('value', a.value, b.value); changed('printed', a.printed, b.printed);
    changed('position', `${a.x}; ${a.y}`, `${b.x}; ${b.y}`); changed('size', `${a.width} × ${a.height}`, `${b.width} × ${b.height}`);
    changed('orientation', a.orientation, b.orientation); changed('font', `${a.face}, ${a.pitch}, ${a.xMag}%${a.bold ? ', B' : ''}${a.italic ? ', I' : ''}`, `${b.face}, ${b.pitch}, ${b.xMag}%${b.bold ? ', B' : ''}${b.italic ? ', I' : ''}`);
    if (a.symbol || b.symbol) {
      changed('symbol', a.symbol, b.symbol); changed('module', a.module, b.module); changed('quiet', a.quiet, b.quiet);
      const segments = (field: InspectionField) => field.segments.map(segment => segment.source || segment.value || '—').join(' → ');
      changed('segments', segments(a), segments(b));
    }
    if (canonical(a.source) !== canonical(b.source)) {
      const before = leafSettings(a.source), after = leafSettings(b.source);
      const known = /^Field\/(?:@Name|FldType|Displayed|X|Y|W|H|Orientation|Text\/(?:Bold|Italic)|Text\/Font\/(?:Face|Pitch|XMag)|Barcode\/QuietMargin|Barcode\/DataMatrix\/(?:SymbolSize|ModuleSize)|Data\/Object\[\d+\]\/Default|Data\/Object\[\d+\]\/SrcField\/@SrcFieldName)$/;
      for (const path of new Set([...before.keys(), ...after.keys()])) if (!known.test(path)) changed(path.replace(/^Field\//, ''), before.get(path), after.get(path));
    }
  }
  // GenericSettings, offsets, print mode, subheaders and unknown extension data
  // still matter even when the visual objects compare equal.
  const withoutFields = (inspection: TemplateInspection) => {
    const clone = inspection.document.documentElement.cloneNode(true) as Element;
    clone.querySelectorAll('Field').forEach(node => node.remove()); return canonical(clone);
  };
  if (withoutFields(left) !== withoutFields(right)) {
    const a = left.document.documentElement.cloneNode(true) as Element, b = right.document.documentElement.cloneNode(true) as Element;
    a.querySelectorAll('Field').forEach(node => node.remove()); b.querySelectorAll('Field').forEach(node => node.remove());
    const before = leafSettings(a), after = leafSettings(b);
    for (const path of new Set([...before.keys(), ...after.keys()])) {
      if (/^ImageDesign\/SubImage\[0\]\/SubHeader\/MaxImage(?:Width|Height)$/.test(path) && result.some(item => item.property === 'size' && !item.field)) continue;
      add('', path.replace(/^ImageDesign\//, ''), before.get(path), after.get(path));
    }
  }
  return result;
}

export function inspectionIssueText(issue: InspectionIssue, language: 'ru' | 'en' = 'ru'): string {
  const ru: Record<string, string> = { xml: 'Некорректный XML', units: 'Неподдерживаемые единицы', dimensions: 'Некорректный размер шаблона', name: 'Имя поля пустое или повторяется', reference: 'Поле не найдено', offset: 'Смещение даты не найдено', length: 'Превышена длина', bounds: 'За пределами шаблона', hardware: 'Размер превышает возможности принтера', quiet: 'Нет свободной зоны DataMatrix', overlap: 'Перекрытие', fnc1: 'GS1: нет FNC1 в начале', gtin: 'GTIN: требуется 14 цифр', gtinCheck: 'GTIN: неверная контрольная цифра', separator: 'GS1: нет разделителя после AI', aiLength: 'GS1: неверная длина AI' };
  const en: Record<string, string> = { xml: 'Invalid XML', units: 'Unsupported units', dimensions: 'Invalid template dimensions', name: 'Missing or duplicate field name', reference: 'Missing field', offset: 'Missing date offset', length: 'Maximum length exceeded', bounds: 'Outside template', hardware: 'Size exceeds printer limits', quiet: 'No DataMatrix quiet zone', overlap: 'Overlap', fnc1: 'GS1: missing leading FNC1', gtin: 'GTIN: 14 digits required', gtinCheck: 'GTIN: invalid check digit', separator: 'GS1: missing separator after AI', aiLength: 'GS1: invalid AI length' };
  ru.capacity = 'Данные не помещаются в DataMatrix'; en.capacity = 'Data does not fit DataMatrix';
  ru.qrCapacity = 'Не удалось закодировать данные с указанными параметрами QR-кода'; en.qrCapacity = 'Cannot encode data with the selected QR settings';
  ru.fields = 'В шаблоне больше 2000 полей'; en.fields = 'Template contains more than 2000 fields';
  return [issue.field, (language === 'ru' ? ru : en)[issue.code] ?? issue.code, issue.related ?? issue.detail].filter(Boolean).join(' · ');
}
