import getStroke from 'perfect-freehand';
import {
  BoardElement,
  ConnectorElement,
  FreehandElement,
  ImageElement,
  Point2D,
  ShapeElement,
  StickyNoteElement,
  TextElement,
  getAnchorPoints,
  getElementBounds,
  resolveCanvasFontString,
  resolveConnectorEndpoints,
} from '@dubheflow/shared';
import type { OnlinePeer } from '../stores/board';
import { fontManager } from './FontManager';

export interface CameraState {
  x: number;
  y: number;
  zoom: number;
}

export interface RenderContextOptions {
  camera: CameraState;
  viewportWidth: number;
  viewportHeight: number;
  isDark: boolean;
  elements: BoardElement[];
  elementsById: Map<string, BoardElement>;
  selectedIds: Set<string>;
  hoveredAnchor: Point2D | null;
  draftElement: BoardElement | null;
  peers: OnlinePeer[];
  onImageLoaded?: () => void;
}

const imageCache = new Map<string, HTMLImageElement>();

export function buildFreehandPath2D(el: FreehandElement): Path2D {
  const inputPoints = el.points.map((p) => [p.x, p.y, p.pressure ?? 0.5]);
  const outline = getStroke(inputPoints, {
    size: Math.max(2, el.strokeWidth * 2.2),
    thinning: el.thinning,
    smoothing: el.smoothing,
    streamline: el.streamline,
    simulatePressure: true,
  });

  const path = new Path2D();
  if (outline.length === 0) return path;

  path.moveTo(outline[0][0], outline[0][1]);
  for (let i = 0; i < outline.length; i++) {
    const [x0, y0] = outline[i];
    const [x1, y1] = outline[(i + 1) % outline.length];
    path.quadraticCurveTo(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
  }
  path.closePath();
  return path;
}

export function getFreehandSvgPath(el: FreehandElement): string {
  const inputPoints = el.points.map((p) => [el.x + p.x, el.y + p.y, p.pressure ?? 0.5]);
  const outline = getStroke(inputPoints, {
    size: Math.max(2, el.strokeWidth * 2.2),
    thinning: el.thinning,
    smoothing: el.smoothing,
    streamline: el.streamline,
    simulatePressure: true,
  });
  if (outline.length === 0) return '';
  const d: string[] = [`M ${outline[0][0].toFixed(2)} ${outline[0][1].toFixed(2)}`];
  for (let i = 0; i < outline.length; i++) {
    const [x0, y0] = outline[i];
    const [x1, y1] = outline[(i + 1) % outline.length];
    d.push(`Q ${x0.toFixed(2)} ${y0.toFixed(2)} ${((x0 + x1) / 2).toFixed(2)} ${((y0 + y1) / 2).toFixed(2)}`);
  }
  d.push('Z');
  return d.join(' ');
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/**
 * Deterministic CJK + Latin line wrapping using Canvas text measurement.
 * Guarantees consistent line breaks across Canvas 2D and SVG export.
 */
export function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  if (!text) return [];
  const paragraphs = text.split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    if (!para) {
      lines.push('');
      continue;
    }
    let current = '';
    for (const ch of para) {
      const next = current + ch;
      if (ctx.measureText(next).width > maxWidth && current.length > 0) {
        lines.push(current);
        current = ch;
      } else {
        current = next;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  width: number,
  height: number,
  fontFamily: string,
  fontSize: number,
  color: string,
  align: 'left' | 'center' | 'right',
  lineHeightRatio: number,
  paddingX: number,
  paddingY: number,
  verticalCenter: boolean,
) {
  if (!text) return;
  void fontManager.ensureFont(fontFamily, fontSize);
  ctx.save();
  ctx.font = resolveCanvasFontString(fontFamily, fontSize, 400);
  ctx.fillStyle = color;
  ctx.textBaseline = 'top';
  ctx.textAlign = align;

  const innerW = Math.max(20, width - paddingX * 2);
  const lines = wrapTextLines(ctx, text, innerW);
  const lineHeight = fontSize * lineHeightRatio;
  const totalHeight = lines.length * lineHeight;

  let startY = y + paddingY;
  if (verticalCenter) {
    startY = y + Math.max(paddingY, (height - totalHeight) / 2);
  }

  let anchorX = x + paddingX;
  if (align === 'center') anchorX = x + width / 2;
  if (align === 'right') anchorX = x + width - paddingX;

  ctx.beginPath();
  ctx.rect(x, y, width, height);
  ctx.clip();

  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], anchorX, startY + i * lineHeight);
  }
  ctx.restore();
}

