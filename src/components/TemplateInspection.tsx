import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { compareTemplateInspections, fieldBounds, inspectTemplate, inspectionFontRequest, inspectionIssueText, validateTemplateForUpload, type InspectionField, type TemplateDifference, type TemplateInspection } from '../utils/templateInspection';
import { ModalCloseButton } from './ModalCloseButton';
import { InspectionCode128 } from './InspectionCode128';
import { InspectionQr } from './InspectionQr';
import type { InspectionIssue } from '../utils/templateInspection';
import './TemplateInspection.css';
import { previewTransform, previewMatrix, previewFields, previewFontGeometry, previewPrintedViewBox } from '../utils/workspacePresentation';

type Language = 'ru' | 'en';
const languageNow = (): Language => document.documentElement.lang === 'ru' ? 'ru' : 'en';
type EncoderRuntime = { renderTemplateInspectionDataMatrix?: (value: string, symbol: string) => (number | boolean)[][] | null };
type NativeImage = { url: string; path?: string | null; width: number; height: number; scaleX: number; scaleY: number; x: number; y: number };
const isInspectionGraphic = (field: InspectionField) => /^(?:Static|Variable|Embedded)Graphic$/.test(field.type) || Boolean(field.source.querySelector('Graphic'));
type GraphicRuntime = {
  getKnownPrinterCapabilities?: (model: string) => { xRes?: number; yRes?: number } | null;
  prepareGraphicPreview?: (field: unknown) => Promise<{ image?: HTMLCanvasElement | null } | undefined>;
  makeGraphicPreviewNode?: (field: unknown, width: number, height: number, options: { resolution: { xRes: number; yRes: number } }) => { _glyphGraphicRaster?: HTMLCanvasElement; destroy(): void };
};

function fieldTransform(field: InspectionField): string { return previewTransform(field); }

function FieldPreview({ field, nativeImage, language, rasterFilter }: { field: InspectionField; nativeImage?: NativeImage; language: Language; rasterFilter?: string }) {
  const result = useMemo(() => field.symbol ? (globalThis as EncoderRuntime).renderTemplateInspectionDataMatrix?.(field.value, field.symbol) ?? null : null, [field.symbol, field.value]);
  if (isInspectionGraphic(field)) return <g transform={fieldTransform(field)}>{nativeImage
    ? <image href={nativeImage.url} x="0" y="0" width={nativeImage.width} height={nativeImage.height} preserveAspectRatio="none" imageRendering="pixelated" filter={rasterFilter} />
    : <><rect width={field.width} height={field.height} fill="none" stroke="#777" strokeWidth=".08" /><text y="1.2" fontSize="1" fill="currentColor">{field.name}</text></>}</g>;
  if (field.symbol) {
    if (!result) return <g transform={fieldTransform(field)}><rect width={field.width} height={field.height} fill="none" stroke="var(--md-sys-color-error)" strokeWidth=".08" /><text x=".15" y="1.1" fontSize=".9" fill="var(--md-sys-color-error)">{language === 'ru' ? 'Нет предпросмотра' : 'Preview unavailable'}</text></g>;
    const { unit, path } = previewMatrix(field, result);
    return <g transform={fieldTransform(field)}><path transform={`scale(${unit})`} d={path} fill="currentColor" shapeRendering="crispEdges" /></g>;
  }
  const code128 = field.type === 'Barcode' ? field.source.querySelector('Barcode > Code128') : null;
  if (field.type === 'Barcode' && field.source.querySelector('Barcode > QR')) return <InspectionQr field={field} language={language} />;
  if (code128?.parentElement) return <InspectionCode128 field={field} barcode={code128.parentElement} language={language} />;
  if (field.type === 'Barcode' || field.type === 'Bitmap' || field.type === 'Image') return <g transform={fieldTransform(field)}><rect width={field.width} height={field.height} fill="none" stroke="#777" strokeWidth=".08" /><text y="1.2" fontSize="1" fill="currentColor">{field.name}</text></g>;
  return <g transform={fieldTransform(field)}>
    {nativeImage ? nativeImage.path ? <path d={nativeImage.path} transform={`translate(${nativeImage.x} ${nativeImage.y}) scale(${nativeImage.scaleX} ${nativeImage.scaleY})`} fill="currentColor" /> : <image href={nativeImage.url} x={nativeImage.x} y={nativeImage.y} width={nativeImage.width} height={nativeImage.height} preserveAspectRatio="none" filter={rasterFilter} /> :
      <text x="0" y="0" dominantBaseline="text-before-edge" fontSize={Math.max(.1, field.height)} fontFamily={field.face} fontWeight={field.bold ? 700 : 400} fontStyle={field.italic ? 'italic' : 'normal'} textLength={field.width || undefined} lengthAdjust="spacingAndGlyphs" fill="currentColor">{field.value}</text>}
  </g>;
}

