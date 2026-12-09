#!/usr/bin/env node
/**
 * Fetches commercial-free Mainland Simplified Chinese fonts, FontPixel pixel fonts
 * (https://fontpixel.com/), and GNU Unifont WOFF2 assets into frontend/public/fonts/.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '../frontend/public/fonts');

const FONTS = [
  {
    file: 'NotoSansSC-Regular.woff2',
    url: 'https://cdn.jsdelivr.net/npm/@fontsource/noto-sans-sc@5.1.0/files/noto-sans-sc-chinese-simplified-400-normal.woff2',
  },
  {
    file: 'LXGWWenKai-Regular.woff2',
    url: 'https://cdn.jsdelivr.net/npm/lxgw-wenkai-webfont@1.7.0/lxgwwenkai-regular.woff2',
  },
  {
    file: 'SmileySans-Oblique.woff2',
    url: 'https://cdn.jsdelivr.net/npm/@chinese-fonts/dyh@1.0.0/dist/SmileySans-Oblique/result.woff2',
  },
  {
    file: 'fusion-pixel-12px-proportional-zh_hans.woff2',
    url: 'https://cdn.jsdelivr.net/gh/TakWolf/fusion-pixel-font@master/build/fusion-pixel-12px-proportional-zh_hans.otf.woff2',
  },
  {
    file: 'ark-pixel-12px-proportional-zh_cn.woff2',
    url: 'https://cdn.jsdelivr.net/gh/TakWolf/ark-pixel-font@master/build/ark-pixel-12px-proportional-zh_cn.otf.woff2',
  },
  {
    file: 'PressStart2P-Regular.woff2',
    url: 'https://cdn.jsdelivr.net/npm/@fontsource/press-start-2p@5.1.0/files/press-start-2p-latin-400-normal.woff2',
  },
  {
    file: 'unifont.woff2',
    url: 'https://cdn.jsdelivr.net/gh/fontpixel/fontpixel.com@main/fonts/unifont/unifont.woff2',
  },
];

async function main() {
  await mkdir(OUT_DIR, { recursive: true });
  for (const font of FONTS) {
    const dest = path.join(OUT_DIR, font.file);
    if (existsSync(dest)) {
      console.log(`[fonts] cached: ${font.file}`);
      continue;
    }
    try {
      console.log(`[fonts] downloading: ${font.file}`);
      const res = await fetch(font.url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      await writeFile(dest, buf);
      console.log(`[fonts] saved ${font.file} (${(buf.byteLength / 1024).toFixed(1)} KB)`);
    } catch (err) {
      console.warn(`[fonts] skipped ${font.file} (will fall back to CDN at runtime):`, err.message);
    }
  }
}

main();
