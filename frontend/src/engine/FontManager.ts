import { FONT_REGISTRY, getFontById } from '@dubheflow/shared';

class FontManager {
  private loaded = new Set<string>();
  private loading = new Map<string, Promise<void>>();
  private listeners = new Set<() => void>();

  onFontReady(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  async ensureFont(fontIdOrFamily: string, size = 16): Promise<void> {
    const def = getFontById(fontIdOrFamily);
    if (this.loaded.has(def.id)) return;
    if (this.loading.has(def.id)) return this.loading.get(def.id);

    const task = (async () => {
      try {
        if (typeof document !== 'undefined' && document.fonts) {
          await document.fonts.load(`400 ${size}px "${def.family}"`);
        }
      } catch {
        // Fallback stack will still render deterministically
      } finally {
        this.loaded.add(def.id);
        this.loading.delete(def.id);
        this.listeners.forEach((fn) => fn());
      }
    })();

    this.loading.set(def.id, task);
    return task;
  }

  preloadCoreFonts(): void {
    for (const font of FONT_REGISTRY) {
      void this.ensureFont(font.id, 16);
    }
  }
}

export const fontManager = new FontManager();