function usePreviewFonts(inspected: TemplateInspection | null) {
  const [nativeImages, setNativeImages] = useState<Record<string, NativeImage>>({});
  useEffect(() => {
    let active = true; setNativeImages({});
    if (!inspected) return;
    // A short worker queue prevents large templates from flooding the font IPC.
    const fields = previewFields(inspected.fields.filter(field => !isInspectionGraphic(field)), 'fonts');
    void (async () => {
      const result: Record<string, NativeImage> = {};
      const runtime = globalThis as GraphicRuntime;
      const capabilities = runtime.getKnownPrinterCapabilities?.(inspected.model);
      for (const field of inspected.fields.filter(field => field.printed && isInspectionGraphic(field))) {
        if (!active) return;
        try {
          const graphic = field.source.querySelector('Graphic');
          const model = { fldType: field.type, calcData: field.value, data: { defaultValue: field.value }, orientation: field.orientation,
            geom: { x: field.x * 100, y: field.y * 100, w: field.width * 100, h: field.height * 100 },
            graphic: { aspectRatio: Number(graphic?.querySelector('AspectRatio')?.textContent ?? 1) } };
          const entry = await runtime.prepareGraphicPreview?.(model);
          if (!active) return;
          if (!entry?.image || !runtime.makeGraphicPreviewNode) continue;
          const xRes = capabilities?.xRes || inspected.xRes || .12;
          const resolution = { xRes, yRes: capabilities?.yRes || capabilities?.xRes || inspected.yRes || xRes };
          const node = runtime.makeGraphicPreviewNode(model, field.width, field.height, { resolution });
          try {
            const raster = node._glyphGraphicRaster;
            const swap = field.orientation === 90 || field.orientation === 270;
            if (raster) result[`${field.subImage}/${field.name}`] = { url: raster.toDataURL('image/png'),
              width: raster.width / (swap ? resolution.yRes : resolution.xRes) / 100, height: raster.height / (swap ? resolution.xRes : resolution.yRes) / 100,
              scaleX: 1, scaleY: 1, x: 0, y: 0 };
          } finally { node.destroy(); }
        } catch { /* Keep a named image placeholder when its source is unavailable. */ }
      }
      for (const field of fields) {
        if (!active) return;
        if (!window.glyphFonts) break;
        try {
          const request = inspectionFontRequest(inspected, field);
          const font = await window.glyphFonts!.render(request);
          const placement = previewFontGeometry(field, font, request);
          if (font.dataUrl || font.outlinePath) result[`${field.subImage}/${field.name}`] = { url: font.dataUrl, path: font.outlinePath, ...placement };
        } catch { /* Browser text is available when a native font cannot render. */ }
      }
      if (active) setNativeImages(result);
    })();
    return () => { active = false; };
  }, [inspected]);
  return nativeImages;
}

type PreviewFit = 'page' | 'objects';

function printedViewBox(fields: InspectionField[], width: number, height: number) { return previewPrintedViewBox(fields, width, height); }

export function TemplatePreview({ xml, name = '', language = languageNow(), fit }: { xml: string; name?: string; language?: Language; fit?: PreviewFit }) {
  const inspected = useMemo(() => { try { return inspectTemplate(xml, name); } catch { return null; } }, [xml, name]);
  return <InspectedPreview inspected={inspected} name={name} language={language} fit={fit} />;
}