function drawArrowHead(
  ctx: CanvasRenderingContext2D,
  from: Point2D,
  to: Point2D,
  size: number,
  color: string,
) {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(to.x, to.y);
  ctx.lineTo(to.x - size * Math.cos(angle - Math.PI / 6), to.y - size * Math.sin(angle - Math.PI / 6));
  ctx.lineTo(to.x - size * Math.cos(angle + Math.PI / 6), to.y - size * Math.sin(angle + Math.PI / 6));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export function renderElement(
  ctx: CanvasRenderingContext2D,
  el: BoardElement,
  elementsById: Map<string, BoardElement>,
  onImageLoaded?: () => void,
) {
  ctx.save();
  ctx.globalAlpha = el.opacity;
  ctx.lineCap = el.renderSpec.strokeLineCap;
  ctx.lineJoin = el.renderSpec.strokeLineJoin;

  switch (el.type) {
    case 'freehand': {
      ctx.translate(el.x, el.y);
      ctx.fillStyle = el.strokeColor;
      ctx.fill(buildFreehandPath2D(el));
      break;
    }

    case 'sticky': {
      const note = el as StickyNoteElement;
      if (note.shadow) {
        ctx.shadowColor = 'rgba(15, 23, 42, 0.18)';
        ctx.shadowBlur = 16;
        ctx.shadowOffsetY = 6;
      }
      drawRoundedRect(ctx, note.x, note.y, note.width, note.height, note.cornerRadius);
      ctx.fillStyle = note.fillColor;
      ctx.fill();
      ctx.shadowColor = 'transparent';
      if (note.strokeWidth > 0 && note.strokeColor !== 'transparent') {
        ctx.strokeStyle = note.strokeColor;
        ctx.lineWidth = note.strokeWidth;
        ctx.stroke();
      }
      drawWrappedText(
        ctx,
        note.text,
        note.x,
        note.y,
        note.width,
        note.height,
        note.fontFamily,
        note.fontSize,
        note.textColor,
        note.textAlign,
        note.renderSpec.lineHeightRatio,
        note.renderSpec.paddingX,
        note.renderSpec.paddingY,
        false,
      );
      break;
    }

    case 'shape': {
      const shape = el as ShapeElement;
      ctx.beginPath();
      if (shape.shapeKind === 'rectangle') {
        drawRoundedRect(ctx, shape.x, shape.y, shape.width, shape.height, shape.cornerRadius);
      } else if (shape.shapeKind === 'ellipse') {
        ctx.ellipse(
          shape.x + shape.width / 2,
          shape.y + shape.height / 2,
          Math.max(1, shape.width / 2),
          Math.max(1, shape.height / 2),
          0,
          0,
          Math.PI * 2,
        );
      } else if (shape.shapeKind === 'diamond') {
        ctx.moveTo(shape.x + shape.width / 2, shape.y);
        ctx.lineTo(shape.x + shape.width, shape.y + shape.height / 2);
        ctx.lineTo(shape.x + shape.width / 2, shape.y + shape.height);
        ctx.lineTo(shape.x, shape.y + shape.height / 2);
        ctx.closePath();
      } else if (shape.shapeKind === 'triangle') {
        ctx.moveTo(shape.x + shape.width / 2, shape.y);
        ctx.lineTo(shape.x + shape.width, shape.y + shape.height);
        ctx.lineTo(shape.x, shape.y + shape.height);
        ctx.closePath();
      }

      if (shape.fillColor && shape.fillColor !== 'transparent') {
        ctx.fillStyle = shape.fillColor;
        ctx.fill();
      }
      ctx.strokeStyle = shape.strokeColor;
      ctx.lineWidth = shape.strokeWidth;
      ctx.stroke();

      if (shape.text) {
        drawWrappedText(
          ctx,
          shape.text,
          shape.x,
          shape.y,
          shape.width,
          shape.height,
          shape.fontFamily,
          shape.fontSize,
          shape.textColor,
          shape.textAlign,
          shape.renderSpec.lineHeightRatio,
          shape.renderSpec.paddingX,
          shape.renderSpec.paddingY,
          true,
        );
      }
      break;
    }

    case 'connector': {
      const conn = el as ConnectorElement;
      const { start, end } = resolveConnectorEndpoints(conn, elementsById);
      ctx.strokeStyle = conn.strokeColor;
      ctx.lineWidth = conn.strokeWidth;
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);

      let tangentStart = start;
      let tangentEnd = end;

      if (conn.routeStyle === 'curved') {
        const dx = Math.abs(end.x - start.x) * 0.5;
        const cp1 = { x: start.x + (end.x >= start.x ? dx : -dx), y: start.y };
        const cp2 = { x: end.x - (end.x >= start.x ? dx : -dx), y: end.y };
        ctx.bezierCurveTo(cp1.x, cp1.y, cp2.x, cp2.y, end.x, end.y);
        tangentStart = cp2;
        tangentEnd = cp1;
      } else if (conn.routeStyle === 'orthogonal') {
        const midX = (start.x + end.x) / 2;
        ctx.lineTo(midX, start.y);
        ctx.lineTo(midX, end.y);
        ctx.lineTo(end.x, end.y);
        tangentStart = { x: midX, y: end.y };
        tangentEnd = { x: midX, y: start.y };
      } else {
        ctx.lineTo(end.x, end.y);
      }
      ctx.stroke();

      const arrowSize = Math.max(10, conn.strokeWidth * 3.8);
      if (conn.endArrow) {
        drawArrowHead(ctx, tangentStart, end, arrowSize, conn.strokeColor);
      }
      if (conn.startArrow) {
        drawArrowHead(ctx, tangentEnd, start, arrowSize, conn.strokeColor);
      }
      break;
    }

    case 'text': {
      const txt = el as TextElement;
      drawWrappedText(
        ctx,
        txt.text || 'Text',
        txt.x,
        txt.y,
        txt.width,
        txt.height,
        txt.fontFamily,
        txt.fontSize,
        txt.textColor,
        txt.textAlign,
        txt.renderSpec.lineHeightRatio,
        4,
        4,
        false,
      );
      break;
    }

    case 'image': {
      const imgEl = el as ImageElement;
      let cached = imageCache.get(imgEl.src);
      if (!cached && imgEl.src) {
        cached = new Image();
        cached.crossOrigin = 'anonymous';
        cached.onload = () => onImageLoaded?.();
        cached.src = imgEl.src;
        imageCache.set(imgEl.src, cached);
      }
      drawRoundedRect(ctx, imgEl.x, imgEl.y, imgEl.width, imgEl.height, imgEl.cornerRadius);
      ctx.save();
      ctx.clip();
      if (cached && cached.complete && cached.naturalWidth > 0) {
        ctx.drawImage(cached, imgEl.x, imgEl.y, imgEl.width, imgEl.height);
      } else {
        ctx.fillStyle = '#e2e8f0';
        ctx.fillRect(imgEl.x, imgEl.y, imgEl.width, imgEl.height);
      }
      ctx.restore();
      break;
    }
  }

  ctx.restore();
}

