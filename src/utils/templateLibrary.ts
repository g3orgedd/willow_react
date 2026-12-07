import { inspectTemplate, inspectionFontRequest } from './templateInspection';

type ClStTemplate = { dateOffsetCount: number; subImages: { fields: { name: string; fldType: string; calculatedData: string }[] }[] };
type ClStRuntime = {
  decodeClStVersionInfo(value: string, options: { dateOffsetCount: number; subImageCount: number; fieldCount: number }): { includeFileMetadata: boolean };
  generateClStVersionInfo(template: ClStTemplate, now: Date, options: { sourcePath: string; includeFileMetadata: boolean }): string | null;
};

const children = (element: Element, tag: string) => Array.from(element.children).filter(child => child.tagName === tag);
const value = (element: Element, tag: string) => children(element, tag)[0]?.textContent ?? '';

export async function prepareTemplateLibraryCopy(xml: string, name: string, changes: { field: string; image: number; after: string }[]) {
  const inspected = inspectTemplate(xml, name);
  const fonts = window.glyphFonts;
  if (window.glyphRust) {
    const plan = window.glyphRust.call('libraryPreparation.plan', { xml, changes, fonts: Boolean(fonts), issues: inspected.issues,
      fields: inspected.fields.map(({ source: _source, ...field }) => field),
    }) as { requests: number[]; template: ClStTemplate; original: string; counts: { dateOffsetCount: number; subImageCount: number; fieldCount: number } };
    for (const index of plan.requests) {
      const field = inspected.fields[index];
      const request = inspectionFontRequest(inspected, field);
      const measured = await fonts!.render(request);
      window.glyphRust.call('libraryPreparation.measurement', { field: { width: field.width, height: field.height }, request, measured: { width: measured.width, height: measured.height } });
    }
    const runtime = globalThis as unknown as ClStRuntime;
    const includeFileMetadata = plan.original ? runtime.decodeClStVersionInfo(plan.original, plan.counts).includeFileMetadata : false;
    const token = runtime.generateClStVersionInfo(plan.template, new Date(), { sourcePath: name, includeFileMetadata });
    if (!token) throw new Error('LIBRARY_VALUE');
    return token;
  }
  for (const change of changes) {
    const fields = inspected.fields.filter(field => field.name === change.field && field.subImage === change.image - 1);
    if (fields.length !== 1) throw new Error('LIBRARY_VALUE');
    const field = fields[0];
    if (!field.printed || !change.after) continue;
    if (!fonts || field.value !== change.after || inspected.issues.some(issue => issue.code === 'bounds' && issue.field === field.name)) throw new Error('LIBRARY_GEOMETRY');
    const request = inspectionFontRequest(inspected, field);
    const measured = await fonts.render(request);
    const width = Math.round(measured.width * 10000 / request.xRes);
    const height = Math.round(measured.height * 10000 / request.yRes);
    if (!(width > 0 && height > 0 && width <= Math.round(field.width * 100) && height <= Math.round(field.height * 100))) throw new Error('LIBRARY_GEOMETRY');
  }

  const root = inspected.document.documentElement;
  const header = children(root, 'Header')[0];
  if (!header) throw new Error('LIBRARY_VALUE');
  const template: ClStTemplate = {
    dateOffsetCount: children(header, 'DateOffset').length,
    subImages: children(root, 'SubImage').map(image => ({ fields: children(image, 'Field').map(field => ({
      name: field.getAttribute('Name') ?? '', fldType: value(field, 'FldType'), calculatedData: value(field, 'CalcData'),
    })) })),
  };
  const runtime = globalThis as unknown as ClStRuntime;
  const original = value(header, 'ClStVersionInfo').trim();
  const includeFileMetadata = original ? runtime.decodeClStVersionInfo(original, {
    dateOffsetCount: template.dateOffsetCount, subImageCount: template.subImages.length,
    fieldCount: template.subImages.reduce((count, image) => count + image.fields.length, 0),
  }).includeFileMetadata : false;
  const token = runtime.generateClStVersionInfo(template, new Date(), { sourcePath: name, includeFileMetadata });
  if (!token) throw new Error('LIBRARY_VALUE');
  return token;
}