function InspectedPreview({ inspected, name, language, fit }: { inspected: TemplateInspection | null; name?: string; language: Language; fit?: PreviewFit }) {
  const nativeImages = usePreviewFonts(inspected);
  if (!inspected) return <div className="templateInspection__empty" role="status">{language === 'ru' ? 'Не удалось прочитать шаблон' : 'Could not read template'}</div>;
  const width = Math.max(.01, inspected.widthMm), height = Math.max(.01, inspected.heightMm);
  const fields = previewFields(inspected.fields, 'printed');
  const objects = fit === 'objects' ? printedViewBox(fields, width, height) : null;
  const frame = objects ?? { x: 0, y: 0, width, height };
  const ratio = frame.width / frame.height;
  // Fitted previews measure their sheet wrapper in both axes.
  const sheetWidth = fit ? `min(100%, ${100 * ratio}cqh)` : `min(100%, ${220 * ratio}px)`;
  return <section className="templateInspection" aria-label={language === 'ru' ? 'Предпросмотр' : 'Preview'}>
    <div className="templateInspection__meta"><strong title={name}>{name}</strong><span>{inspected.model}</span><span>{inspected.widthMm} × {inspected.heightMm} {language === 'ru' ? 'мм' : 'mm'}</span></div>
    <div className="templateInspection__sheetWrap"><svg role="img" aria-label={name || (language === 'ru' ? 'Шаблон' : 'Template')} className="templateInspection__sheet" viewBox={`${frame.x} ${frame.y} ${frame.width} ${frame.height}`} width={frame.width * 10} height={frame.height * 10} style={{ aspectRatio: `${frame.width} / ${frame.height}`, width: sheetWidth }}>
      <rect width={width} height={height} fill="white" />
      {fields.map((field, index) => <FieldPreview key={`${field.name}/${index}`} field={field} nativeImage={nativeImages[`${field.subImage}/${field.name}`]} language={language} />)}
    </svg></div>
  </section>;
}

function TemplateOverlay({ left, right, differences, leftName, rightName, language }: { left: TemplateInspection; right: TemplateInspection; differences: TemplateDifference[]; leftName?: string; rightName?: string; language: Language }) {
  const leftImages = usePreviewFonts(left), rightImages = usePreviewFonts(right);
  const changed = new Set(differences.filter(item => item.subImage === 0).map(item => item.field));
  const before = previewFields(left.fields, 'printed');
  const after = previewFields(right.fields, 'printed');
  const width = Math.max(.01, left.widthMm, right.widthMm), height = Math.max(.01, left.heightMm, right.heightMm);
  const differentSize = left.widthMm !== right.widthMm || left.heightMm !== right.heightMm;
  const clipId = useId();
  const distinctNames = leftName !== rightName;
  const beforeLabel = (distinctNames && leftName) || (language === 'ru' ? 'До' : 'Before');
  const afterLabel = (distinctNames && rightName) || (language === 'ru' ? 'После' : 'After');
  return <div className="templateComparison__overlay">
    <div className="templateComparison__legend"><span className="templateComparison__before" title={beforeLabel}>{beforeLabel}</span><span className="templateComparison__after" title={afterLabel}>{afterLabel}</span></div>
    <div className="templateInspection__sheetWrap"><svg role="img" aria-label={language === 'ru' ? 'Наложение шаблонов' : 'Template overlay'} className="templateInspection__sheet" viewBox={`0 0 ${width} ${height}`} width={width * 10} height={height * 10} style={{ aspectRatio: `${width} / ${height}`, width: `min(100%, ${220 * width / height}px)` }}>
      <defs>
        <clipPath id={`${clipId}-before`}><rect width={Math.max(0, left.widthMm)} height={Math.max(0, left.heightMm)} /></clipPath>
        <clipPath id={`${clipId}-after`}><rect width={Math.max(0, right.widthMm)} height={Math.max(0, right.heightMm)} /></clipPath>
        {(['before', 'after'] as const).map(side => <filter key={side} id={`${clipId}-${side}-tint`} className={`templateComparison__${side}`} colorInterpolationFilters="sRGB">
          <feFlood floodColor="currentColor" /><feComposite in2="SourceAlpha" operator="in" />
        </filter>)}
      </defs>
      <rect width={width} height={height} fill="white" />
      <g clipPath={`url(#${clipId}-after)`}>
        {after.filter(field => !changed.has(field.name)).map((field, index) => <FieldPreview key={index} field={field} nativeImage={rightImages[`0/${field.name}`]} language={language} />)}
      </g>
      {([{ fields: before, images: leftImages, side: 'before', paper: left }, { fields: after, images: rightImages, side: 'after', paper: right }] as const).map(({ fields, images, side, paper }) => <g key={side} className={`templateComparison__${side}`}>
        {differentSize && <rect className="templateComparison__paperOutline" width={Math.max(0, paper.widthMm)} height={Math.max(0, paper.heightMm)} vectorEffect="non-scaling-stroke" />}
        <g clipPath={`url(#${clipId}-${side})`}>
          {fields.filter(field => changed.has(field.name)).map((field, index) => <g key={index} data-field={field.name}>
            <FieldPreview field={field} nativeImage={images[`0/${field.name}`]} language={language} rasterFilter={`url(#${clipId}-${side}-tint)`} />
            <rect className="templateComparison__fieldOutline" {...fieldBounds(field)} vectorEffect="non-scaling-stroke" />
          </g>)}
        </g>
      </g>)}
    </svg></div>
  </div>;
}

