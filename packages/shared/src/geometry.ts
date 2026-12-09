import {
  AnchorSide,
  BoardElement,
  BoundingBox,
  ConnectorBinding,
  ConnectorElement,
  Point2D,
} from './schema.js';
import { normalizeNumber } from './migrations.js';

export interface AnchorPoint {
  side: AnchorSide;
  x: number;
  y: number;
}

export function getElementBounds(el: BoardElement): BoundingBox {
  if (el.type === 'connector') {
    const minX = Math.min(el.startPoint.x, el.endPoint.x);
    const minY = Math.min(el.startPoint.y, el.endPoint.y);
    const maxX = Math.max(el.startPoint.x, el.endPoint.x);
    const maxY = Math.max(el.startPoint.y, el.endPoint.y);
    return {
      x: minX,
      y: minY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
    };
  }
  return {
    x: el.x,
    y: el.y,
    width: el.width,
    height: el.height,
  };
}

export function getAnchorPoints(el: BoardElement): AnchorPoint[] {
  const b = getElementBounds(el);
  return [
    { side: 'top', x: normalizeNumber(b.x + b.width / 2), y: normalizeNumber(b.y) },
    { side: 'right', x: normalizeNumber(b.x + b.width), y: normalizeNumber(b.y + b.height / 2) },
    { side: 'bottom', x: normalizeNumber(b.x + b.width / 2), y: normalizeNumber(b.y + b.height) },
    { side: 'left', x: normalizeNumber(b.x), y: normalizeNumber(b.y + b.height / 2) },
  ];
}

export function getAnchorCoordinate(el: BoardElement, binding: ConnectorBinding): Point2D {
  const b = getElementBounds(el);
  const offset = Math.max(-0.5, Math.min(0.5, binding.offset || 0));
  switch (binding.side) {
    case 'top':
      return { x: normalizeNumber(b.x + b.width * (0.5 + offset)), y: normalizeNumber(b.y) };
    case 'right':
      return { x: normalizeNumber(b.x + b.width), y: normalizeNumber(b.y + b.height * (0.5 + offset)) };
    case 'bottom':
      return { x: normalizeNumber(b.x + b.width * (0.5 + offset)), y: normalizeNumber(b.y + b.height) };
    case 'left':
      return { x: normalizeNumber(b.x), y: normalizeNumber(b.y + b.height * (0.5 + offset)) };
    case 'center':
    default:
      return { x: normalizeNumber(b.x + b.width / 2), y: normalizeNumber(b.y + b.height / 2) };
  }
}

export function findNearestAnchor(
  point: Point2D,
  elements: Iterable<BoardElement>,
  snapRadius = 24,
  excludeId?: string,
): { binding: ConnectorBinding; point: Point2D } | null {
  let bestDist = snapRadius;
  let result: { binding: ConnectorBinding; point: Point2D } | null = null;

  for (const el of elements) {
    if (el.id === excludeId || el.type === 'connector' || el.type === 'freehand') continue;
    for (const anchor of getAnchorPoints(el)) {
      const dist = Math.hypot(point.x - anchor.x, point.y - anchor.y);
      if (dist <= bestDist) {
        bestDist = dist;
        result = {
          binding: { elementId: el.id, side: anchor.side, offset: 0 },
          point: { x: anchor.x, y: anchor.y },
        };
      }
    }
  }
  return result;
}

export function resolveConnectorEndpoints(
  connector: ConnectorElement,
  elementsById: Map<string, BoardElement>,
): { start: Point2D; end: Point2D } {
  let start = connector.startPoint;
  let end = connector.endPoint;

  if (connector.startBinding) {
    const target = elementsById.get(connector.startBinding.elementId);
    if (target) {
      start = getAnchorCoordinate(target, connector.startBinding);
    }
  }
  if (connector.endBinding) {
    const target = elementsById.get(connector.endBinding.elementId);
    if (target) {
      end = getAnchorCoordinate(target, connector.endBinding);
    }
  }
  return { start, end };
}

export function distanceToSegment(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export function hitTestElement(
  point: Point2D,
  el: BoardElement,
  elementsById: Map<string, BoardElement>,
  tolerance = 8,
): boolean {
  if (el.type === 'connector') {
    const { start, end } = resolveConnectorEndpoints(el, elementsById);
    return distanceToSegment(point, start, end) <= Math.max(tolerance, el.strokeWidth + 6);
  }

  if (el.type === 'freehand') {
    const b = getElementBounds(el);
    if (
      point.x < b.x - tolerance ||
      point.x > b.x + b.width + tolerance ||
      point.y < b.y - tolerance ||
      point.y > b.y + b.height + tolerance
    ) {
      return false;
    }
    for (let i = 1; i < el.points.length; i++) {
      const a = { x: el.x + el.points[i - 1].x, y: el.y + el.points[i - 1].y };
      const c = { x: el.x + el.points[i].x, y: el.y + el.points[i].y };
      if (distanceToSegment(point, a, c) <= Math.max(tolerance, el.strokeWidth + 4)) {
        return true;
      }
    }
    return el.points.length === 1 && Math.hypot(point.x - (el.x + el.points[0].x), point.y - (el.y + el.points[0].y)) <= tolerance;
  }

  return (
    point.x >= el.x - tolerance &&
    point.x <= el.x + el.width + tolerance &&
    point.y >= el.y - tolerance &&
    point.y <= el.y + el.height + tolerance
  );
}