function drawInfiniteGrid(
  ctx: CanvasRenderingContext2D,
  camera: CameraState,
  w: number,
  h: number,
  isDark: boolean,
) {
  ctx.fillStyle = isDark ? '#0f172a' : '#f8fafc';
  ctx.fillRect(0, 0, w, h);

  const spacing = camera.zoom < 0.4 ? 80 : 28;
  const worldLeft = -camera.x / camera.zoom;
  const worldTop = -camera.y / camera.zoom;
  const worldRight = (w - camera.x) / camera.zoom;
  const worldBottom = (h - camera.y) / camera.zoom;

  const startX = Math.floor(worldLeft / spacing) * spacing;
  const startY = Math.floor(worldTop / spacing) * spacing;

  ctx.fillStyle = isDark ? 'rgba(148, 163, 184, 0.22)' : 'rgba(100, 116, 139, 0.24)';
  const dotRadius = Math.max(1, Math.min(2, camera.zoom * 1.3));

  for (let gx = startX; gx <= worldRight; gx += spacing) {
    const sx = gx * camera.zoom + camera.x;
    for (let gy = startY; gy <= worldBottom; gy += spacing) {
      const sy = gy * camera.zoom + camera.y;
      ctx.fillRect(sx - dotRadius / 2, sy - dotRadius / 2, dotRadius, dotRadius);
    }
  }
}