export function TemplateComparison({ leftXml, rightXml, leftName, rightName, language = languageNow(), inlineTable = false }: { leftXml: string; rightXml: string; leftName?: string; rightName?: string; language?: Language; inlineTable?: boolean }) {
  const comparison = useMemo(() => {
    try {
      const left = inspectTemplate(leftXml), right = inspectTemplate(rightXml);
      return { left, right, differences: compareTemplateInspections(left, right) };
    } catch { return null; }
  }, [leftXml, rightXml]);
  const [overlay, setOverlay] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const properties: Record<string, string> = language === 'ru' ? { model: 'Принтер', size: 'Размер', type: 'Тип', value: 'Значение', printed: 'Печать', position: 'Положение', orientation: 'Поворот', font: 'Шрифт', dataMatrix: 'DataMatrix', settings: 'Настройки', added: 'Добавлено', removed: 'Удалено' } : { model: 'Printer', size: 'Size', type: 'Type', value: 'Value', printed: 'Print', position: 'Position', orientation: 'Rotation', font: 'Font', dataMatrix: 'DataMatrix', settings: 'Settings', added: 'Added', removed: 'Removed' };
  Object.assign(properties, language === 'ru' ? { symbol: 'Формат', module: 'Модуль', quiet: 'Свободная зона', segments: 'Сегменты', 'Text/Font/CharSpace': 'Межсимвольный интервал', 'Text/Font/PitchResolution': 'Единицы шрифта', 'Text/Font/YMag': 'Масштаб по высоте' } : { symbol: 'Format', module: 'Module', quiet: 'Quiet zone', segments: 'Segments', 'Text/Font/CharSpace': 'Character spacing', 'Text/Font/PitchResolution': 'Font units', 'Text/Font/YMag': 'Vertical scale' });
  const displayValue = (value: string, property: string) => value.includes('##ASCII##') ? (language === 'ru' ? 'Встроенное изображение' : 'Embedded image') : property === 'printed' ? value === 'true' ? language === 'ru' ? 'Да' : 'Yes' : language === 'ru' ? 'Нет' : 'No' : value || '—';
  if (!comparison) return <div role="alert">{language === 'ru' ? 'Не удалось сравнить шаблоны' : 'Could not compare templates'}</div>;
  const { left, right, differences } = comparison;
  const table = <div className="templateComparison__tableWrap" tabIndex={0} aria-label={language === 'ru' ? 'Таблица отличий' : 'Differences table'}><table className="templateComparison__table"><colgroup><col className="templateComparison__fieldColumn" /><col className="templateComparison__propertyColumn" /><col className="templateComparison__valueColumn" /><col className="templateComparison__valueColumn" /></colgroup><thead><tr><th scope="col">{language === 'ru' ? 'Поле' : 'Field'}</th><th scope="col">{language === 'ru' ? 'Параметр' : 'Parameter'}</th><th scope="col" className="templateComparison__fileHeader" title={leftName}>{leftName || (language === 'ru' ? 'Слева' : 'Left')}</th><th scope="col" className="templateComparison__fileHeader" title={rightName}>{rightName || (language === 'ru' ? 'Справа' : 'Right')}</th></tr></thead><tbody>{differences.map((difference, index) => <tr key={index}><td>{difference.field || (language === 'ru' ? 'Шаблон' : 'Template')}</td><td>{properties[difference.property] ?? difference.property}</td><td><del>{displayValue(difference.before, difference.property)}</del></td><td><ins>{displayValue(difference.after, difference.property)}</ins></td></tr>)}</tbody></table></div>;
  return <section className="templateComparison" aria-label={language === 'ru' ? 'Сравнение шаблонов' : 'Compare templates'}>
    <div className="templateComparison__actions">
      <div className="fieldFilter snLengthSelector" role="group" aria-label={language === 'ru' ? 'Вид сравнения' : 'Comparison view'}>
        <button className={'fieldFilter__button' + (!overlay ? ' fieldFilter__button--active' : '')} type="button" aria-pressed={!overlay} onClick={() => setOverlay(false)}>{language === 'ru' ? 'Раздельно' : 'Separate'}</button>
        <button className={'fieldFilter__button' + (overlay ? ' fieldFilter__button--active' : '')} type="button" aria-pressed={overlay} onClick={() => setOverlay(true)}>{language === 'ru' ? 'Наложение' : 'Overlay'}</button>
      </div>
      {!inlineTable && differences.length > 0 && <button ref={trigger} className="btn btn--tonal" type="button" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>{language === 'ru' ? 'Отличия' : 'Differences'}</button>}
    </div>
    {overlay ? <TemplateOverlay {...{ left, right, differences, leftName, rightName, language }} /> : <div className="templateComparison__previews"><InspectedPreview inspected={left} name={leftName} language={language} /><InspectedPreview inspected={right} name={rightName} language={language} /></div>}
    {!differences.length ? <div role="status" className="templateInspection__empty">{language === 'ru' ? 'Шаблоны совпадают' : 'Templates match'}</div> : inlineTable ? table : <dialog ref={dialog} className="templateDifferencesDialog" aria-labelledby={titleId} onKeyDown={event => event.stopPropagation()} onCancel={event => event.stopPropagation()} onClose={event => { event.stopPropagation(); trigger.current?.focus({ preventScroll: true }); }} onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}>
      <div className="modal__card surface-card appDialogControls templateDifferences">
        <header className="modal__topline"><h3 id={titleId} className="modal__title">{language === 'ru' ? 'Отличия шаблонов' : 'Template differences'}</h3><ModalCloseButton label={language === 'ru' ? 'Закрыть' : 'Close'} onClick={() => dialog.current?.close()} /></header>
        {table}
      </div>
    </dialog>}
  </section>;
}

export function TemplateChecks({ xml, language = languageNow(), onSelectIssue }: { xml: string; language?: Language; onSelectIssue?: (issue: InspectionIssue) => void }) {
  const issues = useMemo(() => validateTemplateForUpload(xml), [xml]);
  return <section className="templateChecks" aria-label={language === 'ru' ? 'Проверка' : 'Check'}>
    {!issues.length ? <div role="status">{language === 'ru' ? 'Ошибок нет' : 'No errors'}</div> : <ul>{issues.map((issue, index) => {
      const content = <><span className="templateChecks__marker" aria-hidden="true">{issue.severity === 'error' ? '×' : '!'}</span>{inspectionIssueText(issue, language)}</>;
      const canSelect = onSelectIssue && issue.field && !issue.subImage && issue.code !== 'name';
      return <li key={index} className={`templateChecks__${issue.severity}`}>{canSelect
        ? <button className="inspectorMenuItem templateChecks__issue" type="button" onClick={() => onSelectIssue(issue)}>{content}</button>
        : content}</li>;
    })}</ul>}
  </section>;
}
