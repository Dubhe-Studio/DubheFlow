import {
  BoardElement,
  CURRENT_SCHEMA_VERSION,
  ConnectorElement,
  ConnectorRouteStyle,
  FreehandElement,
  Point2D,
  ShapeElement,
  ShapeKind,
  StickyNoteElement,
  TextElement,
  findNearestAnchor,
  getElementBounds,
  hitTestElement,
  migrateAndNormalizeElement,
  normalizeNumber,
} from '@dubheflow/shared';
import type { ActiveTool } from '../stores/app';
import type { OnlinePeer } from '../stores/board';
import { fontManager } from './FontManager';
import { type CameraState, renderScene } from './Renderer';
import { YjsBridge } from './YjsBridge';

export interface EngineStyleConfig {
  strokeColor: string;
  fillColor: string;
  stickyColor: string;
  textColor: string;
  strokeWidth: number;
  fontFamily: string;
  fontSize: number;
  connectorRouteStyle: ConnectorRouteStyle;
}

export interface CanvasEngineCallbacks {
  onSelectionChanged: (selectedElements: BoardElement[]) => void;
  onCameraChanged: (camera: CameraState) => void;
  onElementCountChanged: (count: number) => void;
  onEditTextRequested: (element: BoardElement, screenRect: { x: number; y: number; width: number; height: number }) => void;
}

type InteractionMode = 'idle' | 'panning' | 'drawing' | 'dragging' | 'resizing';

/**
 * Pure TypeScript Canvas 2D Engine completely decoupled from Vue reactivity.
 */
