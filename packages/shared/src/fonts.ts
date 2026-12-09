export type FontCategory = 'sc' | 'pixel' | 'unifont';

export interface FontDefinition {
  id: string;
  family: string;
  displayNameZh: string;
  displayNameEn: string;
  category: FontCategory;
  license: string;
  sourceUrl: string;
  localFile: string;
  cdnUrl: string;
  fallbackStack: string;
  lineHeightRatio: number;
  isPixel: boolean;
}

export const DEFAULT_FONT_ID = 'noto-sans-sc';

export const FONT_REGISTRY: FontDefinition[] = [
  // Mainland Simplified Chinese free-for-commercial-use fonts
  {
    id: 'noto-sans-sc',
    family: 'Noto Sans SC',
    displayNameZh: '思源黑体 (Noto Sans SC)',
    displayNameEn: 'Noto Sans SC',
    category: 'sc',
    license: 'SIL OFL 1.1',
    sourceUrl: 'https://fonts.google.com/noto/specimen/Noto+Sans+SC',
    localFile: '/fonts/NotoSansSC-Regular.woff2',
    cdnUrl: 'https://cdn.jsdelivr.net/npm/@fontsource/noto-sans-sc@5.1.0/files/noto-sans-sc-chinese-simplified-400-normal.woff2',
    fallbackStack: '"Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif',
    lineHeightRatio: 1.4,
    isPixel: false,
  },
  {
    id: 'lxgw-wenkai',
    family: 'LXGW WenKai',
    displayNameZh: '霞鹜文楷 (LXGW WenKai)',
    displayNameEn: 'LXGW WenKai',
    category: 'sc',
    license: 'SIL OFL 1.1',
    sourceUrl: 'https://github.com/lxgw/LxgwWenKai',
    localFile: '/fonts/LXGWWenKai-Regular.woff2',
    cdnUrl: 'https://cdn.jsdelivr.net/npm/lxgw-wenkai-webfont@1.7.0/lxgwwenkai-regular.woff2',
    fallbackStack: '"LXGW WenKai", "Kaiti SC", "STKaiti", serif',
    lineHeightRatio: 1.45,
    isPixel: false,
  },
  {
    id: 'smiley-sans',
    family: 'Smiley Sans',
    displayNameZh: '得意黑 (Smiley Sans)',
    displayNameEn: 'Smiley Sans',
    category: 'sc',
    license: 'SIL OFL 1.1',
    sourceUrl: 'https://github.com/atelier-anchor/smiley-sans',
    localFile: '/fonts/SmileySans-Oblique.woff2',
    cdnUrl: 'https://cdn.jsdelivr.net/npm/@chinese-fonts/dyh@1.0.0/dist/SmileySans-Oblique/result.woff2',
    fallbackStack: '"Smiley Sans", "Noto Sans SC", sans-serif',
    lineHeightRatio: 1.38,
    isPixel: false,
  },

  // Open-source pixel CJK & Latin fonts catalogued on https://fontpixel.com/
  {
    id: 'fusion-pixel-12',
    family: 'Fusion Pixel 12px',
    displayNameZh: '缝合像素体 12px (FontPixel)',
    displayNameEn: 'Fusion Pixel 12px (FontPixel)',
    category: 'pixel',
    license: 'SIL OFL 1.1',
    sourceUrl: 'https://fontpixel.com/',
    localFile: '/fonts/fusion-pixel-12px-proportional-zh_hans.woff2',
    cdnUrl: 'https://cdn.jsdelivr.net/gh/TakWolf/fusion-pixel-font@master/build/fusion-pixel-12px-proportional-zh_hans.otf.woff2',
    fallbackStack: '"Fusion Pixel 12px", "GNU Unifont", monospace',
    lineHeightRatio: 1.5,
    isPixel: true,
  },
  {
    id: 'ark-pixel-12',
    family: 'Ark Pixel 12px',
    displayNameZh: '方舟像素体 12px (FontPixel)',
    displayNameEn: 'Ark Pixel 12px (FontPixel)',
    category: 'pixel',
    license: 'SIL OFL 1.1',
    sourceUrl: 'https://fontpixel.com/',
    localFile: '/fonts/ark-pixel-12px-proportional-zh_cn.woff2',
    cdnUrl: 'https://cdn.jsdelivr.net/gh/TakWolf/ark-pixel-font@master/build/ark-pixel-12px-proportional-zh_cn.otf.woff2',
    fallbackStack: '"Ark Pixel 12px", "GNU Unifont", monospace',
    lineHeightRatio: 1.5,
    isPixel: true,
  },
  {
    id: 'press-start-2p',
    family: 'Press Start 2P',
    displayNameZh: 'Press Start 2P 像素英文 (FontPixel)',
    displayNameEn: 'Press Start 2P (FontPixel)',
    category: 'pixel',
    license: 'SIL OFL 1.1',
    sourceUrl: 'https://fontpixel.com/',
    localFile: '/fonts/PressStart2P-Regular.woff2',
    cdnUrl: 'https://cdn.jsdelivr.net/npm/@fontsource/press-start-2p@5.1.0/files/press-start-2p-latin-400-normal.woff2',
    fallbackStack: '"Press Start 2P", "Fusion Pixel 12px", "GNU Unifont", monospace',
    lineHeightRatio: 1.6,
    isPixel: true,
  },

  // GNU Unifont (full Unicode bitmap fallback)
  {
    id: 'gnu-unifont',
    family: 'GNU Unifont',
    displayNameZh: 'GNU Unifont 全字符点阵',
    displayNameEn: 'GNU Unifont',
    category: 'unifont',
    license: 'GPLv2+ with Font Exception',
    sourceUrl: 'https://unifoundry.com/unifont/',
    localFile: '/fonts/unifont.woff2',
    cdnUrl: 'https://cdn.jsdelivr.net/gh/fontpixel/fontpixel.com@main/fonts/unifont/unifont.woff2',
    fallbackStack: '"GNU Unifont", monospace',
    lineHeightRatio: 1.5,
    isPixel: true,
  },
];

export function getFontById(idOrFamily: string): FontDefinition {
  const found = FONT_REGISTRY.find(
    (f) => f.id === idOrFamily || f.family.toLowerCase() === idOrFamily.toLowerCase(),
  );
  return found ?? FONT_REGISTRY[0];
}

export function resolveCanvasFontString(fontIdOrFamily: string, fontSize: number, weight: number | string = 400): string {
  const def = getFontById(fontIdOrFamily);
  return `${weight} ${fontSize}px ${def.fallbackStack}`;
}