export function renderScene(ctx: CanvasRenderingContext2D, opts: RenderContextOptions) {
  const { camera, viewportWidth, viewportHeight, isDark, elements, elementsById, selectedIds } = opts;

  drawInfiniteGrid(ctx, camera, viewportWidth, viewportHeight, isDark);

  ctx.save();
  ctx.translate(camera.x, camera.y);
  ctx.scale(camera.zoom, camera.zoom);

  for (const el of elements) {
    renderElement(ctx, el, elementsById, opts.onImageLoaded);
  }
  if (opts.draftElement) {
    renderElement(ctx, opts.draftElement, elementsById, opts.onImageLoaded);
  }

  // Selection outlines, resize handles, and smart connector anchors
  for (const id of selectedIds) {
    const el = elementsById.get(id);
    if (!el) continue;
    const b = getElementBounds(el);
    ctx.save();
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.5 / camera.zoom;
    ctx.setLineDash([5 / camera.zoom, 3 / camera.zoom]);
    ctx.strokeRect(b.x - 4 / camera.zoom, b.y - 4 / camera.zoom, b.width + 8 / camera.zoom, b.height + 8 / camera.zoom);
    ctx.setLineDash([]);

    if (el.type !== 'connector' && el.type !== 'freehand') {
      const hs = 8 / camera.zoom;
      const corners = [
        [b.x, b.y],
        [b.x + b.width, b.y],
        [b.x + b.width, b.y + b.height],
        [b.x, b.y + b.height],
      ];
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#0284c7';
      ctx.lineWidth = 1.5 / camera.zoom;
      for (const [cx, cy] of corners) {
        ctx.fillRect(cx - hs / 2, cy - hs / 2, hs, hs);
        ctx.strokeRect(cx - hs / 2, cy - hs / 2, hs, hs);
      }

      // Anchor dots
      for (const a of getAnchorPoints(el)) {
        ctx.beginPath();
        ctx.arc(a.x, a.y, 4 / camera.zoom, 0, Math.PI * 2);
        ctx.fillStyle = '#38bdf8';
        ctx.fill();
      }
    }
    ctx.restore();
  }

  if (opts.hoveredAnchor) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(opts.hoveredAnchor.x, opts.hoveredAnchor.y, 7 / camera.zoom, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.35)';
    ctx.fill();
    ctx.strokeStyle = '#0284c7';
    ctx.lineWidth = 2 / camera.zoom;
    ctx.stroke();
    ctx.restore();
  }

  // Multiplayer real-time cursors (Yjs Awareness)
  for (const peer of opts.peers) {
    if (!peer.cursor) continue;
    const { x, y } = peer.cursor;
    const inv = 1 / camera.zoom;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(inv, inv);

    ctx.fillStyle = peer.color;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, 16);
    ctx.lineTo(4.5, 12.5);
    ctx.lineTo(10.5, 12.5);
    ctx.closePath();
    ctx.fill();

    ctx.font = '600 11px "Noto Sans SC", sans-serif';
    const labelW = ctx.measureText(peer.name).width + 12;
    drawRoundedRect(ctx, 10, 12, labelW, 20, 6);
    ctx.fillStyle = peer.color;
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'middle';
    ctx.fillText(peer.name, 16, 22);
    ctx.restore();
  }

  ctx.restore();
}
