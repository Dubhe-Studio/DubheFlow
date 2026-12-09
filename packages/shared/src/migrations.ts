import {
  BoardElement,
  CURRENT_SCHEMA_VERSION,
  ConnectorElement,
  FreehandElement,
  ImageElement,
  RenderSpec,
  ShapeElement,
  StickyNoteElement,
  TextAlign,
  TextElement,
} from './schema.js';
import { DEFAULT_FONT_ID, getFontById } from './fonts.js';

export const CANONICAL_RENDER_SPEC: RenderSpec = {
  coordPrecision: 2,
  lineHeightRatio: 1.4,
  paddingX: 14,
  paddingY: 12,
  textBaseline: 'top',
  strokeLineCap: 'round',
  strokeLineJoin: 'round',
};

/**
 * Deterministic coordinate rounding so elements align identically across
 * browsers, DPIs, schema versions, and Canvas/SVG exports.
 */
export function normalizeNumber(value: number, precision = 2): number {
  if (!Number.isFinite(value)) return 0;
  const factor = Math.pow(10, precision);
  return Math.round(value * factor) / factor;
}

/**
 * Normalizes a RenderSpec, preserving explicit historical values when present
 * while filling any missing defaults deterministically.
 */
export function normalizeRenderSpec(spec?: Partial<RenderSpec>, fontId?: string): RenderSpec {
  const font = getFontById(fontId ?? DEFAULT_FONT_ID);
  return {
    coordPrecision: spec?.coordPrecision ?? CANONICAL_RENDER_SPEC.coordPrecision,
    lineHeightRatio: spec?.lineHeightRatio ?? font.lineHeightRatio ?? CANONICAL_RENDER_SPEC.lineHeightRatio,
    paddingX: spec?.paddingX ?? CANONICAL_RENDER_SPEC.paddingX,
    paddingY: spec?.paddingY ?? CANONICAL_RENDER_SPEC.paddingY,
    textBaseline: spec?.textBaseline ?? CANONICAL_RENDER_SPEC.textBaseline,
    strokeLineCap: spec?.strokeLineCap ?? CANONICAL_RENDER_SPEC.strokeLineCap,
    strokeLineJoin: spec?.strokeLineJoin ?? CANONICAL_RENDER_SPEC.strokeLineJoin,
  };
}

/**
 * Migrates any raw / legacy (v1 or partial) element record into a strictly
 * normalized v2 BoardElement without shifting visual geometry or text layout.
 */
