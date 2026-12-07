import { useMemo } from 'react';
import type { InspectionField } from '../utils/templateInspection';
import { previewTransform } from '../utils/workspacePresentation';

type Language = 'ru' | 'en';
type Code128Artwork = {
  path: string; unit: number; barHeight: number; barY: number;
  decorations: Array<{ x: number; y: number; width: number; height: number }>; dotWidth: number; dotHeight: number;
  caption: string; captionHeight: number; captionY: number; captionInset: number; captionFontSize: number; face: string;
};
type Code128Runtime = {
  buildCode128Artwork?: (value: string, barcode: unknown, width: number, height: number, resolution: number, crossResolution: number) => Code128Artwork | null;
};

export function InspectionCode128({ field, barcode, language }: { field: InspectionField; barcode: Element; language: Language }) {
  const art = useMemo(() => {
    const text = (path: string) => barcode.querySelector(path)?.textContent ?? undefined;
    const header = field.source.parentElement?.querySelector('SubHeader');
    const xRes = Number(header?.querySelector('XRes')?.textContent) || .12;
    const yRes = Number(header?.querySelector('YRes')?.textContent) || xRes;
    const sideways = field.orientation % 180 !== 0;
    return (globalThis as Code128Runtime).buildCode128Artwork?.(field.value, {
      quietMargin: text('QuietMargin'), bcH: text('BcH'),
      code128: { mag: text('Mag'), manualEncoding: text('Code128 > ManualCode128Encoding'),
        bearerBars: text('Code128 > BearerBars'), bearerBox: text('Code128 > BearerBox'), hGauge: text('Code128 > HGauge'),
        hr: { displayed: text('HR > HRDisplayed'), position: text('HR > HRPos'), face: text('HRFont > Face') } },
    }, field.width, field.height, sideways ? yRes : xRes, sideways ? xRes : yRes);
  }, [field, barcode]);
  return <g transform={previewTransform(field)}>{art ? <>
    <path d={art.path} transform={`translate(0 ${art.barY}) scale(${art.unit} ${art.barHeight})`} fill="currentColor" shapeRendering="crispEdges" />
    {art.decorations.map((rect, index) => <rect key={index} x={rect.x * art.dotWidth} y={art.barY + rect.y * art.dotHeight}
      width={rect.width * art.dotWidth} height={rect.height * art.dotHeight} fill="currentColor" shapeRendering="crispEdges" />)}
    {art.caption && art.captionHeight > 0 && <text x={field.width / 2} y={art.captionY + art.captionInset} textAnchor="middle" dominantBaseline="text-before-edge"
      fontSize={art.captionFontSize} fontFamily={art.face + ', monospace'} fill="currentColor">{art.caption}</text>}
  </> : <text y="1.2" fontSize="1" fill="var(--md-sys-color-error)">{language === 'ru' ? 'Предпросмотр Code 128 недоступен' : 'Code 128 preview unavailable'}</text>}</g>;
}
