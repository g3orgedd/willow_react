import { getInspectionQrArtwork, type InspectionField } from '../utils/templateInspection';
import { previewTransform } from '../utils/workspacePresentation';

export function InspectionQr({ field, language }: { field: InspectionField; language: 'ru' | 'en' }) {
  const art = getInspectionQrArtwork(field);
  return <g transform={previewTransform(field)}>{art
    ? <path d={art.path} transform={`scale(${field.width / art.total} ${field.height / art.total})`} fill="currentColor" shapeRendering="crispEdges" />
    : <text y="1.2" fontSize="1" fill="var(--md-sys-color-error)">{language === 'ru' ? 'Предпросмотр QR-кода недоступен' : 'QR preview unavailable'}</text>}</g>;
}