export class CanvasEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private bridge: YjsBridge;
  private callbacks: CanvasEngineCallbacks;

  private elements: BoardElement[] = [];
  private elementsById = new Map<string, BoardElement>();
  private selectedIds = new Set<string>();
  private peers: OnlinePeer[] = [];

  private camera: CameraState = { x: 0, y: 0, zoom: 1 };
  private isDark = false;
  private readOnly = false;
  private tool: ActiveTool = 'select';
  private style: EngineStyleConfig = {
    strokeColor: '#3b82f6',
    fillColor: '#dbeafe',
    stickyColor: '#fef08a',
    textColor: '#111827',
    strokeWidth: 3,
    fontFamily: 'noto-sans-sc',
    fontSize: 16,
    connectorRouteStyle: 'curved',
  };

  private mode: InteractionMode = 'idle';
  private draftElement: BoardElement | null = null;
  private hoveredAnchor: Point2D | null = null;
  private dragStartWorld: Point2D = { x: 0, y: 0 };
  private panStartScreen: Point2D = { x: 0, y: 0 };
  private panStartCamera: Point2D = { x: 0, y: 0 };
  private dragInitialPositions = new Map<string, { x: number; y: number; width: number; height: number }>();
  private resizeHandleIndex = -1;
  private spacePressed = false;

  private rafId = 0;
  private dirty = true;
  private resizeObserver: ResizeObserver;
  private unsubFont: () => void;

  constructor(canvas: HTMLCanvasElement, bridge: YjsBridge, callbacks: CanvasEngineCallbacks) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('HTML5 Canvas 2D context unavailable');
    this.ctx = ctx;
    this.bridge = bridge;
    this.callbacks = callbacks;

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(canvas);
    this.handleResize();

    this.unsubFont = fontManager.onFontReady(() => this.markDirty());
    fontManager.preloadCoreFonts();

    this.bindEvents();
    this.startLoop();
  }

  public setElements(elements: BoardElement[]) {
    this.elements = elements;
    this.elementsById = new Map(elements.map((e) => [e.id, e]));
    this.callbacks.onElementCountChanged(elements.length);
    this.emitSelection();
    this.markDirty();
  }

  public setPeers(peers: OnlinePeer[]) {
    this.peers = peers;
    this.markDirty();
  }

  public setDark(isDark: boolean) {
    this.isDark = isDark;
    this.markDirty();
  }

  public setReadOnly(readOnly: boolean) {
    this.readOnly = readOnly;
    if (readOnly) {
      this.draftElement = null;
      this.mode = 'idle';
    }
    this.markDirty();
  }

  public setTool(tool: ActiveTool) {
    this.tool = tool;
    this.hoveredAnchor = null;
    this.markDirty();
  }

  public setStyle(partial: Partial<EngineStyleConfig>) {
    this.style = { ...this.style, ...partial };
  }

  public getElements(): BoardElement[] {
    return this.elements;
  }

  public getCamera(): CameraState {
    return { ...this.camera };
  }

  public zoomBy(factor: number, centerX?: number, centerY?: number) {
    const rect = this.canvas.getBoundingClientRect();
    const cx = centerX ?? rect.width / 2;
    const cy = centerY ?? rect.height / 2;
    const nextZoom = Math.max(0.15, Math.min(4, this.camera.zoom * factor));
    const worldX = (cx - this.camera.x) / this.camera.zoom;
    const worldY = (cy - this.camera.y) / this.camera.zoom;
    this.camera = {
      x: cx - worldX * nextZoom,
      y: cy - worldY * nextZoom,
      zoom: nextZoom,
    };
    this.callbacks.onCameraChanged({ ...this.camera });
    this.markDirty();
  }

  public resetCamera() {
    this.camera = { x: 0, y: 0, zoom: 1 };
    this.callbacks.onCameraChanged({ ...this.camera });
    this.markDirty();
  }

  public updateSelectedProperties(patch: Partial<BoardElement>) {
    if (this.readOnly || this.selectedIds.size === 0) return;
    const updated: BoardElement[] = [];
    for (const id of this.selectedIds) {
      const existing = this.elementsById.get(id);
      if (!existing) continue;
      updated.push(
        migrateAndNormalizeElement({
          ...existing,
          ...patch,
          updatedAt: Date.now(),
        } as unknown as Record<string, unknown>),
      );
    }
    if (updated.length > 0) {
      this.bridge.upsertElements(updated);
    }
  }

  public updateElementText(id: string, text: string) {
    if (this.readOnly) return;
    const el = this.elementsById.get(id);
    if (!el) return;
    this.bridge.upsertElement(
      migrateAndNormalizeElement({
        ...el,
        text,
        updatedAt: Date.now(),
      } as unknown as Record<string, unknown>),
    );
  }

  public insertImage(src: string, assetId: string, naturalWidth: number, naturalHeight: number) {
    if (this.readOnly) return;
    const rect = this.canvas.getBoundingClientRect();
    const center = this.screenToWorld(rect.width / 2, rect.height / 2);
    const maxDim = 360;
    const ratio = Math.min(1, maxDim / Math.max(naturalWidth || 320, naturalHeight || 240));
    const w = Math.max(80, Math.round((naturalWidth || 320) * ratio));
    const h = Math.max(80, Math.round((naturalHeight || 240) * ratio));
    const el = migrateAndNormalizeElement({
      id: crypto.randomUUID(),
      type: 'image',
      schemaVersion: CURRENT_SCHEMA_VERSION,
      x: center.x - w / 2,
      y: center.y - h / 2,
      width: w,
      height: h,
      src,
      assetId,
      naturalWidth: naturalWidth || w,
      naturalHeight: naturalHeight || h,
      zIndex: this.nextZIndex(),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    this.bridge.upsertElement(el);
    this.selectedIds = new Set([el.id]);
    this.emitSelection();
  }

  public deleteSelection() {
    if (this.readOnly || this.selectedIds.size === 0) return;
    this.bridge.deleteElements(Array.from(this.selectedIds));
    this.selectedIds.clear();
    this.emitSelection();
    this.markDirty();
  }

  public screenToWorld(sx: number, sy: number): Point2D {
    return {
      x: normalizeNumber((sx - this.camera.x) / this.camera.zoom),
      y: normalizeNumber((sy - this.camera.y) / this.camera.zoom),
    };
  }

  public worldToScreen(wx: number, wy: number): Point2D {
    return {
      x: wx * this.camera.zoom + this.camera.x,
      y: wy * this.camera.zoom + this.camera.y,
    };
  }

  private nextZIndex(): number {
    let maxZ = 0;
    for (const el of this.elements) {
      if (el.zIndex > maxZ) maxZ = el.zIndex;
    }
    return maxZ + 1;
  }

  private markDirty() {
    this.dirty = true;
  }

  private handleResize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.markDirty();
  }

  private startLoop() {
    const tick = () => {
      if (this.dirty) {
        this.dirty = false;
        const rect = this.canvas.getBoundingClientRect();
        renderScene(this.ctx, {
          camera: this.camera,
          viewportWidth: rect.width,
          viewportHeight: rect.height,
          isDark: this.isDark,
          elements: this.elements,
          elementsById: this.elementsById,
          selectedIds: this.selectedIds,
          hoveredAnchor: this.hoveredAnchor,
          draftElement: this.draftElement,
          peers: this.peers,
          onImageLoaded: () => this.markDirty(),
        });
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private hitTestResizeHandle(worldPt: Point2D): { elementId: string; handleIndex: number } | null {
    if (this.selectedIds.size !== 1) return null;
    const id = Array.from(this.selectedIds)[0];
    const el = this.elementsById.get(id);
    if (!el || el.type === 'connector' || el.type === 'freehand') return null;
    const b = getElementBounds(el);
    const corners: Point2D[] = [
      { x: b.x, y: b.y },
      { x: b.x + b.width, y: b.y },
      { x: b.x + b.width, y: b.y + b.height },
      { x: b.x, y: b.y + b.height },
    ];
    const tol = 10 / this.camera.zoom;
    for (let i = 0; i < corners.length; i++) {
      if (Math.hypot(worldPt.x - corners[i].x, worldPt.y - corners[i].y) <= tol) {
        return { elementId: id, handleIndex: i };
      }
    }
    return null;
  }

  private onPointerDown = (e: PointerEvent) => {
    this.canvas.setPointerCapture(e.pointerId);
    const rect = this.canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const world = this.screenToWorld(sx, sy);

    // Middle click, Space+drag, or Pan tool
    if (e.button === 1 || this.spacePressed || this.tool === 'pan') {
      this.mode = 'panning';
      this.panStartScreen = { x: sx, y: sy };
      this.panStartCamera = { x: this.camera.x, y: this.camera.y };
      return;
    }

    if (this.tool === 'select') {
      const resizeHit = !this.readOnly ? this.hitTestResizeHandle(world) : null;
      if (resizeHit) {
        const el = this.elementsById.get(resizeHit.elementId)!;
        this.mode = 'resizing';
        this.resizeHandleIndex = resizeHit.handleIndex;
        this.dragStartWorld = world;
        this.dragInitialPositions = new Map([[el.id, { x: el.x, y: el.y, width: el.width, height: el.height }]]);
        return;
      }

      let hitEl: BoardElement | null = null;
      for (let i = this.elements.length - 1; i >= 0; i--) {
        if (hitTestElement(world, this.elements[i], this.elementsById, 8 / this.camera.zoom)) {
          hitEl = this.elements[i];
          break;
        }
      }

      if (hitEl) {
        if (!e.shiftKey && !this.selectedIds.has(hitEl.id)) {
          this.selectedIds = new Set([hitEl.id]);
        } else if (e.shiftKey) {
          if (this.selectedIds.has(hitEl.id)) this.selectedIds.delete(hitEl.id);
          else this.selectedIds.add(hitEl.id);
        }
        this.emitSelection();
        if (!this.readOnly) {
          this.mode = 'dragging';
          this.dragStartWorld = world;
          this.dragInitialPositions.clear();
          for (const id of this.selectedIds) {
            const sel = this.elementsById.get(id);
            if (sel) {
              this.dragInitialPositions.set(id, {
                x: sel.x,
                y: sel.y,
                width: sel.width,
                height: sel.height,
              });
            }
          }
        }
      } else {
        this.selectedIds.clear();
        this.emitSelection();
      }
      this.markDirty();
      return;
    }

    if (this.readOnly) return;

    const now = Date.now();
    const id = crypto.randomUUID();
    this.mode = 'drawing';
    this.dragStartWorld = world;

    if (this.tool === 'freehand') {
      this.draftElement = migrateAndNormalizeElement({
        id,
        type: 'freehand',
        x: world.x,
        y: world.y,
        width: 1,
        height: 1,
        points: [{ x: 0, y: 0, pressure: e.pressure || 0.5 }],
        strokeColor: this.style.strokeColor,
        strokeWidth: this.style.strokeWidth,
        zIndex: this.nextZIndex(),
        createdAt: now,
        updatedAt: now,
      });
    } else if (this.tool === 'sticky') {
      const note = migrateAndNormalizeElement({
        id,
        type: 'sticky',
        x: world.x - 110,
        y: world.y - 90,
        width: 220,
        height: 180,
        fillColor: this.style.stickyColor,
        strokeColor: 'rgba(15,23,42,0.12)',
        strokeWidth: 1,
        text: '双点击编辑便签...',
        textColor: '#1f2937',
        fontFamily: this.style.fontFamily,
        fontSize: this.style.fontSize,
        zIndex: this.nextZIndex(),
        createdAt: now,
        updatedAt: now,
      });
      this.bridge.upsertElement(note);
      this.selectedIds = new Set([note.id]);
      this.emitSelection();
      this.mode = 'idle';
      this.requestTextEdit(note);
    } else if (this.tool === 'text') {
      const textEl = migrateAndNormalizeElement({
        id,
        type: 'text',
        x: world.x,
        y: world.y - 16,
        width: 220,
        height: 44,
        text: '输入文本',
        textColor: this.isDark ? '#f8fafc' : this.style.textColor,
        fontFamily: this.style.fontFamily,
        fontSize: this.style.fontSize,
        zIndex: this.nextZIndex(),
        createdAt: now,
        updatedAt: now,
      });
      this.bridge.upsertElement(textEl);
      this.selectedIds = new Set([textEl.id]);
      this.emitSelection();
      this.mode = 'idle';
      this.requestTextEdit(textEl);
    } else if (this.tool === 'connector') {
      const snap = findNearestAnchor(world, this.elements, 26 / this.camera.zoom);
      const startPt = snap ? snap.point : world;
      this.draftElement = migrateAndNormalizeElement({
        id,
        type: 'connector',
        x: startPt.x,
        y: startPt.y,
        startPoint: startPt,
        endPoint: startPt,
        startBinding: snap ? snap.binding : null,
        endBinding: null,
        routeStyle: this.style.connectorRouteStyle,
        strokeColor: this.style.strokeColor,
        strokeWidth: this.style.strokeWidth,
        endArrow: true,
        zIndex: this.nextZIndex(),
        createdAt: now,
        updatedAt: now,
      });
    } else if (
      this.tool === 'rectangle' ||
      this.tool === 'ellipse' ||
      this.tool === 'diamond' ||
      this.tool === 'triangle'
    ) {
      this.draftElement = migrateAndNormalizeElement({
        id,
        type: 'shape',
        shapeKind: this.tool as ShapeKind,
        x: world.x,
        y: world.y,
        width: 1,
        height: 1,
        strokeColor: this.style.strokeColor,
        fillColor: this.style.fillColor,
        strokeWidth: this.style.strokeWidth,
        textColor: this.style.textColor,
        fontFamily: this.style.fontFamily,
        fontSize: this.style.fontSize,
        zIndex: this.nextZIndex(),
        createdAt: now,
        updatedAt: now,
      });
    }
    this.markDirty();
  };

  private onPointerMove = (e: PointerEvent) => {
    const rect = this.canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const world = this.screenToWorld(sx, sy);

    this.bridge.broadcastCursor(world);

    if (this.tool === 'connector' && this.mode === 'idle') {
      const snap = findNearestAnchor(world, this.elements, 26 / this.camera.zoom);
      this.hoveredAnchor = snap ? snap.point : null;
      this.markDirty();
    }

    if (this.mode === 'panning') {
      this.camera = {
        ...this.camera,
        x: this.panStartCamera.x + (sx - this.panStartScreen.x),
        y: this.panStartCamera.y + (sy - this.panStartScreen.y),
      };
      this.callbacks.onCameraChanged({ ...this.camera });
      this.markDirty();
      return;
    }

    if (this.mode === 'dragging' && !this.readOnly) {
      const dx = world.x - this.dragStartWorld.x;
      const dy = world.y - this.dragStartWorld.y;
      const moved: BoardElement[] = [];
      for (const id of this.selectedIds) {
        const el = this.elementsById.get(id);
        const init = this.dragInitialPositions.get(id);
        if (!el || !init) continue;
        if (el.type === 'connector') {
          const c = el as ConnectorElement;
          moved.push(
            migrateAndNormalizeElement({
              ...c,
              startPoint: { x: c.startPoint.x + dx, y: c.startPoint.y + dy },
              endPoint: { x: c.endPoint.x + dx, y: c.endPoint.y + dy },
              startBinding: null,
              endBinding: null,
              updatedAt: Date.now(),
            } as unknown as Record<string, unknown>),
          );
        } else {
          moved.push(
            migrateAndNormalizeElement({
              ...el,
              x: init.x + dx,
              y: init.y + dy,
              updatedAt: Date.now(),
            } as unknown as Record<string, unknown>),
          );
        }
      }
      if (moved.length > 0) this.bridge.upsertElements(moved);
      return;
    }

    if (this.mode === 'resizing' && !this.readOnly && this.selectedIds.size === 1) {
      const id = Array.from(this.selectedIds)[0];
      const el = this.elementsById.get(id);
      const init = this.dragInitialPositions.get(id);
      if (!el || !init) return;
      const dx = world.x - this.dragStartWorld.x;
      const dy = world.y - this.dragStartWorld.y;
      let { x, y, width, height } = init;
      if (this.resizeHandleIndex === 0) {
        x += dx;
        y += dy;
        width -= dx;
        height -= dy;
      } else if (this.resizeHandleIndex === 1) {
        y += dy;
        width += dx;
        height -= dy;
      } else if (this.resizeHandleIndex === 2) {
        width += dx;
        height += dy;
      } else if (this.resizeHandleIndex === 3) {
        x += dx;
        width -= dx;
        height += dy;
      }
      if (width < 24) width = 24;
      if (height < 24) height = 24;
      this.bridge.upsertElement(
        migrateAndNormalizeElement({
          ...el,
          x,
          y,
          width,
          height,
          updatedAt: Date.now(),
        } as unknown as Record<string, unknown>),
      );
      return;
    }

    if (this.mode === 'drawing' && this.draftElement) {
      if (this.draftElement.type === 'freehand') {
        const fh = this.draftElement as FreehandElement;
        fh.points.push({
          x: normalizeNumber(world.x - fh.x),
          y: normalizeNumber(world.y - fh.y),
          pressure: e.pressure || 0.5,
        });
      } else if (this.draftElement.type === 'connector') {
        const conn = this.draftElement as ConnectorElement;
        const snap = findNearestAnchor(world, this.elements, 26 / this.camera.zoom, conn.id);
        this.hoveredAnchor = snap ? snap.point : null;
        conn.endPoint = snap ? snap.point : world;
        conn.endBinding = snap ? snap.binding : null;
      } else if (this.draftElement.type === 'shape') {
        const shape = this.draftElement as ShapeElement;
        shape.x = Math.min(this.dragStartWorld.x, world.x);
        shape.y = Math.min(this.dragStartWorld.y, world.y);
        shape.width = Math.max(12, Math.abs(world.x - this.dragStartWorld.x));
        shape.height = Math.max(12, Math.abs(world.y - this.dragStartWorld.y));
      }
      this.markDirty();
    }
  };

  private onPointerUp = (e: PointerEvent) => {
    if (this.canvas.hasPointerCapture(e.pointerId)) {
      this.canvas.releasePointerCapture(e.pointerId);
    }

    if (this.mode === 'drawing' && this.draftElement) {
      let finalized = this.draftElement;
      if (finalized.type === 'freehand') {
        const xs = finalized.points.map((p) => finalized.x + p.x);
        const ys = finalized.points.map((p) => finalized.y + p.y);
        const minX = Math.min(...xs);
        const minY = Math.min(...ys);
        const maxX = Math.max(...xs);
        const maxY = Math.max(...ys);
        finalized = migrateAndNormalizeElement({
          ...finalized,
          x: minX,
          y: minY,
          width: Math.max(2, maxX - minX),
          height: Math.max(2, maxY - minY),
          points: finalized.points.map((p) => ({
            x: finalized.x + p.x - minX,
            y: finalized.y + p.y - minY,
            pressure: p.pressure,
          })),
        } as unknown as Record<string, unknown>);
      }
      this.bridge.upsertElement(finalized);
      if (finalized.type !== 'freehand') {
        this.selectedIds = new Set([finalized.id]);
        this.emitSelection();
      }
      this.draftElement = null;
      this.hoveredAnchor = null;
    }

    this.mode = 'idle';
    this.markDirty();
  };

  private onDoubleClick = (e: MouseEvent) => {
    if (this.readOnly) return;
    const rect = this.canvas.getBoundingClientRect();
    const world = this.screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
    for (let i = this.elements.length - 1; i >= 0; i--) {
      const el = this.elements[i];
      if (
        (el.type === 'sticky' || el.type === 'shape' || el.type === 'text') &&
        hitTestElement(world, el, this.elementsById, 8 / this.camera.zoom)
      ) {
        this.requestTextEdit(el);
        return;
      }
    }
  };

  private requestTextEdit(el: BoardElement) {
    const topLeft = this.worldToScreen(el.x, el.y);
    this.callbacks.onEditTextRequested(el, {
      x: topLeft.x,
      y: topLeft.y,
      width: el.width * this.camera.zoom,
      height: el.height * this.camera.zoom,
    });
  }

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const rect = this.canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    if (e.ctrlKey || e.metaKey) {
      const factor = e.deltaY < 0 ? 1.1 : 0.9;
      this.zoomBy(factor, sx, sy);
    } else {
      this.camera = {
        ...this.camera,
        x: this.camera.x - e.deltaX,
        y: this.camera.y - e.deltaY,
      };
      this.callbacks.onCameraChanged({ ...this.camera });
      this.markDirty();
    }
  };

  private onKeyDown = (e: KeyboardEvent) => {
    if (
      document.activeElement instanceof HTMLInputElement ||
      document.activeElement instanceof HTMLTextAreaElement
    ) {
      return;
    }

    if (e.code === 'Space') {
      this.spacePressed = true;
      return;
    }

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) this.bridge.redo();
      else this.bridge.undo();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      this.bridge.redo();
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      this.deleteSelection();
    }
  };

  private onKeyUp = (e: KeyboardEvent) => {
    if (e.code === 'Space') {
      this.spacePressed = false;
    }
  };

  private emitSelection() {
    const selected: BoardElement[] = [];
    for (const id of this.selectedIds) {
      const el = this.elementsById.get(id);
      if (el) selected.push(el);
    }
    this.callbacks.onSelectionChanged(selected);
  }

  private bindEvents() {
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('dblclick', this.onDoubleClick);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
  }

  public destroy() {
    cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    this.unsubFont();
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('dblclick', this.onDoubleClick);
    this.canvas.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
  }
}