export function migrateAndNormalizeElement(raw: Record<string, unknown>): BoardElement {
  const version = typeof raw.schemaVersion === 'number' ? raw.schemaVersion : 1;
  const type = (raw.type as BoardElement['type']) ?? 'shape';
  const fontFamily = getFontById(typeof raw.fontFamily === 'string' ? raw.fontFamily : DEFAULT_FONT_ID).id;
  const renderSpec = normalizeRenderSpec(raw.renderSpec as Partial<RenderSpec> | undefined, fontFamily);
  const prec = renderSpec.coordPrecision;

  // v1 -> v2 migration note:
  // v1 stored freehand points in absolute canvas space; v2 stores points relative to (x, y)
  // while preserving exact world coordinates so rendered strokes match pixel-for-pixel.
  const base = {
    id: String(raw.id ?? ''),
    type,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    x: normalizeNumber(Number(raw.x ?? 0), prec),
    y: normalizeNumber(Number(raw.y ?? 0), prec),
    width: normalizeNumber(Math.max(0, Number(raw.width ?? 0)), prec),
    height: normalizeNumber(Math.max(0, Number(raw.height ?? 0)), prec),
    rotation: normalizeNumber(Number(raw.rotation ?? 0), 4),
    zIndex: Math.trunc(Number(raw.zIndex ?? 0)),
    opacity: Math.min(1, Math.max(0, Number(raw.opacity ?? 1))),
    locked: Boolean(raw.locked ?? false),
    strokeColor: typeof raw.strokeColor === 'string' ? raw.strokeColor : '#3b82f6',
    fillColor: typeof raw.fillColor === 'string' ? raw.fillColor : 'transparent',
    strokeWidth: normalizeNumber(Math.max(0.5, Number(raw.strokeWidth ?? 2)), 2),
    fontFamily,
    fontSize: normalizeNumber(Math.max(8, Number(raw.fontSize ?? 16)), 2),
    textAlign: ((raw.textAlign === 'left' || raw.textAlign === 'center' || raw.textAlign === 'right')
      ? raw.textAlign
      : (type === 'shape' ? 'center' : 'left')) as TextAlign,
    renderSpec,
    createdAt: Number(raw.createdAt ?? Date.now()),
    updatedAt: Number(raw.updatedAt ?? Date.now()),
    createdBy: typeof raw.createdBy === 'string' ? raw.createdBy : 'anonymous',
  };

  switch (type) {
    case 'freehand': {
      const rawPoints = Array.isArray(raw.points) ? raw.points : [];
      let points = rawPoints.map((p: Record<string, unknown>) => ({
        x: normalizeNumber(Number(p.x ?? 0), prec),
        y: normalizeNumber(Number(p.y ?? 0), prec),
        pressure: p.pressure !== undefined ? normalizeNumber(Number(p.pressure), 3) : 0.5,
      }));

      let originX = base.x;
      let originY = base.y;
      let width = base.width;
      let height = base.height;

      if (version < 2 && points.length > 0) {
        const minX = Math.min(...points.map((p) => p.x));
        const minY = Math.min(...points.map((p) => p.y));
        const maxX = Math.max(...points.map((p) => p.x));
        const maxY = Math.max(...points.map((p) => p.y));
        originX = normalizeNumber(minX, prec);
        originY = normalizeNumber(minY, prec);
        width = normalizeNumber(Math.max(1, maxX - minX), prec);
        height = normalizeNumber(Math.max(1, maxY - minY), prec);
        points = points.map((p) => ({
          x: normalizeNumber(p.x - originX, prec),
          y: normalizeNumber(p.y - originY, prec),
          pressure: p.pressure,
        }));
      }

      const el: FreehandElement = {
        ...base,
        type: 'freehand',
        x: originX,
        y: originY,
        width,
        height,
        points,
        thinning: normalizeNumber(Number(raw.thinning ?? 0.5), 3),
        smoothing: normalizeNumber(Number(raw.smoothing ?? 0.5), 3),
        streamline: normalizeNumber(Number(raw.streamline ?? 0.5), 3),
      };
      return el;
    }

    case 'sticky': {
      const el: StickyNoteElement = {
        ...base,
        type: 'sticky',
        width: base.width || 220,
        height: base.height || 180,
        fillColor: typeof raw.fillColor === 'string' && raw.fillColor !== 'transparent' ? raw.fillColor : '#fef08a',
        text: typeof raw.text === 'string' ? raw.text : '',
        textColor: typeof raw.textColor === 'string' ? raw.textColor : '#1f2937',
        cornerRadius: normalizeNumber(Number(raw.cornerRadius ?? 10), 2),
        shadow: raw.shadow !== undefined ? Boolean(raw.shadow) : true,
      };
      return el;
    }

    case 'shape': {
      const kind = raw.shapeKind;
      const shapeKind: ShapeElement['shapeKind'] =
        kind === 'rectangle' || kind === 'ellipse' || kind === 'diamond' || kind === 'triangle'
          ? kind
          : 'rectangle';
      const el: ShapeElement = {
        ...base,
        type: 'shape',
        shapeKind,
        width: base.width || 160,
        height: base.height || 100,
        text: typeof raw.text === 'string' ? raw.text : '',
        textColor: typeof raw.textColor === 'string' ? raw.textColor : '#111827',
        cornerRadius: normalizeNumber(Number(raw.cornerRadius ?? 8), 2),
      };
      return el;
    }

    case 'connector': {
      const sp = (raw.startPoint as { x?: number; y?: number }) ?? { x: base.x, y: base.y };
      const ep = (raw.endPoint as { x?: number; y?: number }) ?? { x: base.x + 120, y: base.y };
      const startPoint = {
        x: normalizeNumber(Number(sp.x ?? 0), prec),
        y: normalizeNumber(Number(sp.y ?? 0), prec),
      };
      const endPoint = {
        x: normalizeNumber(Number(ep.x ?? 0), prec),
        y: normalizeNumber(Number(ep.y ?? 0), prec),
      };
      const minX = Math.min(startPoint.x, endPoint.x);
      const minY = Math.min(startPoint.y, endPoint.y);
      const el: ConnectorElement = {
        ...base,
        type: 'connector',
        x: normalizeNumber(minX, prec),
        y: normalizeNumber(minY, prec),
        width: normalizeNumber(Math.abs(endPoint.x - startPoint.x), prec),
        height: normalizeNumber(Math.abs(endPoint.y - startPoint.y), prec),
        startPoint,
        endPoint,
        startBinding: (raw.startBinding as ConnectorElement['startBinding']) ?? null,
        endBinding: (raw.endBinding as ConnectorElement['endBinding']) ?? null,
        routeStyle:
          raw.routeStyle === 'straight' || raw.routeStyle === 'curved' || raw.routeStyle === 'orthogonal'
            ? raw.routeStyle
            : 'curved',
        startArrow: Boolean(raw.startArrow ?? false),
        endArrow: raw.endArrow !== undefined ? Boolean(raw.endArrow) : true,
        label: typeof raw.label === 'string' ? raw.label : '',
      };
      return el;
    }

    case 'text': {
      const el: TextElement = {
        ...base,
        type: 'text',
        width: base.width || 200,
        height: base.height || 44,
        text: typeof raw.text === 'string' ? raw.text : '',
        textColor: typeof raw.textColor === 'string' ? raw.textColor : '#111827',
      };
      return el;
    }

    case 'image': {
      const el: ImageElement = {
        ...base,
        type: 'image',
        width: base.width || 320,
        height: base.height || 240,
        src: typeof raw.src === 'string' ? raw.src : '',
        assetId: typeof raw.assetId === 'string' ? raw.assetId : '',
        naturalWidth: Number(raw.naturalWidth ?? base.width ?? 320),
        naturalHeight: Number(raw.naturalHeight ?? base.height ?? 240),
        cornerRadius: normalizeNumber(Number(raw.cornerRadius ?? 8), 2),
      };
      return el;
    }
  }
}
