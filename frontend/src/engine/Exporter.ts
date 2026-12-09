import {
  BoardElement,
  ConnectorElement,
  FreehandElement,
  ImageElement,
  ShapeElement,
  StickyNoteElement,
  TextElement,
  getElementBounds,
  getFontById,
  resolveConnectorEndpoints,
} from '@dubheflow/shared';
import { getFreehandSvgPath, renderElement } from './Renderer';

function computeSceneBounds(elements: BoardElement[]) {
  if (elements.length === 0) {
    return { x: 0, y: 0, width: 800, height: 600 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const el of elements) {
    const b = getElementBounds(el);
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.width);
    maxY = Math.max(maxY, b.y + b.height);
  }
  const pad = 48;
  return {
    x: minX - pad,
    y: minY - pad,
    width: Math.max(200, maxX - minX + pad * 2),
    height: Math.max(200, maxY - minY + pad * 2),
  };
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function exportCanvasToPng(
  elements: BoardElement[],
  isDark: boolean,
  filename = 'dubheflow-board.png',
): Promise<void> {
  const bounds = computeSceneBounds(elements);
  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(bounds.width * scale);
  canvas.height = Math.ceil(bounds.height * scale);

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.scale(scale, scale);
  ctx.fillStyle = isDark ? '#0f172a' : '#ffffff';
  ctx.fillRect(0, 0, bounds.width, bounds.height);
  ctx.translate(-bounds.x, -bounds.y);

  const byId = new Map(elements.map((e) => [e.id, e]));
  for (const el of elements) {
    renderElement(ctx, el, byId);
  }

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (blob) triggerDownload(blob, filename);
}

export function exportCanvasToSvg(
  elements: BoardElement[],
  isDark: boolean,
  filename = 'dubheflow-board.svg',
): void {
  const bounds = computeSceneBounds(elements);
  const byId = new Map(elements.map((e) => [e.id, e]));

  const usedFonts = new Set(elements.map((e) => getFontById(e.fontFamily)));
  const fontRules = Array.from(usedFonts)
    .map(
      (f) =>
        `@font-face { font-family: '${f.family}'; src: url('${f.cdnUrl}') format('woff2'); }`,
    )
    .join('\n');

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}" width="${bounds.width}" height="${bounds.height}">`,
  );
  parts.push(`<defs><style>${fontRules}</style></defs>`);
  parts.push(
    `<rect x="${bounds.x}" y="${bounds.y}" width="${bounds.width}" height="${bounds.height}" fill="${isDark ? '#0f172a' : '#ffffff'}" />`,
  );

  for (const el of elements) {
    const opacityAttr = el.opacity < 1 ? ` opacity="${el.opacity}"` : '';
    const fontDef = getFontById(el.fontFamily);

    if (el.type === 'freehand') {
      const pathD = getFreehandSvgPath(el as FreehandElement);
      if (pathD) {
        parts.push(`<path d="${pathD}" fill="${el.strokeColor}"${opacityAttr} />`);
      }
    } else if (el.type === 'sticky') {
      const note = el as StickyNoteElement;
      parts.push(
        `<rect x="${note.x}" y="${note.y}" width="${note.width}" height="${note.height}" rx="${note.cornerRadius}" fill="${note.fillColor}" stroke="${note.strokeColor}" stroke-width="${note.strokeWidth}"${opacityAttr} />`,
      );
      if (note.text) {
        const lines = note.text.split('\n');
        const lh = note.fontSize * note.renderSpec.lineHeightRatio;
        const tspans = lines
          .map(
            (line, i) =>
              `<tspan x="${note.x + note.renderSpec.paddingX}" y="${note.y + note.renderSpec.paddingY + note.fontSize + i * lh}">${escapeXml(line)}</tspan>`,
          )
          .join('');
        parts.push(
          `<text font-family="${escapeXml(fontDef.fallbackStack)}" font-size="${note.fontSize}" fill="${note.textColor}">${tspans}</text>`,
        );
      }
    } else if (el.type === 'shape') {
      const shape = el as ShapeElement;
      const fill = shape.fillColor === 'transparent' ? 'none' : shape.fillColor;
      if (shape.shapeKind === 'rectangle') {
        parts.push(
          `<rect x="${shape.x}" y="${shape.y}" width="${shape.width}" height="${shape.height}" rx="${shape.cornerRadius}" fill="${fill}" stroke="${shape.strokeColor}" stroke-width="${shape.strokeWidth}"${opacityAttr} />`,
        );
      } else if (shape.shapeKind === 'ellipse') {
        parts.push(
          `<ellipse cx="${shape.x + shape.width / 2}" cy="${shape.y + shape.height / 2}" rx="${shape.width / 2}" ry="${shape.height / 2}" fill="${fill}" stroke="${shape.strokeColor}" stroke-width="${shape.strokeWidth}"${opacityAttr} />`,
        );
      } else if (shape.shapeKind === 'diamond') {
        const pts = `${shape.x + shape.width / 2},${shape.y} ${shape.x + shape.width},${shape.y + shape.height / 2} ${shape.x + shape.width / 2},${shape.y + shape.height} ${shape.x},${shape.y + shape.height / 2}`;
        parts.push(
          `<polygon points="${pts}" fill="${fill}" stroke="${shape.strokeColor}" stroke-width="${shape.strokeWidth}"${opacityAttr} />`,
        );
      } else if (shape.shapeKind === 'triangle') {
        const pts = `${shape.x + shape.width / 2},${shape.y} ${shape.x + shape.width},${shape.y + shape.height} ${shape.x},${shape.y + shape.height}`;
        parts.push(
          `<polygon points="${pts}" fill="${fill}" stroke="${shape.strokeColor}" stroke-width="${shape.strokeWidth}"${opacityAttr} />`,
        );
      }
      if (shape.text) {
        parts.push(
          `<text x="${shape.x + shape.width / 2}" y="${shape.y + shape.height / 2}" text-anchor="middle" dominant-baseline="central" font-family="${escapeXml(fontDef.fallbackStack)}" font-size="${shape.fontSize}" fill="${shape.textColor}">${escapeXml(shape.text)}</text>`,
        );
      }
    } else if (el.type === 'connector') {
      const conn = el as ConnectorElement;
      const { start, end } = resolveConnectorEndpoints(conn, byId);
      let d = `M ${start.x} ${start.y} L ${end.x} ${end.y}`;
      if (conn.routeStyle === 'curved') {
        const dx = Math.abs(end.x - start.x) * 0.5;
        const cp1x = start.x + (end.x >= start.x ? dx : -dx);
        const cp2x = end.x - (end.x >= start.x ? dx : -dx);
        d = `M ${start.x} ${start.y} C ${cp1x} ${start.y}, ${cp2x} ${end.y}, ${end.x} ${end.y}`;
      } else if (conn.routeStyle === 'orthogonal') {
        const midX = (start.x + end.x) / 2;
        d = `M ${start.x} ${start.y} L ${midX} ${start.y} L ${midX} ${end.y} L ${end.x} ${end.y}`;
      }
      parts.push(
        `<path d="${d}" fill="none" stroke="${conn.strokeColor}" stroke-width="${conn.strokeWidth}" stroke-linecap="round" stroke-linejoin="round"${opacityAttr} />`,
      );
    } else if (el.type === 'text') {
      const txt = el as TextElement;
      parts.push(
        `<text x="${txt.x + 4}" y="${txt.y + txt.fontSize + 4}" font-family="${escapeXml(fontDef.fallbackStack)}" font-size="${txt.fontSize}" fill="${txt.textColor}"${opacityAttr}>${escapeXml(txt.text)}</text>`,
      );
    } else if (el.type === 'image') {
      const img = el as ImageElement;
      parts.push(
        `<image href="${escapeXml(img.src)}" x="${img.x}" y="${img.y}" width="${img.width}" height="${img.height}" preserveAspectRatio="none"${opacityAttr} />`,
      );
    }
  }

  parts.push('</svg>');
  const blob = new Blob([parts.join('\n')], { type: 'image/svg+xml;charset=utf-8' });
  triggerDownload(blob, filename);
}
