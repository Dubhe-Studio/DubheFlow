#!/usr/bin/env node
/**
 * Fetches commercial-free Mainland Simplified Chinese fonts, FontPixel pixel fonts
 * (https://fontpixel.com/), and GNU Unifont WOFF2 assets into frontend/public/fonts/.
 *
 * For FontPixel catalogue entries, automatically discovers the exact .woff2 download
 * URL from the FontPixel font detail page if the direct URL changes.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '../frontend/public/fonts');

const FONTS = [
  // Mainland Simplified Chinese commercial-free fonts (10)
  {
    file: 'NotoSansSC-Regular.woff2',
    url: 'https://cdn.jsdelivr.net/npm/@fontsource/noto-sans-sc@5.1.0/files/noto-sans-sc-chinese-simplified-400-normal.woff2',
  },
  {
    file: 'NotoSerifSC-Regular.woff2',
    url: 'https://cdn.jsdelivr.net/npm/@fontsource/noto-serif-sc@5.1.0/files/noto-serif-sc-chinese-simplified-400-normal.woff2',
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
    file: 'HarmonyOS_Sans_SC_Regular.woff2',
    url: 'https://cdn.jsdelivr.net/npm/@chinese-fonts/hcqyt@1.0.0/dist/HarmonyOS_Sans_SC_Regular/result.woff2',
  },
  {
    file: 'AlibabaPuHuiTi-3-55-Regular.woff2',
    url: 'https://cdn.jsdelivr.net/npm/@chinese-fonts/alibabapuhuiti@1.0.0/dist/AlibabaPuHuiTi-3-55-Regular/result.woff2',
  },
  {
    file: 'SarasaGothicSC-Regular.woff2',
    url: 'https://cdn.jsdelivr.net/npm/@chinese-fonts/sarasagothic@1.0.0/dist/SarasaGothicSC-Regular/result.woff2',
  },
  {
    file: 'ZCOOLKuaiLe-Regular.woff2',
    url: 'https://cdn.jsdelivr.net/npm/@fontsource/zcool-kuaile@5.1.0/files/zcool-kuaile-chinese-simplified-400-normal.woff2',
  },
  {
    file: 'ZCOOLQingKeHuangYou-Regular.woff2',
    url: 'https://cdn.jsdelivr.net/npm/@fontsource/zcool-qingke-huangyou@5.1.0/files/zcool-qingke-huangyou-chinese-simplified-400-normal.woff2',
  },
  {
    file: 'MaShanZheng-Regular.woff2',
    url: 'https://cdn.jsdelivr.net/npm/@fontsource/ma-shan-zheng@5.1.0/files/ma-shan-zheng-chinese-simplified-400-normal.woff2',
  },

  // FontPixel open-source pixel CJK & Latin fonts (11)
  {
    file: 'fusion-pixel-12px-proportional-zh_hans.woff2',
    url: 'https://cdn.jsdelivr.net/gh/TakWolf/fusion-pixel-font@master/build/fusion-pixel-12px-proportional-zh_hans.otf.woff2',
  },
  {
    file: 'fusion-bold-pixel.woff2',
    fontpixelSlug: 'fusion-bold-pixel',
    url: 'https://fontpixel.com/downloads/fusion-bold-pixel/fusion-bold-pixel.woff2',
  },
  {
    file: 'chang-ban-dian-song.woff2',
    fontpixelSlug: 'chang-ban-dian-song',
    url: 'https://fontpixel.com/downloads/chang-ban-dian-song/chang-ban-dian-song.woff2',
  },
  {
    file: 'chill-bitmap.woff2',
    fontpixelSlug: 'chill-bitmap',
    url: 'https://fontpixel.com/downloads/chill-bitmap/chill-bitmap.woff2',
  },
  {
    file: 'ren-ou-fang-song-16.woff2',
    fontpixelSlug: 'ren-ou-fang-song-16',
    url: 'https://fontpixel.com/downloads/ren-ou-fang-song-16/ren-ou-fang-song-16.woff2',
  },
  {
    file: 'isas-fangsong.woff2',
    fontpixelSlug: 'isas-fangsong',
    url: 'https://fontpixel.com/downloads/isas-fangsong/isas-fangsong.woff2',
  },
  {
    file: 'isas-song.woff2',
    fontpixelSlug: 'isas-song',
    url: 'https://fontpixel.com/downloads/isas-song/isas-song.woff2',
  },
  {
    file: 'chusung.woff2',
    fontpixelSlug: 'chusung',
    url: 'https://fontpixel.com/downloads/chusung/chusung.woff2',
  },
  {
    file: 'uranus-pixel.woff2',
    fontpixelSlug: 'uranus-pixel',
    url: 'https://fontpixel.com/downloads/uranus-pixel/uranus-pixel.woff2',
  },
  {
    file: 'ark-pixel-12px-proportional-zh_cn.woff2',
    url: 'https://cdn.jsdelivr.net/gh/TakWolf/ark-pixel-font@master/build/ark-pixel-12px-proportional-zh_cn.otf.woff2',
  },
  {
    file: 'PressStart2P-Regular.woff2',
    url: 'https://cdn.jsdelivr.net/npm/@fontsource/press-start-2p@5.1.0/files/press-start-2p-latin-400-normal.woff2',
  },

  // GNU Unifont (1)
  {
    file: 'unifont.woff2',
    fontpixelSlug: 'unifont',
    url: 'https://cdn.jsdelivr.net/gh/fontpixel/fontpixel.com@main/fonts/unifont/unifont.woff2',
  },
];

async function discoverFontPixelWoff2(slug) {
  const pageUrl = `https://fontpixel.com/zh/fonts/${slug}/`;
  const res = await fetch(pageUrl);
  if (!res.ok) return null;
  const html = await res.text();
  const match = html.match(/href="([^"]*\/downloads\/[^"]+\.woff2)"/i);
  if (!match) return null;
  return new URL(match[1], 'https://fontpixel.com').toString();
}

async function fetchBuffer(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });
  for (const font of FONTS) {
    const dest = path.join(OUT_DIR, font.file);
    if (existsSync(dest)) {
      console.log(`[fonts] cached: ${font.file}`);
      continue;
    }
    try {
      let buf = null;
      try {
        console.log(`[fonts] downloading: ${font.file}`);
        buf = await fetchBuffer(font.url);
      } catch (primaryErr) {
        if (font.fontpixelSlug) {
          const discovered = await discoverFontPixelWoff2(font.fontpixelSlug);
          if (discovered) {
            console.log(`[fonts] discovered FontPixel asset: ${discovered}`);
            buf = await fetchBuffer(discovered);
          } else {
            throw primaryErr;
          }
        } else {
          throw primaryErr;
        }
      }
      await writeFile(dest, buf);
      console.log(`[fonts] saved ${font.file} (${(buf.byteLength / 1024).toFixed(1)} KB)`);
    } catch (err) {
      console.warn(`[fonts] skipped ${font.file} (will fall back to CDN at runtime):`, err.message);
    }
  }
}

main();
