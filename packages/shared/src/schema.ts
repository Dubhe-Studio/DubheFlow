export const CURRENT_SCHEMA_VERSION = 2 as const;

export type ElementType =
  | 'freehand'
  | 'sticky'
  | 'shape'
  | 'connector'
  | 'text'
  | 'image';

export type ShapeKind = 'rectangle' | 'ellipse' | 'diamond' | 'triangle';

export type AnchorSide = 'top' | 'right' | 'bottom' | 'left' | 'center';

export type ConnectorRouteStyle = 'straight' | 'curved' | 'orthogonal';

export type TextAlign = 'left' | 'center' | 'right';

export interface Point2D {
  x: number;
  y: number;
}

export interface StrokePoint {
  x: number;
  y: number;
  pressure?: number;
}

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ConnectorBinding {
  elementId: string;
  side: AnchorSide;
  /** Relative offset along anchor edge in [-0.5, 0.5], 0 = exact midpoint */
  offset: number;
}

/**
 * Canonical rendering contract frozen per element.
 * Guarantees deterministic visual output & alignment across schema versions.
 */
export interface RenderSpec {
  coordPrecision: number;
  lineHeightRatio: number;
  paddingX: number;
  paddingY: number;
  textBaseline: 'top' | 'middle';
  strokeLineCap: 'round' | 'butt' | 'square';
  strokeLineJoin: 'round' | 'miter' | 'bevel';
}

export interface BaseElement {
  id: string;
  type: ElementType;
  schemaVersion: number;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  zIndex: number;
  opacity: number;
  locked: boolean;
  strokeColor: string;
  fillColor: string;
  strokeWidth: number;
  fontFamily: string;
  fontSize: number;
  textAlign: TextAlign;
  renderSpec: RenderSpec;
  createdAt: number;
  updatedAt: number;
  createdBy: string;
}

export interface FreehandElement extends BaseElement {
  type: 'freehand';
  /** Points stored relative to (x, y) for lossless translation & alignment */
  points: StrokePoint[];
  thinning: number;
  smoothing: number;
  streamline: number;
}

export interface StickyNoteElement extends BaseElement {
  type: 'sticky';
  text: string;
  textColor: string;
  cornerRadius: number;
  shadow: boolean;
}

export interface ShapeElement extends BaseElement {
  type: 'shape';
  shapeKind: ShapeKind;
  text: string;
  textColor: string;
  cornerRadius: number;
}

export interface ConnectorElement extends BaseElement {
  type: 'connector';
  startPoint: Point2D;
  endPoint: Point2D;
  startBinding: ConnectorBinding | null;
  endBinding: ConnectorBinding | null;
  routeStyle: ConnectorRouteStyle;
  startArrow: boolean;
  endArrow: boolean;
  label: string;
}

export interface TextElement extends BaseElement {
  type: 'text';
  text: string;
  textColor: string;
}

export interface ImageElement extends BaseElement {
  type: 'image';
  src: string;
  assetId: string;
  naturalWidth: number;
  naturalHeight: number;
  cornerRadius: number;
}

export type BoardElement =
  | FreehandElement
  | StickyNoteElement
  | ShapeElement
  | ConnectorElement
  | TextElement
  | ImageElement;

export interface BoardSnapshotPayload {
  schemaVersion: number;
  exportedAt: string;
  elements: BoardElement[];
}
