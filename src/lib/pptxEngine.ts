import { renderEmfToCanvas, renderWmfToCanvas } from './emfRenderer';
import { releaseCanvas, releaseImageBitmap } from './memoryGuard';

// ---------------------------------------------------------------------------
// Lightweight, Zero-Dependency Pure-TS XML Tree Parser (Browser + Node safe)
// ---------------------------------------------------------------------------

export interface XmlNode {
  tag: string;
  localName: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

export function decodeXmlEntities(str: string): string {
  if (!str.includes('&')) return str;
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const cp = Number(dec);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    });
}

function getLocalName(tag: string): string {
  const idx = tag.indexOf(':');
  return idx >= 0 ? tag.slice(idx + 1) : tag;
}

function parseXmlAttrs(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  if (!raw.trim()) return attrs;
  const attrRe = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(raw)) !== null) {
    const key = m[1]!;
    const val = decodeXmlEntities(m[2] ?? m[3] ?? '');
    attrs[key] = val;
    const colon = key.indexOf(':');
    if (colon >= 0) {
      const local = key.slice(colon + 1);
      if (!(local in attrs)) attrs[local] = val;
    }
  }
  return attrs;
}

export function parseXml(xml: string): XmlNode {
  const root: XmlNode = { tag: '#root', localName: '#root', attrs: {}, children: [], text: '' };
  const stack: XmlNode[] = [root];
  const len = xml.length;
  let i = 0;

  while (i < len) {
    const lt = xml.indexOf('<', i);
    if (lt < 0) {
      const tail = xml.slice(i);
      if (tail) stack[stack.length - 1]!.text += decodeXmlEntities(tail);
      break;
    }

    if (lt > i) {
      const textChunk = xml.slice(i, lt);
      if (textChunk) {
        stack[stack.length - 1]!.text += decodeXmlEntities(textChunk);
      }
    }

    // Comment <!-- ... -->
    if (xml.startsWith('<!--', lt)) {
      const end = xml.indexOf('-->', lt + 4);
      i = end < 0 ? len : end + 3;
      continue;
    }

    // CDATA <![CDATA[ ... ]]>
    if (xml.startsWith('<![CDATA[', lt)) {
      const end = xml.indexOf(']]>', lt + 9);
      const data = end < 0 ? xml.slice(lt + 9) : xml.slice(lt + 9, end);
      stack[stack.length - 1]!.text += data;
      i = end < 0 ? len : end + 3;
      continue;
    }

    // Processing instruction <? ... ?> or DOCTYPE <! ... >
    if (xml[lt + 1] === '?' || xml[lt + 1] === '!') {
      const end = xml.indexOf('>', lt + 2);
      i = end < 0 ? len : end + 1;
      continue;
    }

    // Closing tag </tag>
    if (xml[lt + 1] === '/') {
      const end = xml.indexOf('>', lt + 2);
      const closeTag = (end < 0 ? xml.slice(lt + 2) : xml.slice(lt + 2, end)).trim();
      for (let s = stack.length - 1; s >= 1; s--) {
        if (stack[s]!.tag === closeTag || stack[s]!.localName === getLocalName(closeTag)) {
          stack.length = s;
          break;
        }
      }
      i = end < 0 ? len : end + 1;
      continue;
    }

    // Opening tag <tag attr="val" ...> or <tag ... />
    let gt = -1;
    let inQuote: '"' | "'" | null = null;
    for (let k = lt + 1; k < len; k++) {
      const ch = xml[k]!;
      if (inQuote) {
        if (ch === inQuote) inQuote = null;
      } else if (ch === '"' || ch === "'") {
        inQuote = ch;
      } else if (ch === '>') {
        gt = k;
        break;
      }
    }
    if (gt < 0) break;

    let inside = xml.slice(lt + 1, gt);
    const selfClosing = inside.endsWith('/');
    if (selfClosing) inside = inside.slice(0, -1);

    const spaceIdx = inside.search(/[\s\r\n\t]/);
    const tag = spaceIdx < 0 ? inside.trim() : inside.slice(0, spaceIdx);
    const attrStr = spaceIdx < 0 ? '' : inside.slice(spaceIdx + 1);

    const node: XmlNode = {
      tag,
      localName: getLocalName(tag),
      attrs: parseXmlAttrs(attrStr),
      children: [],
      text: '',
    };

    stack[stack.length - 1]!.children.push(node);
    if (!selfClosing) {
      stack.push(node);
    }
    i = gt + 1;
  }

  return root.children[0] ?? root;
}

function xmlChild(node: XmlNode | undefined, localName: string): XmlNode | undefined {
  if (!node) return undefined;
  return node.children.find((c) => c.localName === localName);
}

function xmlChildren(node: XmlNode | undefined, localName: string): XmlNode[] {
  if (!node) return [];
  return node.children.filter((c) => c.localName === localName);
}

function xmlDescendant(node: XmlNode | undefined, localName: string): XmlNode | undefined {
  if (!node) return undefined;
  for (const c of node.children) {
    if (c.localName === localName) return c;
    const found = xmlDescendant(c, localName);
    if (found) return found;
  }
  return undefined;
}

function xmlDescendants(node: XmlNode | undefined, localName: string, out: XmlNode[] = []): XmlNode[] {
  if (!node) return out;
  for (const c of node.children) {
    if (c.localName === localName) out.push(c);
    xmlDescendants(c, localName, out);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Wingdings / Symbol Private-Use-Area Normalization
// ---------------------------------------------------------------------------

const PUA_GLYPH_MAP: Record<number, string> = {
  0xf06c: '●',
  0xf06d: '○',
  0xf06e: '■',
  0xf06f: '□',
  0xf070: '□',
  0xf071: '❏',
  0xf072: '❑',
  0xf075: '◆',
  0xf076: '❖',
  0xf077: '◆',
  0xf0a3: '≤',
  0xf0a5: '∞',
  0xf0a7: '▪',
  0xf0a8: '□',
  0xf0ab: '↔',
  0xf0ac: '←',
  0xf0ad: '↑',
  0xf0ae: '→',
  0xf0af: '↓',
  0xf0b0: '°',
  0xf0b1: '±',
  0xf0b3: '≥',
  0xf0b4: '×',
  0xf0b7: '•',
  0xf0b8: '÷',
  0xf0b9: '≠',
  0xf0bb: '≈',
  0xf0d8: '➢',
  0xf0dc: '⇐',
  0xf0dd: '⇑',
  0xf0de: '⇒',
  0xf0df: '←',
  0xf0e0: '→',
  0xf0e1: '↑',
  0xf0e2: '↓',
  0xf0e7: '←',
  0xf0e8: '→',
  0xf0e9: '↑',
  0xf0ea: '↓',
  0xf0ef: '←',
  0xf0f0: '→',
  0xf0fb: '✗',
  0xf0fc: '✓',
  0xf0fd: '☒',
  0xf0fe: '☑',
};

const WINGDINGS_ASCII_MAP: Record<string, string> = {
  l: '●',
  n: '■',
  o: '□',
  p: '□',
  q: '❏',
  u: '◆',
  v: '❖',
  '§': '▪',
  '¨': '□',
  'Ø': '➢',
  'ß': '←',
  'à': '→',
  'á': '↑',
  'â': '↓',
  'ç': '←',
  'è': '→',
  'é': '↑',
  'ê': '↓',
  'ï': '←',
  'ð': '→',
  'û': '✗',
  'ü': '✓',
  'ý': '☒',
  'þ': '☑',
};

export function normalizeOfficeGlyphs(text: string, symFont?: string): string {
  if (!text) return '';
  const isWingdings = Boolean(symFont && /wingdings|webdings/i.test(symFont));
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    const cp = ch.charCodeAt(0);
    if (cp >= 0xf000 && cp <= 0xf0ff) {
      out += PUA_GLYPH_MAP[cp] ?? '•';
    } else if (isWingdings && WINGDINGS_ASCII_MAP[ch]) {
      out += WINGDINGS_ASCII_MAP[ch]!;
    } else if (cp === 0x0b) {
      out += '\n';
    } else {
      out += ch;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Data Model for Full-Fidelity Visual PPTX Slides
// ---------------------------------------------------------------------------

export interface PptxBox {
  x: number; // EMU
  y: number; // EMU
  w: number; // EMU
  h: number; // EMU
  rotDeg: number;
  flipH: boolean;
  flipV: boolean;
}

export type PptxFill =
  | { kind: 'none' }
  | { kind: 'solid'; color: string }
  | { kind: 'gradient'; angleDeg: number; stops: Array<{ pos: number; color: string }> }
  | { kind: 'image'; bytes: Uint8Array; mimeType: string; ext: string };

export interface PptxStroke {
  color: string;
  widthEmu: number;
  dash: 'solid' | 'dash' | 'dot';
  headArrow: boolean;
  tailArrow: boolean;
}

export interface PptxTextRun {
  text: string;
  isBreak?: boolean;
  fontSizePt: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  color: string;
  fontFamily: string;
  baseline: number; // >0 superscript, <0 subscript
}

export interface PptxParagraph {
  align: 'l' | 'ctr' | 'r' | 'just';
  level: number;
  marLEmu: number;
  indentEmu: number;
  spaceBeforePt: number;
  spaceAfterPt: number;
  lineSpacingMult: number;
  bulletChar: string | null;
  bulletColor: string | null;
  bulletAutoNum: string | null;
  bulletNone: boolean;
  runs: PptxTextRun[];
}

export interface PptxTextBody {
  lInsEmu: number;
  tInsEmu: number;
  rInsEmu: number;
  bInsEmu: number;
  anchor: 't' | 'ctr' | 'b';
  fontScale: number; // 1.0 default, <1.0 from normAutofit
  spAutoFit: boolean;
  defTabSzEmu: number;
  paragraphs: PptxParagraph[];
}

export interface PptxShapeElement {
  kind: 'shape';
  box: PptxBox;
  geom: string;
  fill: PptxFill;
  stroke: PptxStroke | null;
  textBody: PptxTextBody | null;
  placeholderType: string | null;
  isSlideNumber: boolean;
  isConnector: boolean;
}

export interface PptxPictureElement {
  kind: 'picture';
  box: PptxBox;
  bytes: Uint8Array;
  mimeType: string;
  ext: string;
  srcRect: { l: number; t: number; r: number; b: number };
}

export interface PptxTableCell {
  textBody: PptxTextBody | null;
  fill: PptxFill;
  borderColor: string;
  colSpan: number;
  rowSpan: number;
  skip: boolean;
}

export interface PptxTableElement {
  kind: 'table';
  box: PptxBox;
  colWidthsEmu: number[];
  rowHeightsEmu: number[];
  rows: PptxTableCell[][];
}

export interface PptxChartSeries {
  name: string;
  values: number[];
  color: string;
}

export interface PptxChartElement {
  kind: 'chart';
  box: PptxBox;
  chartType: 'bar' | 'col' | 'line' | 'pie';
  title: string;
  categories: string[];
  series: PptxChartSeries[];
}

export type PptxVisualElement =
  | PptxShapeElement
  | PptxPictureElement
  | PptxTableElement
  | PptxChartElement;

export interface PptxVisualSlide {
  slideNumber: number;
  slideWidthEmu: number;
  slideHeightEmu: number;
  background: PptxFill;
  elements: PptxVisualElement[];
}

export interface ParsedPresentationSlide {
  slideNumber: number;
  title: string;
  subtitle: string;
  bullets: Array<{ text: string; level: number }>;
  tables: string[][][];
  images: Array<{ bytes: Uint8Array; mimeType: string }>;
  isWidescreen: boolean;
  visualSlide?: PptxVisualSlide;
}

// ---------------------------------------------------------------------------
// Theme, Color, and Relationship Helpers
// ---------------------------------------------------------------------------

interface ThemeContext {
  colors: Record<string, string>;
  clrMap: Record<string, string>;
  majorFont: string;
  minorFont: string;
}

const DEFAULT_THEME_COLORS: Record<string, string> = {
  dk1: '000000',
  lt1: 'FFFFFF',
  dk2: '1F497D',
  lt2: 'EEECE1',
  accent1: '4F81BD',
  accent2: 'C0504D',
  accent3: '9BBB59',
  accent4: '8064A2',
  accent5: '4BACC6',
  accent6: 'F79646',
  hlink: '0000FF',
  folHlink: '800080',
};

const DEFAULT_CLR_MAP: Record<string, string> = {
  bg1: 'lt1',
  tx1: 'dk1',
  bg2: 'lt2',
  tx2: 'dk2',
  accent1: 'accent1',
  accent2: 'accent2',
  accent3: 'accent3',
  accent4: 'accent4',
  accent5: 'accent5',
  accent6: 'accent6',
  hlink: 'hlink',
  folHlink: 'folHlink',
};

const CHART_PALETTE = [
  '#4F81BD',
  '#C0504D',
  '#9BBB59',
  '#8064A2',
  '#4BACC6',
  '#F79646',
  '#2C5943',
  '#9A3224',
];

function getExt(path: string): string {
  const idx = path.lastIndexOf('.');
  return idx >= 0 ? path.slice(idx + 1).toLowerCase() : '';
}

function guessMime(path: string): string {
  const ext = getExt(path);
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'bmp') return 'image/bmp';
  if (ext === 'svg') return 'image/svg+xml';
  if (ext === 'emf') return 'image/x-emf';
  if (ext === 'wmf') return 'image/x-wmf';
  return 'image/jpeg';
}

function normalizeZipPath(baseDir: string, target: string): string {
  const cleanTarget = target.replace(/\\/g, '/');
  const raw = cleanTarget.startsWith('/') ? cleanTarget.slice(1) : `${baseDir}${cleanTarget}`;
  const parts = raw.split('/');
  const out: string[] = [];
  for (const p of parts) {
    if (!p || p === '.') continue;
    if (p === '..') out.pop();
    else out.push(p);
  }
  return out.join('/');
}

function dirOf(zipPath: string): string {
  const idx = zipPath.lastIndexOf('/');
  return idx >= 0 ? zipPath.slice(0, idx + 1) : '';
}

function relsPathFor(zipPath: string): string {
  const idx = zipPath.lastIndexOf('/');
  const dir = idx >= 0 ? zipPath.slice(0, idx + 1) : '';
  const name = idx >= 0 ? zipPath.slice(idx + 1) : zipPath;
  return `${dir}_rels/${name}.rels`;
}

interface RelEntry {
  id: string;
  type: string;
  target: string;
}

function parseRels(
  files: Record<string, Uint8Array>,
  strFromU8: (u: Uint8Array) => string,
  partPath: string,
): Map<string, RelEntry> {
  const map = new Map<string, RelEntry>();
  const rPath = relsPathFor(partPath);
  const raw = files[rPath];
  if (!raw) return map;
  const baseDir = dirOf(partPath);
  const doc = parseXml(strFromU8(raw));
  for (const rel of xmlDescendants(doc, 'Relationship')) {
    const id = rel.attrs.Id;
    const target = rel.attrs.Target;
    if (!id || !target) continue;
    if ((rel.attrs.TargetMode ?? '').toLowerCase() === 'external') continue;
    map.set(id, {
      id,
      type: rel.attrs.Type ?? '',
      target: normalizeZipPath(baseDir, target),
    });
  }
  return map;
}

function parseTheme(
  files: Record<string, Uint8Array>,
  strFromU8: (u: Uint8Array) => string,
  themePath: string | undefined,
): ThemeContext {
  const colors: Record<string, string> = { ...DEFAULT_THEME_COLORS };
  let majorFont = 'Calibri';
  let minorFont = 'Calibri';

  if (themePath && files[themePath]) {
    const doc = parseXml(strFromU8(files[themePath]!));
    const clrScheme = xmlDescendant(doc, 'clrScheme');
    if (clrScheme) {
      for (const c of clrScheme.children) {
        const srgb = xmlChild(c, 'srgbClr');
        const sys = xmlChild(c, 'sysClr');
        const hex = srgb?.attrs.val ?? sys?.attrs.lastClr;
        if (hex && /^[0-9a-fA-F]{6}$/.test(hex)) {
          colors[c.localName] = hex.toUpperCase();
        }
      }
    }
    const fontScheme = xmlDescendant(doc, 'fontScheme');
    if (fontScheme) {
      const maj = xmlDescendant(xmlChild(fontScheme, 'majorFont'), 'latin')?.attrs.typeface;
      const min = xmlDescendant(xmlChild(fontScheme, 'minorFont'), 'latin')?.attrs.typeface;
      if (maj) majorFont = maj;
      if (min) minorFont = min;
    }
  }

  return {
    colors,
    clrMap: { ...DEFAULT_CLR_MAP },
    majorFont,
    minorFont,
  };
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h / 6, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) {
    const v = clampByte(l * 255);
    return [v, v, v];
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    clampByte(hue2rgb(p, q, h + 1 / 3) * 255),
    clampByte(hue2rgb(p, q, h) * 255),
    clampByte(hue2rgb(p, q, h - 1 / 3) * 255),
  ];
}

function resolveColorNode(colorParent: XmlNode | undefined, theme: ThemeContext): string | null {
  if (!colorParent) return null;
  let hex: string | null = null;
  let colorNode: XmlNode | undefined;

  const srgb = xmlChild(colorParent, 'srgbClr');
  const scheme = xmlChild(colorParent, 'schemeClr');
  const prst = xmlChild(colorParent, 'prstClr');
  const sys = xmlChild(colorParent, 'sysClr');

  if (srgb?.attrs.val) {
    hex = srgb.attrs.val;
    colorNode = srgb;
  } else if (scheme?.attrs.val) {
    const key = scheme.attrs.val;
    const mapped = theme.clrMap[key] ?? key;
    hex = theme.colors[mapped] ?? theme.colors[key] ?? '000000';
    colorNode = scheme;
  } else if (sys?.attrs.lastClr) {
    hex = sys.attrs.lastClr;
    colorNode = sys;
  } else if (prst?.attrs.val) {
    const presetMap: Record<string, string> = {
      black: '000000',
      white: 'FFFFFF',
      red: 'FF0000',
      blue: '0000FF',
      green: '008000',
      gray: '808080',
      grey: '808080',
      yellow: 'FFFF00',
      orange: 'FFA500',
      navy: '000080',
    };
    hex = presetMap[prst.attrs.val.toLowerCase()] ?? '000000';
    colorNode = prst;
  }

  if (!hex || !/^[0-9a-fA-F]{6}$/.test(hex)) return null;

  let r = parseInt(hex.slice(0, 2), 16);
  let g = parseInt(hex.slice(2, 4), 16);
  let b = parseInt(hex.slice(4, 6), 16);
  let alpha = 1;

  if (colorNode) {
    const tint = xmlChild(colorNode, 'tint')?.attrs.val;
    const shade = xmlChild(colorNode, 'shade')?.attrs.val;
    const lumMod = xmlChild(colorNode, 'lumMod')?.attrs.val;
    const lumOff = xmlChild(colorNode, 'lumOff')?.attrs.val;
    const alphaNode = xmlChild(colorNode, 'alpha')?.attrs.val;

    if (tint) {
      const f = Number(tint) / 100000;
      r = clampByte(r * f + 255 * (1 - f));
      g = clampByte(g * f + 255 * (1 - f));
      b = clampByte(b * f + 255 * (1 - f));
    }
    if (shade) {
      const f = Number(shade) / 100000;
      r = clampByte(r * f);
      g = clampByte(g * f);
      b = clampByte(b * f);
    }
    if (lumMod || lumOff) {
      const [h, s, l0] = rgbToHsl(r, g, b);
      let l = l0;
      if (lumMod) l = l * (Number(lumMod) / 100000);
      if (lumOff) l = l + Number(lumOff) / 100000;
      [r, g, b] = hslToRgb(h, s, Math.max(0, Math.min(1, l)));
    }
    if (alphaNode) {
      alpha = Math.max(0, Math.min(1, Number(alphaNode) / 100000));
    }
  }

  if (alpha < 0.999) {
    return `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
  }
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

function resolveFillNode(
  parent: XmlNode | undefined,
  theme: ThemeContext,
  rels: Map<string, RelEntry>,
  files: Record<string, Uint8Array>,
): PptxFill | null {
  if (!parent) return null;
  if (xmlChild(parent, 'noFill')) return { kind: 'none' };

  const solid = xmlChild(parent, 'solidFill');
  if (solid) {
    const color = resolveColorNode(solid, theme);
    if (color) return { kind: 'solid', color };
  }

  const grad = xmlChild(parent, 'gradFill');
  if (grad) {
    const gsLst = xmlChild(grad, 'gsLst');
    const stops: Array<{ pos: number; color: string }> = [];
    for (const gs of xmlChildren(gsLst, 'gs')) {
      const pos = Math.max(0, Math.min(1, Number(gs.attrs.pos ?? '0') / 100000));
      const color = resolveColorNode(gs, theme);
      if (color) stops.push({ pos, color });
    }
    const lin = xmlChild(grad, 'lin');
    const angleDeg = lin?.attrs.ang ? Number(lin.attrs.ang) / 60000 : 90;
    if (stops.length > 0) {
      stops.sort((a, b) => a.pos - b.pos);
      return { kind: 'gradient', angleDeg, stops };
    }
  }

  const blipFill = xmlChild(parent, 'blipFill');
  if (blipFill) {
    const blip = xmlChild(blipFill, 'blip');
    const rId = blip?.attrs['r:embed'] ?? blip?.attrs.embed;
    if (rId) {
      const rel = rels.get(rId);
      if (rel && files[rel.target]) {
        return {
          kind: 'image',
          bytes: files[rel.target]!,
          mimeType: guessMime(rel.target),
          ext: getExt(rel.target),
        };
      }
    }
  }

  return null;
}

function resolveStrokeNode(spPr: XmlNode | undefined, theme: ThemeContext): PptxStroke | null {
  const ln = xmlChild(spPr, 'ln');
  if (!ln || xmlChild(ln, 'noFill')) return null;

  const solid = xmlChild(ln, 'solidFill');
  const color = resolveColorNode(solid, theme);
  if (!color) return null;

  const widthEmu = ln.attrs.w ? Math.max(6350, Number(ln.attrs.w)) : 12700;
  const prstDash = xmlChild(ln, 'prstDash')?.attrs.val ?? 'solid';
  const dash: PptxStroke['dash'] = prstDash.includes('dot')
    ? 'dot'
    : prstDash.includes('dash')
      ? 'dash'
      : 'solid';
  const headType = xmlChild(ln, 'headEnd')?.attrs.type;
  const tailType = xmlChild(ln, 'tailEnd')?.attrs.type;
  const headArrow = Boolean(headType && headType !== 'none');
  const tailArrow = Boolean(tailType && tailType !== 'none');

  return { color, widthEmu, dash, headArrow, tailArrow };
}

function parseXfrm(xfrm: XmlNode | undefined): PptxBox | null {
  if (!xfrm) return null;
  const off = xmlChild(xfrm, 'off');
  const ext = xmlChild(xfrm, 'ext');
  if (!off || !ext) return null;
  const x = Number(off.attrs.x ?? '0');
  const y = Number(off.attrs.y ?? '0');
  const w = Number(ext.attrs.cx ?? '0');
  const h = Number(ext.attrs.cy ?? '0');
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) {
    return null;
  }
  const rotDeg = xfrm.attrs.rot ? Number(xfrm.attrs.rot) / 60000 : 0;
  const flipH = xfrm.attrs.flipH === '1' || xfrm.attrs.flipH === 'true';
  const flipV = xfrm.attrs.flipV === '1' || xfrm.attrs.flipV === 'true';
  return { x, y, w, h, rotDeg, flipH, flipV };
}

// ---------------------------------------------------------------------------
// Text Style Inheritance & Math/Paragraph Parsing
// ---------------------------------------------------------------------------

interface LevelStyleDefaults {
  fontSizePt?: number;
  bold?: boolean;
  italic?: boolean;
  color?: string;
  fontFamily?: string;
  align?: 'l' | 'ctr' | 'r' | 'just';
  marLEmu?: number;
  indentEmu?: number;
  bulletChar?: string | null;
  bulletAutoNum?: string | null;
  bulletNone?: boolean;
  defTabSzEmu?: number;
}

function mapThemeFont(typeface: string | undefined, theme: ThemeContext): string | undefined {
  if (!typeface) return undefined;
  if (typeface === '+mj-lt' || typeface === '+mj-ea' || typeface === '+mj-cs') return theme.majorFont;
  if (typeface === '+mn-lt' || typeface === '+mn-ea' || typeface === '+mn-cs') return theme.minorFont;
  return typeface;
}

function extractLevelStyle(
  lvlNode: XmlNode | undefined,
  theme: ThemeContext,
): LevelStyleDefaults {
  if (!lvlNode) return {};
  const out: LevelStyleDefaults = {};
  const algn = lvlNode.attrs.algn;
  if (algn === 'l' || algn === 'ctr' || algn === 'r' || algn === 'just') out.align = algn;
  if (lvlNode.attrs.marL !== undefined) {
    const v = Number(lvlNode.attrs.marL);
    if (Number.isFinite(v) && v >= 0 && v < 4_000_000) out.marLEmu = v;
  }
  if (lvlNode.attrs.indent !== undefined) {
    const v = Number(lvlNode.attrs.indent);
    if (Number.isFinite(v) && Math.abs(v) < 4_000_000) out.indentEmu = v;
  }
  if (lvlNode.attrs.defTabSz !== undefined) {
    const v = Number(lvlNode.attrs.defTabSz);
    if (Number.isFinite(v) && v > 0) out.defTabSzEmu = v;
  }

  if (xmlChild(lvlNode, 'buNone')) out.bulletNone = true;
  const buChar = xmlChild(lvlNode, 'buChar')?.attrs.char;
  if (buChar) out.bulletChar = normalizeOfficeGlyphs(buChar);
  const buAuto = xmlChild(lvlNode, 'buAutoNum')?.attrs.type;
  if (buAuto) out.bulletAutoNum = buAuto;

  const defRPr = xmlChild(lvlNode, 'defRPr');
  if (defRPr) {
    if (defRPr.attrs.sz) out.fontSizePt = Number(defRPr.attrs.sz) / 100;
    if (defRPr.attrs.b !== undefined) out.bold = defRPr.attrs.b === '1' || defRPr.attrs.b === 'true';
    if (defRPr.attrs.i !== undefined) out.italic = defRPr.attrs.i === '1' || defRPr.attrs.i === 'true';
    const solid = xmlChild(defRPr, 'solidFill');
    const col = resolveColorNode(solid, theme);
    if (col) out.color = col;
    const latin = xmlChild(defRPr, 'latin')?.attrs.typeface;
    const mapped = mapThemeFont(latin, theme);
    if (mapped) out.fontFamily = mapped;
  }
  return out;
}

function parseListStyles(
  lstStyleNode: XmlNode | undefined,
  theme: ThemeContext,
): Record<number, LevelStyleDefaults> {
  const res: Record<number, LevelStyleDefaults> = {};
  if (!lstStyleNode) return res;
  for (let lvl = 0; lvl < 9; lvl++) {
    const node = xmlChild(lstStyleNode, `lvl${lvl + 1}pPr`);
    if (node) res[lvl] = extractLevelStyle(node, theme);
  }
  return res;
}

function mergeStyleDefaults(...layers: Array<LevelStyleDefaults | undefined>): LevelStyleDefaults {
  const merged: LevelStyleDefaults = {};
  for (const layer of layers) {
    if (!layer) continue;
    if (layer.fontSizePt !== undefined) merged.fontSizePt = layer.fontSizePt;
    if (layer.bold !== undefined) merged.bold = layer.bold;
    if (layer.italic !== undefined) merged.italic = layer.italic;
    if (layer.color !== undefined) merged.color = layer.color;
    if (layer.fontFamily !== undefined) merged.fontFamily = layer.fontFamily;
    if (layer.align !== undefined) merged.align = layer.align;
    if (layer.marLEmu !== undefined) merged.marLEmu = layer.marLEmu;
    if (layer.indentEmu !== undefined) merged.indentEmu = layer.indentEmu;
    if (layer.defTabSzEmu !== undefined) merged.defTabSzEmu = layer.defTabSzEmu;
    if (layer.bulletNone) {
      merged.bulletNone = true;
      merged.bulletChar = null;
      merged.bulletAutoNum = null;
    }
    if (layer.bulletChar) {
      merged.bulletNone = false;
      merged.bulletChar = layer.bulletChar;
    }
    if (layer.bulletAutoNum) {
      merged.bulletNone = false;
      merged.bulletAutoNum = layer.bulletAutoNum;
    }
  }
  return merged;
}

/**
 * Convert an OOXML Math node (<m:oMath> / <m:oMathPara>) into readable mathematical Unicode text.
 */
function extractMathText(node: XmlNode): string {
  switch (node.localName) {
    case 't':
      return node.text;
    case 'f': {
      const num = xmlChild(node, 'num');
      const den = xmlChild(node, 'den');
      const n = num ? extractMathText(num).trim() : '';
      const d = den ? extractMathText(den).trim() : '';
      return n && d ? `(${n})/(${d})` : `${n}${d}`;
    }
    case 'sSup': {
      const e = xmlChild(node, 'e');
      const sup = xmlChild(node, 'sup');
      return `${e ? extractMathText(e) : ''}^(${sup ? extractMathText(sup) : ''})`;
    }
    case 'sSub': {
      const e = xmlChild(node, 'e');
      const sub = xmlChild(node, 'sub');
      return `${e ? extractMathText(e) : ''}_${sub ? extractMathText(sub) : ''}`;
    }
    case 'rad': {
      const e = xmlChild(node, 'e');
      return `√(${e ? extractMathText(e) : ''})`;
    }
    default:
      return node.children.map(extractMathText).join('');
  }
}

interface PlaceholderTemplate {
  type: string;
  idx: string;
  box: PptxBox | null;
  lstStyles: Record<number, LevelStyleDefaults>;
  anchor: 't' | 'ctr' | 'b';
  fill: PptxFill | null;
}

interface MasterStyleBundle {
  titleStyles: Record<number, LevelStyleDefaults>;
  bodyStyles: Record<number, LevelStyleDefaults>;
  otherStyles: Record<number, LevelStyleDefaults>;
  placeholdersByIdx: Map<string, PlaceholderTemplate>;
  placeholdersByType: Map<string, PlaceholderTemplate>;
}

function parseTextBody(
  txBody: XmlNode | undefined,
  theme: ThemeContext,
  placeholderType: string | null,
  styleLayers: Array<Record<number, LevelStyleDefaults> | undefined>,
  defaultAnchor: 't' | 'ctr' | 'b' = 't',
  shapeTextColorFallback?: string,
): PptxTextBody | null {
  if (!txBody) return null;

  const bodyPr = xmlChild(txBody, 'bodyPr');
  const lInsEmu = bodyPr?.attrs.lIns !== undefined ? Number(bodyPr.attrs.lIns) : 91440;
  const tInsEmu = bodyPr?.attrs.tIns !== undefined ? Number(bodyPr.attrs.tIns) : 45720;
  const rInsEmu = bodyPr?.attrs.rIns !== undefined ? Number(bodyPr.attrs.rIns) : 91440;
  const bInsEmu = bodyPr?.attrs.bIns !== undefined ? Number(bodyPr.attrs.bIns) : 45720;
  const anchorRaw = bodyPr?.attrs.anchor;
  const anchor: 't' | 'ctr' | 'b' =
    anchorRaw === 'ctr' || anchorRaw === 'b' || anchorRaw === 't' ? anchorRaw : defaultAnchor;

  const normAuto = xmlChild(bodyPr, 'normAutofit');
  const fontScale = normAuto?.attrs.fontScale
    ? Math.max(0.45, Math.min(1, Number(normAuto.attrs.fontScale) / 100000))
    : 1;
  const spAutoFit = Boolean(xmlChild(bodyPr, 'spAutoFit'));

  const localLstStyles = parseListStyles(xmlChild(txBody, 'lstStyle'), theme);
  const allLayers = [...styleLayers, localLstStyles];

  const isTitlePh = placeholderType === 'title' || placeholderType === 'ctrtitle';
  const defaultBasePt = isTitlePh ? 32 : placeholderType === 'subtitle' ? 22 : 18;
  const defaultAlign: 'l' | 'ctr' | 'r' | 'just' =
    placeholderType === 'ctrtitle' || placeholderType === 'subtitle' ? 'ctr' : 'l';

  const paragraphs: PptxParagraph[] = [];
  let defTabSzEmu = 914400;

  for (const pNode of xmlChildren(txBody, 'p')) {
    const pPr = xmlChild(pNode, 'pPr');
    const level = Math.max(0, Math.min(8, Number(pPr?.attrs.lvl ?? '0') || 0));

    const inherited = mergeStyleDefaults(
      ...allLayers.map((l) => l?.[level] ?? l?.[0]),
    );
    if (inherited.defTabSzEmu) defTabSzEmu = inherited.defTabSzEmu;

    const alignAttr = pPr?.attrs.algn;
    const align: 'l' | 'ctr' | 'r' | 'just' =
      alignAttr === 'l' || alignAttr === 'ctr' || alignAttr === 'r' || alignAttr === 'just'
        ? alignAttr
        : inherited.align ?? defaultAlign;

    // Protect against pathological Office marL values (e.g. 37931725 EMU in Slide 17's lvl2pPr!)
    let marLEmu = inherited.marLEmu ?? level * 285750;
    if (pPr?.attrs.marL !== undefined) {
      const v = Number(pPr.attrs.marL);
      if (Number.isFinite(v) && v >= 0 && v < 4_000_000) marLEmu = v;
    }
    let indentEmu = inherited.indentEmu ?? 0;
    if (pPr?.attrs.indent !== undefined) {
      const v = Number(pPr.attrs.indent);
      if (Number.isFinite(v) && Math.abs(v) < 4_000_000) indentEmu = v;
    }

    const baseFontPt = inherited.fontSizePt ?? defaultBasePt;

    // Paragraph spacing
    let spaceBeforePt = 0;
    const spcBef = xmlChild(pPr, 'spcBef');
    const spcBefPts = xmlChild(spcBef, 'spcPts')?.attrs.val;
    const spcBefPct = xmlChild(spcBef, 'spcPct')?.attrs.val;
    if (spcBefPts) spaceBeforePt = Number(spcBefPts) / 100;
    else if (spcBefPct) spaceBeforePt = baseFontPt * (Number(spcBefPct) / 100000);

    let spaceAfterPt = 0;
    const spcAft = xmlChild(pPr, 'spcAft');
    const spcAftPts = xmlChild(spcAft, 'spcPts')?.attrs.val;
    const spcAftPct = xmlChild(spcAft, 'spcPct')?.attrs.val;
    if (spcAftPts) spaceAfterPt = Number(spcAftPts) / 100;
    else if (spcAftPct) spaceAfterPt = baseFontPt * (Number(spcAftPct) / 100000);

    let lineSpacingMult = 1.18;
    const lnSpc = xmlChild(pPr, 'lnSpc');
    const lnSpcPct = xmlChild(lnSpc, 'spcPct')?.attrs.val;
    if (lnSpcPct) {
      lineSpacingMult = Math.max(0.95, Math.min(2.2, (Number(lnSpcPct) / 100000) * 1.14));
    }

    // Bullet configuration
    const pHasBuNone = Boolean(xmlChild(pPr, 'buNone'));
    const pBuChar = xmlChild(pPr, 'buChar')?.attrs.char;
    const pBuAuto = xmlChild(pPr, 'buAutoNum')?.attrs.type;
    const pBuFont = xmlChild(pPr, 'buFont')?.attrs.typeface;
    const buClrNode = xmlChild(pPr, 'buClr');
    const bulletColor = resolveColorNode(buClrNode, theme);

    const bulletNone = pHasBuNone || (!pBuChar && !pBuAuto && Boolean(inherited.bulletNone));
    let bulletChar: string | null = null;
    let bulletAutoNum: string | null = null;
    if (!bulletNone) {
      if (pBuChar) bulletChar = normalizeOfficeGlyphs(pBuChar, pBuFont);
      else if (pBuAuto) bulletAutoNum = pBuAuto;
      else if (inherited.bulletChar) bulletChar = inherited.bulletChar;
      else if (inherited.bulletAutoNum) bulletAutoNum = inherited.bulletAutoNum;
    }

    const runs: PptxTextRun[] = [];
    const buildRunStyle = (rPr: XmlNode | undefined) => {
      const sz = rPr?.attrs.sz ? Number(rPr.attrs.sz) / 100 : baseFontPt;
      const bold =
        rPr?.attrs.b !== undefined
          ? rPr.attrs.b === '1' || rPr.attrs.b === 'true'
          : inherited.bold ?? false;
      const italic =
        rPr?.attrs.i !== undefined
          ? rPr.attrs.i === '1' || rPr.attrs.i === 'true'
          : inherited.italic ?? false;
      const underline = Boolean(rPr?.attrs.u && rPr.attrs.u !== 'none');
      const strike = Boolean(rPr?.attrs.strike && rPr.attrs.strike !== 'noStrike');
      const baseline = rPr?.attrs.baseline ? Number(rPr.attrs.baseline) : 0;

      const runSolid = xmlChild(rPr, 'solidFill');
      const color =
        resolveColorNode(runSolid, theme) ??
        inherited.color ??
        shapeTextColorFallback ??
        `#${theme.colors[theme.clrMap.tx1 ?? 'dk1'] ?? '000000'}`;

      const latinFont = xmlChild(rPr, 'latin')?.attrs.typeface;
      const fontFamily =
        mapThemeFont(latinFont, theme) ??
        inherited.fontFamily ??
        (isTitlePh ? theme.majorFont : theme.minorFont);

      return { sz, bold, italic, underline, strike, color, fontFamily, baseline, latinFont };
    };

    const collectChildren = (container: XmlNode) => {
      for (const ch of container.children) {
        if (ch.localName === 'r' || ch.localName === 'fld') {
          const rPr = xmlChild(ch, 'rPr');
          const tNode = xmlChild(ch, 't');
          if (!tNode) continue;
          const st = buildRunStyle(rPr);
          // Per ECMA-376, <a:sym> applies ONLY to PUA U+F000-U+F0FF glyphs; only remap ASCII if <a:latin> itself is Wingdings/Webdings
          const clean = normalizeOfficeGlyphs(tNode.text, st.latinFont);
          if (clean.length > 0) {
            runs.push({
              text: clean,
              fontSizePt: st.sz,
              bold: st.bold,
              italic: st.italic,
              underline: st.underline,
              strike: st.strike,
              color: st.color,
              fontFamily: st.fontFamily,
              baseline: st.baseline,
            });
          }
        } else if (ch.localName === 'br') {
          const rPr = xmlChild(ch, 'rPr');
          const st = buildRunStyle(rPr);
          runs.push({
            text: '\n',
            isBreak: true,
            fontSizePt: st.sz,
            bold: st.bold,
            italic: st.italic,
            underline: false,
            strike: false,
            color: st.color,
            fontFamily: st.fontFamily,
            baseline: 0,
          });
        } else if (ch.localName === 'AlternateContent') {
          const choice = xmlChild(ch, 'Choice');
          const fallback = xmlChild(ch, 'Fallback');
          const mathInChoice = xmlDescendant(choice, 'oMath') ?? xmlDescendant(choice, 'oMathPara');
          if (mathInChoice) {
            const mathTxt = extractMathText(mathInChoice).trim();
            if (mathTxt) {
              const st = buildRunStyle(undefined);
              runs.push({
                text: mathTxt,
                fontSizePt: st.sz,
                bold: false,
                italic: true,
                underline: false,
                strike: false,
                color: st.color,
                fontFamily: 'Cambria Math, Georgia, serif',
                baseline: 0,
              });
            }
          } else if (fallback) {
            collectChildren(fallback);
          } else if (choice) {
            collectChildren(choice);
          }
        } else if (ch.localName === 'm' || ch.localName === 'oMath' || ch.localName === 'oMathPara') {
          const mathTxt = extractMathText(ch).trim();
          if (mathTxt) {
            const st = buildRunStyle(undefined);
            runs.push({
              text: mathTxt,
              fontSizePt: st.sz,
              bold: false,
              italic: true,
              underline: false,
              strike: false,
              color: st.color,
              fontFamily: 'Cambria Math, Georgia, serif',
              baseline: 0,
            });
          }
        }
      }
    };

    collectChildren(pNode);

    // Avoid duplicating a bullet when the author already typed a literal bullet character (e.g. Slide 2, 3, 10)
    const firstNonEmpty = runs.find((r) => !r.isBreak && r.text.trim().length > 0);
    if (firstNonEmpty && /^[\s\t]*[•▪–\-❖➢●○■□]/.test(firstNonEmpty.text)) {
      bulletChar = null;
      bulletAutoNum = null;
    }

    // Preserve empty paragraphs only if there are already paragraphs (spacing)
    if (runs.length > 0 || paragraphs.length > 0) {
      paragraphs.push({
        align,
        level,
        marLEmu,
        indentEmu,
        spaceBeforePt,
        spaceAfterPt,
        lineSpacingMult,
        bulletChar,
        bulletColor,
        bulletAutoNum,
        bulletNone,
        runs,
      });
    }
  }

  // Trim trailing completely empty paragraphs
  while (paragraphs.length > 0 && paragraphs[paragraphs.length - 1]!.runs.length === 0) {
    paragraphs.pop();
  }

  if (paragraphs.length === 0) return null;

  return {
    lInsEmu,
    tInsEmu,
    rInsEmu,
    bInsEmu,
    anchor,
    fontScale,
    spAutoFit,
    defTabSzEmu,
    paragraphs,
  };
}

// ---------------------------------------------------------------------------
// Chart & SmartArt Extractors
// ---------------------------------------------------------------------------

function parseChartXml(
  chartXml: string,
  box: PptxBox,
): PptxChartElement | null {
  const doc = parseXml(chartXml);
  const titleParts = xmlDescendants(xmlDescendant(doc, 'title'), 't')
    .map((n) => n.text.trim())
    .filter(Boolean);
  const title = titleParts.join(' ');

  const plotArea = xmlDescendant(doc, 'plotArea');
  if (!plotArea) return null;

  let chartType: PptxChartElement['chartType'] = 'col';
  let chartNode: XmlNode | undefined;

  if ((chartNode = xmlChild(plotArea, 'barChart') ?? xmlChild(plotArea, 'bar3DChart'))) {
    const dir = xmlChild(chartNode, 'barDir')?.attrs.val;
    chartType = dir === 'bar' ? 'bar' : 'col';
  } else if ((chartNode = xmlChild(plotArea, 'lineChart') ?? xmlChild(plotArea, 'line3DChart') ?? xmlChild(plotArea, 'areaChart'))) {
    chartType = 'line';
  } else if ((chartNode = xmlChild(plotArea, 'pieChart') ?? xmlChild(plotArea, 'pie3DChart') ?? xmlChild(plotArea, 'doughnutChart'))) {
    chartType = 'pie';
  } else {
    chartNode = plotArea.children.find((c) => c.localName.endsWith('Chart'));
  }
  if (!chartNode) return null;

  const categories: string[] = [];
  const series: PptxChartSeries[] = [];

  const serNodes = xmlChildren(chartNode, 'ser');
  for (let sIdx = 0; sIdx < serNodes.length; sIdx++) {
    const ser = serNodes[sIdx]!;
    const txNode = xmlChild(ser, 'tx');
    const name =
      xmlDescendant(txNode, 'v')?.text.trim() ??
      xmlDescendant(txNode, 't')?.text.trim() ??
      `Serie ${sIdx + 1}`;

    if (categories.length === 0) {
      const catNode = xmlChild(ser, 'cat') ?? xmlChild(ser, 'xVal');
      const pts = xmlDescendants(catNode, 'pt');
      for (const pt of pts) {
        const v = xmlChild(pt, 'v')?.text.trim();
        if (v !== undefined) categories.push(v);
      }
    }

    const valNode = xmlChild(ser, 'val') ?? xmlChild(ser, 'yVal');
    const vals: number[] = [];
    for (const pt of xmlDescendants(valNode, 'pt')) {
      const n = Number(xmlChild(pt, 'v')?.text.trim() ?? '0');
      vals.push(Number.isFinite(n) ? n : 0);
    }

    if (vals.length > 0) {
      series.push({
        name,
        values: vals,
        color: CHART_PALETTE[sIdx % CHART_PALETTE.length]!,
      });
    }
  }

  if (series.length === 0) return null;
  return { kind: 'chart', box, chartType, title, categories, series };
}

function parseSmartArtFallback(
  files: Record<string, Uint8Array>,
  strFromU8: (u: Uint8Array) => string,
  rels: Map<string, RelEntry>,
  relIdsNode: XmlNode,
  frameBox: PptxBox,
  theme: ThemeContext,
): PptxVisualElement[] {
  const dmId = relIdsNode.attrs['r:dm'] ?? relIdsNode.attrs.dm;
  const dmRel = dmId ? rels.get(dmId) : undefined;

  // 1) Try pre-rendered diagram drawing XML (`ppt/diagrams/drawing*.xml`)
  let drawingPath: string | null = null;
  for (const rel of rels.values()) {
    if (rel.type.includes('diagramDrawing') && files[rel.target]) {
      drawingPath = rel.target;
      break;
    }
  }
  if (!drawingPath && dmRel) {
    const numMatch = dmRel.target.match(/data(\d+)\.xml$/i);
    if (numMatch?.[1]) {
      const candidate = `ppt/diagrams/drawing${numMatch[1]}.xml`;
      if (files[candidate]) drawingPath = candidate;
    }
  }

  if (drawingPath && files[drawingPath]) {
    const drawDoc = parseXml(strFromU8(files[drawingPath]!));
    const drawRels = parseRels(files, strFromU8, drawingPath);
    const spTree = xmlDescendant(drawDoc, 'spTree');
    if (spTree) {
      const out: PptxVisualElement[] = [];
      for (const sp of xmlChildren(spTree, 'sp')) {
        const spPr = xmlChild(sp, 'spPr');
        const box = parseXfrm(xmlChild(spPr, 'xfrm'));
        if (!box) continue;
        const absBox: PptxBox = {
          ...box,
          x: frameBox.x + box.x,
          y: frameBox.y + box.y,
        };
        const geom = xmlChild(spPr, 'prstGeom')?.attrs.prst ?? 'roundRect';
        const fill = resolveFillNode(spPr, theme, drawRels, files) ?? { kind: 'solid', color: '#E8EEF5' };
        const stroke = resolveStrokeNode(spPr, theme);
        const txBody = parseTextBody(xmlChild(sp, 'txBody'), theme, null, [], 'ctr');
        out.push({
          kind: 'shape',
          box: absBox,
          geom,
          fill,
          stroke,
          textBody: txBody,
          placeholderType: null,
          isSlideNumber: false,
          isConnector: false,
        });
      }
      if (out.length > 0) return out;
    }
  }

  // 2) Fallback: lay out text nodes from `ppt/diagrams/data*.xml` as crisp cards inside the frame
  if (dmRel && files[dmRel.target]) {
    const dataDoc = parseXml(strFromU8(files[dmRel.target]!));
    const labels: string[] = [];
    for (const pt of xmlDescendants(dataDoc, 'pt')) {
      if (pt.attrs.type && pt.attrs.type !== 'node') continue;
      const txt = xmlDescendants(pt, 't')
        .map((t) => normalizeOfficeGlyphs(t.text))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (txt) labels.push(txt);
    }
    if (labels.length > 0) {
      const count = labels.length;
      const cols = count <= 4 ? count : Math.ceil(Math.sqrt(count));
      const rows = Math.ceil(count / cols);
      const gapX = Math.round(frameBox.w * 0.03);
      const gapY = Math.round(frameBox.h * 0.06);
      const cardW = Math.max(100000, Math.round((frameBox.w - gapX * (cols - 1)) / cols));
      const cardH = Math.max(100000, Math.round((frameBox.h - gapY * (rows - 1)) / rows));

      return labels.map((label, idx) => {
        const r = Math.floor(idx / cols);
        const c = idx % cols;
        return {
          kind: 'shape' as const,
          box: {
            x: frameBox.x + c * (cardW + gapX),
            y: frameBox.y + r * (cardH + gapY),
            w: cardW,
            h: cardH,
            rotDeg: 0,
            flipH: false,
            flipV: false,
          },
          geom: 'roundRect',
          fill: { kind: 'solid', color: '#F2EFE9' },
          stroke: { color: '#4F81BD', widthEmu: 19050, dash: 'solid', headArrow: false, tailArrow: false },
          textBody: {
            lInsEmu: 91440,
            tInsEmu: 68580,
            rInsEmu: 91440,
            bInsEmu: 68580,
            anchor: 'ctr',
            fontScale: 1,
            spAutoFit: false,
            defTabSzEmu: 914400,
            paragraphs: [
              {
                align: 'ctr',
                level: 0,
                marLEmu: 0,
                indentEmu: 0,
                spaceBeforePt: 0,
                spaceAfterPt: 0,
                lineSpacingMult: 1.15,
                bulletChar: null,
                bulletColor: null,
                bulletAutoNum: null,
                bulletNone: true,
                runs: [
                  {
                    text: label,
                    fontSizePt: 16,
                    bold: true,
                    italic: false,
                    underline: false,
                    strike: false,
                    color: '#181715',
                    fontFamily: theme.minorFont,
                    baseline: 0,
                  },
                ],
              },
            ],
          },
          placeholderType: null,
          isSlideNumber: false,
          isConnector: false,
        };
      });
    }
  }

  return [];
}

// ---------------------------------------------------------------------------
// Shape Tree Recursive Parser
// ---------------------------------------------------------------------------

interface GroupTransform {
  mapBox: (b: PptxBox) => PptxBox;
}

const IDENTITY_TRANSFORM: GroupTransform = {
  mapBox: (b) => b,
};

function composeGroupTransform(parent: GroupTransform, grpXfrm: XmlNode | undefined): GroupTransform {
  if (!grpXfrm) return parent;
  const off = xmlChild(grpXfrm, 'off');
  const ext = xmlChild(grpXfrm, 'ext');
  const chOff = xmlChild(grpXfrm, 'chOff');
  const chExt = xmlChild(grpXfrm, 'chExt');
  if (!off || !ext || !chOff || !chExt) return parent;

  const gx = Number(off.attrs.x ?? '0');
  const gy = Number(off.attrs.y ?? '0');
  const gw = Number(ext.attrs.cx ?? '0');
  const gh = Number(ext.attrs.cy ?? '0');
  const cx = Number(chOff.attrs.x ?? '0');
  const cy = Number(chOff.attrs.y ?? '0');
  const cw = Number(chExt.attrs.cx ?? '0') || gw || 1;
  const ch = Number(chExt.attrs.cy ?? '0') || gh || 1;

  if (gw <= 0 || gh <= 0) return parent;

  const scaleX = gw / cw;
  const scaleY = gh / ch;

  return {
    mapBox: (b) =>
      parent.mapBox({
        ...b,
        x: gx + (b.x - cx) * scaleX,
        y: gy + (b.y - cy) * scaleY,
        w: b.w * scaleX,
        h: b.h * scaleY,
      }),
  };
}

function collectPlaceholders(
  doc: XmlNode | undefined,
  theme: ThemeContext,
  rels: Map<string, RelEntry>,
  files: Record<string, Uint8Array>,
): { byIdx: Map<string, PlaceholderTemplate>; byType: Map<string, PlaceholderTemplate> } {
  const byIdx = new Map<string, PlaceholderTemplate>();
  const byType = new Map<string, PlaceholderTemplate>();
  if (!doc) return { byIdx, byType };

  const spTree = xmlDescendant(doc, 'spTree');
  if (!spTree) return { byIdx, byType };

  for (const sp of xmlChildren(spTree, 'sp')) {
    const ph = xmlDescendant(xmlChild(sp, 'nvSpPr'), 'ph');
    if (!ph) continue;
    const type = (ph.attrs.type ?? '').toLowerCase();
    const idx = ph.attrs.idx ?? '';
    const spPr = xmlChild(sp, 'spPr');
    const box = parseXfrm(xmlChild(spPr, 'xfrm'));
    const txBody = xmlChild(sp, 'txBody');
    const lstStyles = parseListStyles(xmlChild(txBody, 'lstStyle'), theme);
    const anchorAttr = xmlChild(txBody, 'bodyPr')?.attrs.anchor;
    const anchor: 't' | 'ctr' | 'b' =
      anchorAttr === 'ctr' || anchorAttr === 'b' || anchorAttr === 't' ? anchorAttr : 't';
    const fill = resolveFillNode(spPr, theme, rels, files);

    const tpl: PlaceholderTemplate = { type, idx, box, lstStyles, anchor, fill };
    if (idx) byIdx.set(idx, tpl);
    if (type) byType.set(type, tpl);
  }
  return { byIdx, byType };
}

function parseSpTreeElements(
  spTree: XmlNode | undefined,
  ctx: {
    files: Record<string, Uint8Array>;
    strFromU8: (u: Uint8Array) => string;
    rels: Map<string, RelEntry>;
    theme: ThemeContext;
    presDefaultStyles: Record<number, LevelStyleDefaults>;
    masterBundle: MasterStyleBundle;
    layoutPhs: { byIdx: Map<string, PlaceholderTemplate>; byType: Map<string, PlaceholderTemplate> };
    skipPlaceholders: boolean;
    slideWidthEmu: number;
    slideHeightEmu: number;
  },
  transform: GroupTransform = IDENTITY_TRANSFORM,
): PptxVisualElement[] {
  if (!spTree) return [];
  const elements: PptxVisualElement[] = [];

  const handleNode = (node: XmlNode) => {
    const ln = node.localName;

    if (ln === 'AlternateContent') {
      const fallback = xmlChild(node, 'Fallback');
      const choice = xmlChild(node, 'Choice');
      const chosen = fallback ?? choice;
      if (chosen) {
        for (const c of chosen.children) handleNode(c);
      }
      return;
    }

    if (ln === 'grpSp') {
      const grpXfrm = xmlChild(xmlChild(node, 'grpSpPr'), 'xfrm');
      const nextTransform = composeGroupTransform(transform, grpXfrm);
      for (const c of node.children) {
        if (c.localName !== 'nvGrpSpPr' && c.localName !== 'grpSpPr') {
          const sub = parseSpTreeElements(
            { ...node, children: [c] },
            ctx,
            nextTransform,
          );
          elements.push(...sub);
        }
      }
      return;
    }

    if (ln === 'sp' || ln === 'cxnSp') {
      const isConnector = ln === 'cxnSp';
      const nvPr = xmlChild(xmlChild(node, isConnector ? 'nvCxnSpPr' : 'nvSpPr'), 'nvPr');
      const ph = xmlChild(nvPr, 'ph');
      if (ctx.skipPlaceholders && ph) return;

      const phType = ph ? (ph.attrs.type ?? (ph.attrs.idx ? 'body' : '')).toLowerCase() : null;
      const phIdx = ph?.attrs.idx ?? '';

      const layoutTpl =
        (phIdx ? ctx.layoutPhs.byIdx.get(phIdx) : undefined) ??
        (phType ? ctx.layoutPhs.byType.get(phType) : undefined);
      const masterTpl =
        (phIdx ? ctx.masterBundle.placeholdersByIdx.get(phIdx) : undefined) ??
        (phType ? ctx.masterBundle.placeholdersByType.get(phType) : undefined) ??
        (phType === 'ctrtitle' ? ctx.masterBundle.placeholdersByType.get('title') : undefined);

      const spPr = xmlChild(node, 'spPr');
      let rawBox = parseXfrm(xmlChild(spPr, 'xfrm')) ?? layoutTpl?.box ?? masterTpl?.box;
      if (!rawBox) {
        // Sensible placeholder fallback when omitted completely
        if (phType === 'title' || phType === 'ctrtitle') {
          rawBox = {
            x: Math.round(ctx.slideWidthEmu * 0.06),
            y: Math.round(ctx.slideHeightEmu * 0.06),
            w: Math.round(ctx.slideWidthEmu * 0.88),
            h: Math.round(ctx.slideHeightEmu * 0.16),
            rotDeg: 0,
            flipH: false,
            flipV: false,
          };
        } else if (phType === 'sldnum') {
          rawBox = {
            x: Math.round(ctx.slideWidthEmu * 0.84),
            y: Math.round(ctx.slideHeightEmu * 0.91),
            w: Math.round(ctx.slideWidthEmu * 0.12),
            h: Math.round(ctx.slideHeightEmu * 0.06),
            rotDeg: 0,
            flipH: false,
            flipV: false,
          };
        } else if (phType === 'body' || phType === 'obj' || phType === 'subtitle') {
          rawBox = {
            x: Math.round(ctx.slideWidthEmu * 0.06),
            y: Math.round(ctx.slideHeightEmu * 0.24),
            w: Math.round(ctx.slideWidthEmu * 0.88),
            h: Math.round(ctx.slideHeightEmu * 0.66),
            rotDeg: 0,
            flipH: false,
            flipV: false,
          };
        } else {
          return;
        }
      }

      const box = transform.mapBox(rawBox);
      const geom = xmlChild(spPr, 'prstGeom')?.attrs.prst ?? (isConnector ? 'line' : 'rect');

      // Check shape style (<p:style>) fallback fill/line/fontRef
      const pStyle = xmlChild(node, 'style');
      let fill = resolveFillNode(spPr, ctx.theme, ctx.rels, ctx.files);
      if (!fill && pStyle) {
        const fillRef = xmlChild(pStyle, 'fillRef');
        if (fillRef && fillRef.attrs.idx !== '0') {
          const refCol = resolveColorNode(fillRef, ctx.theme);
          if (refCol) fill = { kind: 'solid', color: refCol };
        }
      }
      if (!fill) fill = layoutTpl?.fill ?? masterTpl?.fill ?? { kind: 'none' };

      let stroke = resolveStrokeNode(spPr, ctx.theme);
      if (!stroke && !xmlChild(xmlChild(spPr, 'ln'), 'noFill') && pStyle) {
        const lnRef = xmlChild(pStyle, 'lnRef');
        if (lnRef && lnRef.attrs.idx !== '0') {
          const refCol = resolveColorNode(lnRef, ctx.theme);
          if (refCol) {
            stroke = {
              color: refCol,
              widthEmu: 12700,
              dash: 'solid',
              headArrow: false,
              tailArrow: false,
            };
          }
        }
      }

      const fontRefColor = pStyle ? resolveColorNode(xmlChild(pStyle, 'fontRef'), ctx.theme) ?? undefined : undefined;

      const masterTextLayer =
        phType === 'title' || phType === 'ctrtitle'
          ? ctx.masterBundle.titleStyles
          : phType === 'body' || phType === 'obj' || phType === 'subtitle'
            ? ctx.masterBundle.bodyStyles
            : ctx.masterBundle.otherStyles;

      const txBody = parseTextBody(
        xmlChild(node, 'txBody'),
        ctx.theme,
        phType,
        [
          ctx.presDefaultStyles,
          masterTextLayer,
          masterTpl?.lstStyles,
          layoutTpl?.lstStyles,
        ],
        layoutTpl?.anchor ?? masterTpl?.anchor ?? (phType === 'ctrtitle' ? 't' : 't'),
        fontRefColor,
      );

      // Skip totally invisible empty shapes
      if (fill.kind === 'none' && !stroke && !txBody) return;

      elements.push({
        kind: 'shape',
        box,
        geom,
        fill,
        stroke,
        textBody: txBody,
        placeholderType: phType,
        isSlideNumber: phType === 'sldnum',
        isConnector,
      });
      return;
    }

    if (ln === 'pic') {
      const spPr = xmlChild(node, 'spPr');
      const rawBox = parseXfrm(xmlChild(spPr, 'xfrm')) ?? {
        x: Math.round(ctx.slideWidthEmu * 0.52),
        y: Math.round(ctx.slideHeightEmu * 0.22),
        w: Math.round(ctx.slideWidthEmu * 0.42),
        h: Math.round(ctx.slideHeightEmu * 0.62),
        rotDeg: 0,
        flipH: false,
        flipV: false,
      };
      if (rawBox.w <= 0 || rawBox.h <= 0) return;

      const blipFill = xmlChild(node, 'blipFill');
      const blip = xmlChild(blipFill, 'blip');
      const rId = blip?.attrs['r:embed'] ?? blip?.attrs.embed;
      if (!rId) return;
      const rel = ctx.rels.get(rId);
      if (!rel || !ctx.files[rel.target]) return;

      const srcRectNode = xmlChild(blipFill, 'srcRect');
      const clampFrac = (v: string | undefined) => {
        if (!v) return 0;
        const n = Number(v) / 100000;
        return Number.isFinite(n) ? Math.max(0, Math.min(0.49, n)) : 0;
      };

      elements.push({
        kind: 'picture',
        box: transform.mapBox(rawBox),
        bytes: ctx.files[rel.target]!,
        mimeType: guessMime(rel.target),
        ext: getExt(rel.target),
        srcRect: {
          l: clampFrac(srcRectNode?.attrs.l),
          t: clampFrac(srcRectNode?.attrs.t),
          r: clampFrac(srcRectNode?.attrs.r),
          b: clampFrac(srcRectNode?.attrs.b),
        },
      });
      return;
    }

    if (ln === 'graphicFrame' || ln === 'tbl') {
      const rawBox = parseXfrm(xmlChild(node, 'xfrm')) ?? {
        x: Math.round(ctx.slideWidthEmu * 0.06),
        y: Math.round(ctx.slideHeightEmu * 0.46),
        w: Math.round(ctx.slideWidthEmu * 0.88),
        h: Math.round(ctx.slideHeightEmu * 0.44),
        rotDeg: 0,
        flipH: false,
        flipV: false,
      };
      if (rawBox.w <= 0 || rawBox.h <= 0) return;
      const box = transform.mapBox(rawBox);

      // 1) Table (<a:tbl>)
      const tbl = ln === 'tbl' ? node : xmlDescendant(node, 'tbl');
      if (tbl) {
        const tblGrid = xmlChild(tbl, 'tblGrid');
        const colWidthsEmu = xmlChildren(tblGrid, 'gridCol').map((gc) =>
          Math.max(100000, Number(gc.attrs.w ?? '0') || 0),
        );
        const trNodes = xmlChildren(tbl, 'tr');
        const rowHeightsEmu: number[] = [];
        const rows: PptxTableCell[][] = [];

        const tblPr = xmlChild(tbl, 'tblPr');
        const hasFirstRowHeader = tblPr?.attrs.firstRow !== '0';

        for (let rIdx = 0; rIdx < trNodes.length; rIdx++) {
          const tr = trNodes[rIdx]!;
          rowHeightsEmu.push(Math.max(180000, Number(tr.attrs.h ?? '320000') || 320000));
          const rowCells: PptxTableCell[] = [];
          for (const tc of xmlChildren(tr, 'tc')) {
            const tcPr = xmlChild(tc, 'tcPr');
            const fill =
              resolveFillNode(tcPr, ctx.theme, ctx.rels, ctx.files) ??
              (rIdx === 0 && hasFirstRowHeader
                ? { kind: 'solid', color: `#${ctx.theme.colors.accent1 ?? '1F497D'}` }
                : rIdx % 2 === 1
                  ? { kind: 'solid', color: '#F5F4F0' }
                  : { kind: 'solid', color: '#FFFFFF' });

            const isHeaderCell = rIdx === 0 && hasFirstRowHeader && !resolveFillNode(tcPr, ctx.theme, ctx.rels, ctx.files);
            const txBody = parseTextBody(
              xmlChild(tc, 'txBody'),
              ctx.theme,
              null,
              [ctx.presDefaultStyles],
              'ctr',
              isHeaderCell ? '#FFFFFF' : '#181715',
            );

            const colSpan = Math.max(1, Number(tc.attrs.gridSpan ?? '1') || 1);
            const rowSpan = Math.max(1, Number(tc.attrs.rowSpan ?? '1') || 1);
            const skip = tc.attrs.hMerge === '1' || tc.attrs.vMerge === '1';

            rowCells.push({
              textBody: txBody,
              fill,
              borderColor: 'rgba(24, 23, 21, 0.22)',
              colSpan,
              rowSpan,
              skip,
            });
          }
          rows.push(rowCells);
        }

        if (rows.length > 0) {
          elements.push({
            kind: 'table',
            box,
            colWidthsEmu:
              colWidthsEmu.length > 0
                ? colWidthsEmu
                : Array.from(
                    { length: Math.max(1, rows[0]!.length) },
                    () => Math.round(box.w / Math.max(1, rows[0]!.length)),
                  ),
            rowHeightsEmu,
            rows,
          });
        }
        return;
      }

      // 2) Chart (<c:chart r:id="..."/>)
      const chartRef = xmlDescendant(node, 'chart');
      if (chartRef) {
        const rId = chartRef.attrs['r:id'] ?? chartRef.attrs.id;
        const rel = rId ? ctx.rels.get(rId) : undefined;
        if (rel && ctx.files[rel.target]) {
          const chartEl = parseChartXml(ctx.strFromU8(ctx.files[rel.target]!), box);
          if (chartEl) elements.push(chartEl);
        }
        return;
      }

      // 3) SmartArt (<dgm:relIds .../>)
      const dgmRelIds = xmlDescendant(node, 'relIds');
      if (dgmRelIds) {
        const smartEls = parseSmartArtFallback(
          ctx.files,
          ctx.strFromU8,
          ctx.rels,
          dgmRelIds,
          box,
          ctx.theme,
        );
        elements.push(...smartEls);
      }
    }
  };

  for (const child of spTree.children) {
    handleNode(child);
  }

  return elements;
}

// ---------------------------------------------------------------------------
// Semantic Text Extraction (No Truncation, Proper Title vs Body Separation!)
// ---------------------------------------------------------------------------

function extractParagraphPlainLines(txBody: PptxTextBody): Array<{ text: string; level: number; maxFontPt: number }> {
  const out: Array<{ text: string; level: number; maxFontPt: number }> = [];
  for (const p of txBody.paragraphs) {
    let cur = '';
    let maxPt = 0;
    for (const r of p.runs) {
      if (r.isBreak) {
        const cleaned = cur.replace(/\t+/g, ' ').replace(/\s+/g, ' ').trim();
        if (cleaned) out.push({ text: cleaned, level: p.level, maxFontPt: maxPt });
        cur = '';
        maxPt = 0;
      } else {
        cur += r.text;
        if (r.fontSizePt > maxPt) maxPt = r.fontSizePt;
      }
    }
    const cleaned = cur.replace(/\t+/g, ' ').replace(/\s+/g, ' ').trim();
    if (cleaned) out.push({ text: cleaned, level: p.level, maxFontPt: maxPt });
  }
  return out;
}

function stripLeadingBullet(line: string): string {
  return line.replace(/^[•▪–\-❖➢●○■□]\s*/, '').trim();
}

function buildSemanticSlideSummary(
  visual: PptxVisualSlide,
  slideOwnElements: readonly PptxVisualElement[],
  isWidescreen: boolean,
): ParsedPresentationSlide {
  let title = '';
  let subtitle = '';
  const bullets: Array<{ text: string; level: number }> = [];
  const tables: string[][][] = [];
  const images: Array<{ bytes: Uint8Array; mimeType: string }> = [];

  // Sort slide's own shapes visually top-to-bottom, then left-to-right (ignore master header/footer boilerplate)
  const textShapes = slideOwnElements
    .filter((e): e is PptxShapeElement => e.kind === 'shape' && Boolean(e.textBody) && !e.isSlideNumber && e.placeholderType !== 'ftr' && e.placeholderType !== 'dt')
    .slice()
    .sort((a, b) => {
      if (Math.abs(a.box.y - b.box.y) > 250_000) return a.box.y - b.box.y;
      return a.box.x - b.box.x;
    });

  for (const sh of textShapes) {
    const lines = extractParagraphPlainLines(sh.textBody!);
    if (lines.length === 0) continue;

    const ph = sh.placeholderType;
    const isTitlePh = ph === 'title' || ph === 'ctrtitle';

    if (isTitlePh && !title) {
      // CRITICAL FIX: Many real slides (e.g. university decks) place BOTH the heading AND all body
      // bullets inside a single `ctrTitle` placeholder separated by `<a:br>`.
      // Only take the first short non-bullet line as the title, and preserve ALL remaining lines as bullets!
      const first = lines[0]!;
      const rest = lines.slice(1);
      const looksLikeMultiItemBody =
        rest.some((l) => /^[•▪–\-❖➢]/.test(l.text)) ||
        lines.reduce((sum, l) => sum + l.text.length, 0) > 160;

      if (looksLikeMultiItemBody) {
        title = stripLeadingBullet(first.text);
        for (const r of rest) {
          const clean = stripLeadingBullet(r.text);
          if (clean) bullets.push({ text: clean, level: r.level });
        }
      } else {
        title = lines.map((l) => stripLeadingBullet(l.text)).join(' ');
      }
    } else if (ph === 'subtitle' && !subtitle) {
      subtitle = lines.map((l) => stripLeadingBullet(l.text)).join(' ');
    } else {
      for (let idx = 0; idx < lines.length; idx++) {
        const l = lines[idx]!;
        const clean = stripLeadingBullet(l.text);
        if (!clean) continue;
        // First top-located non-bullet heading becomes the slide title if no title placeholder was filled
        if (
          !title &&
          idx === 0 &&
          sh.box.y < visual.slideHeightEmu * 0.42 &&
          !/^[•▪–-]/.test(l.text) &&
          clean.length <= 120
        ) {
          title = clean;
        } else {
          bullets.push({ text: clean, level: l.level });
        }
      }
    }
  }

  for (const el of visual.elements) {
    if (el.kind === 'table') {
      const rows = el.rows
        .map((row) =>
          row
            .filter((c) => !c.skip)
            .map((c) =>
              c.textBody
                ? extractParagraphPlainLines(c.textBody)
                    .map((l) => l.text)
                    .join(' ')
                : '',
            ),
        )
        .filter((r) => r.some((cell) => cell.length > 0));
      if (rows.length > 0) tables.push(rows);
    } else if (el.kind === 'picture') {
      images.push({ bytes: el.bytes, mimeType: el.mimeType });
    }
  }

  return {
    slideNumber: visual.slideNumber,
    title: title || `Slide ${visual.slideNumber}`,
    subtitle,
    bullets,
    tables,
    images,
    isWidescreen,
    visualSlide: visual,
  };
}

// ---------------------------------------------------------------------------
// Public PPTX Full-Fidelity Extractor
// ---------------------------------------------------------------------------

export async function parsePptxPresentation(bytes: Uint8Array): Promise<ParsedPresentationSlide[]> {
  const { unzipSync, strFromU8 } = await import('fflate');
  const files = unzipSync(bytes);

  let slideWidthEmu = 9144000; // Default 4:3 (10 in)
  let slideHeightEmu = 6858000; // Default 4:3 (7.5 in)
  let isWidescreen = false;
  let orderedSlidePaths: string[] = [];
  let presDefaultStyles: Record<number, LevelStyleDefaults> = {};

  const presBytes = files['ppt/presentation.xml'];
  if (presBytes) {
    const presDoc = parseXml(strFromU8(presBytes));
    const sldSz = xmlDescendant(presDoc, 'sldSz');
    if (sldSz?.attrs.cx && sldSz?.attrs.cy) {
      const cx = Number(sldSz.attrs.cx);
      const cy = Number(sldSz.attrs.cy);
      if (cx > 0 && cy > 0) {
        slideWidthEmu = cx;
        slideHeightEmu = cy;
        isWidescreen = cx / cy >= 1.5;
      }
    }

    const defaultTheme = parseTheme(files, strFromU8, 'ppt/theme/theme1.xml');
    presDefaultStyles = parseListStyles(xmlDescendant(presDoc, 'defaultTextStyle'), defaultTheme);

    const presRels = parseRels(files, strFromU8, 'ppt/presentation.xml');
    for (const sldId of xmlDescendants(presDoc, 'sldId')) {
      const rId = sldId.attrs['r:id'] ?? sldId.attrs.id;
      const rel = rId ? presRels.get(rId) : undefined;
      if (rel && files[rel.target]) {
        orderedSlidePaths.push(rel.target);
      }
    }
  }

  if (orderedSlidePaths.length === 0) {
    orderedSlidePaths = Object.keys(files)
      .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    isWidescreen = true;
  }

  if (orderedSlidePaths.length === 0) {
    throw new Error('File PowerPoint PPTX non valido (nessuna diapositiva trovata).');
  }

  // Caches for masters & layouts
  interface CachedMaster {
    theme: ThemeContext;
    background: PptxFill | null;
    bundle: MasterStyleBundle;
    decorElements: PptxVisualElement[];
  }
  interface CachedLayout {
    masterPath: string | null;
    theme: ThemeContext;
    background: PptxFill | null;
    showMasterSp: boolean;
    placeholders: { byIdx: Map<string, PlaceholderTemplate>; byType: Map<string, PlaceholderTemplate> };
    decorElements: PptxVisualElement[];
  }

  const masterCache = new Map<string, CachedMaster>();
  const layoutCache = new Map<string, CachedLayout>();

  const loadMaster = (masterPath: string): CachedMaster => {
    const existing = masterCache.get(masterPath);
    if (existing) return existing;

    const rels = parseRels(files, strFromU8, masterPath);
    let themePath: string | undefined;
    for (const rel of rels.values()) {
      if (rel.type.includes('/theme')) {
        themePath = rel.target;
        break;
      }
    }
    const theme = parseTheme(files, strFromU8, themePath ?? 'ppt/theme/theme1.xml');
    const doc = files[masterPath] ? parseXml(strFromU8(files[masterPath]!)) : undefined;

    // Color map from slideMaster
    const clrMapNode = xmlChild(doc, 'clrMap');
    if (clrMapNode) {
      for (const [k, v] of Object.entries(clrMapNode.attrs)) {
        theme.clrMap[k] = v;
      }
    }

    const cSld = xmlChild(doc, 'cSld');
    const bgPr = xmlChild(xmlChild(cSld, 'bg'), 'bgPr');
    const background = resolveFillNode(bgPr, theme, rels, files);

    const txStyles = xmlChild(doc, 'txStyles');
    const phs = collectPlaceholders(doc, theme, rels, files);
    const bundle: MasterStyleBundle = {
      titleStyles: parseListStyles(xmlChild(txStyles, 'titleStyle'), theme),
      bodyStyles: parseListStyles(xmlChild(txStyles, 'bodyStyle'), theme),
      otherStyles: parseListStyles(xmlChild(txStyles, 'otherStyle'), theme),
      placeholdersByIdx: phs.byIdx,
      placeholdersByType: phs.byType,
    };

    const decorElements = parseSpTreeElements(xmlChild(cSld, 'spTree'), {
      files,
      strFromU8,
      rels,
      theme,
      presDefaultStyles,
      masterBundle: bundle,
      layoutPhs: { byIdx: new Map(), byType: new Map() },
      skipPlaceholders: true,
      slideWidthEmu,
      slideHeightEmu,
    });

    const cached: CachedMaster = { theme, background, bundle, decorElements };
    masterCache.set(masterPath, cached);
    return cached;
  };

  const loadLayout = (layoutPath: string): CachedLayout => {
    const existing = layoutCache.get(layoutPath);
    if (existing) return existing;

    const rels = parseRels(files, strFromU8, layoutPath);
    let masterPath: string | null = null;
    for (const rel of rels.values()) {
      if (rel.type.includes('slideMaster') && files[rel.target]) {
        masterPath = rel.target;
        break;
      }
    }

    const master = masterPath ? loadMaster(masterPath) : null;
    const theme: ThemeContext = master
      ? {
          colors: { ...master.theme.colors },
          clrMap: { ...master.theme.clrMap },
          majorFont: master.theme.majorFont,
          minorFont: master.theme.minorFont,
        }
      : parseTheme(files, strFromU8, 'ppt/theme/theme1.xml');

    const doc = files[layoutPath] ? parseXml(strFromU8(files[layoutPath]!)) : undefined;
    const showMasterSp = doc?.attrs.showMasterSp !== '0';

    const overrideMap = xmlDescendant(xmlChild(doc, 'clrMapOvr'), 'overrideClrMapping');
    if (overrideMap) {
      for (const [k, v] of Object.entries(overrideMap.attrs)) {
        theme.clrMap[k] = v;
      }
    }

    const cSld = xmlChild(doc, 'cSld');
    const bgPr = xmlChild(xmlChild(cSld, 'bg'), 'bgPr');
    const background = resolveFillNode(bgPr, theme, rels, files);
    const placeholders = collectPlaceholders(doc, theme, rels, files);

    const emptyBundle: MasterStyleBundle = master?.bundle ?? {
      titleStyles: {},
      bodyStyles: {},
      otherStyles: {},
      placeholdersByIdx: new Map(),
      placeholdersByType: new Map(),
    };

    const decorElements = parseSpTreeElements(xmlChild(cSld, 'spTree'), {
      files,
      strFromU8,
      rels,
      theme,
      presDefaultStyles,
      masterBundle: emptyBundle,
      layoutPhs: placeholders,
      skipPlaceholders: true,
      slideWidthEmu,
      slideHeightEmu,
    });

    const cached: CachedLayout = {
      masterPath,
      theme,
      background,
      showMasterSp,
      placeholders,
      decorElements,
    };
    layoutCache.set(layoutPath, cached);
    return cached;
  };

  const results: ParsedPresentationSlide[] = [];

  for (let i = 0; i < orderedSlidePaths.length; i++) {
    const slidePath = orderedSlidePaths[i]!;
    const slideDoc = parseXml(strFromU8(files[slidePath]!));
    const slideRels = parseRels(files, strFromU8, slidePath);

    let layoutPath: string | null = null;
    for (const rel of slideRels.values()) {
      if (rel.type.includes('slideLayout') && files[rel.target]) {
        layoutPath = rel.target;
        break;
      }
    }

    const layout = layoutPath ? loadLayout(layoutPath) : null;
    const master = layout?.masterPath ? loadMaster(layout.masterPath) : null;

    const theme: ThemeContext = layout
      ? {
          colors: { ...layout.theme.colors },
          clrMap: { ...layout.theme.clrMap },
          majorFont: layout.theme.majorFont,
          minorFont: layout.theme.minorFont,
        }
      : parseTheme(files, strFromU8, 'ppt/theme/theme1.xml');

    const overrideMap = xmlDescendant(xmlChild(slideDoc, 'clrMapOvr'), 'overrideClrMapping');
    if (overrideMap) {
      for (const [k, v] of Object.entries(overrideMap.attrs)) {
        theme.clrMap[k] = v;
      }
    }

    const showMasterSp = slideDoc.attrs.showMasterSp !== '0';
    const cSld = xmlChild(slideDoc, 'cSld');
    const slideBgNode = xmlChild(cSld, 'bg');
    let slideBg = resolveFillNode(xmlChild(slideBgNode, 'bgPr'), theme, slideRels, files);
    if (!slideBg) {
      const bgRef = xmlChild(slideBgNode, 'bgRef');
      const refCol = resolveColorNode(bgRef, theme);
      if (refCol) slideBg = { kind: 'solid', color: refCol };
    }

    const background: PptxFill =
      slideBg ??
      layout?.background ??
      master?.background ?? { kind: 'solid', color: '#FFFFFF' };

    const emptyBundle: MasterStyleBundle = master?.bundle ?? {
      titleStyles: {},
      bodyStyles: {},
      otherStyles: {},
      placeholdersByIdx: new Map(),
      placeholdersByType: new Map(),
    };

    const slideElements = parseSpTreeElements(xmlChild(cSld, 'spTree'), {
      files,
      strFromU8,
      rels: slideRels,
      theme,
      presDefaultStyles,
      masterBundle: emptyBundle,
      layoutPhs: layout?.placeholders ?? { byIdx: new Map(), byType: new Map() },
      skipPlaceholders: false,
      slideWidthEmu,
      slideHeightEmu,
    });

    const elements: PptxVisualElement[] = [];
    if (showMasterSp && layout?.showMasterSp !== false && master) {
      elements.push(...master.decorElements);
    }
    if (showMasterSp && layout) {
      elements.push(...layout.decorElements);
    }
    elements.push(...slideElements);

    const visualSlide: PptxVisualSlide = {
      slideNumber: i + 1,
      slideWidthEmu,
      slideHeightEmu,
      background,
      elements,
    };

    results.push(buildSemanticSlideSummary(visualSlide, slideElements, isWidescreen));
  }

  return results;
}

// ---------------------------------------------------------------------------
// Full-Fidelity HTML5 Canvas Visual Slide Renderer
// ---------------------------------------------------------------------------

interface DecodedRaster {
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}

async function decodeSlideImage(
  bytes: Uint8Array,
  mimeType: string,
  ext: string,
): Promise<DecodedRaster | null> {
  if (ext === 'emf' || mimeType === 'image/x-emf') {
    const c = renderEmfToCanvas(bytes, 1600);
    if (!c) return null;
    return {
      source: c,
      width: c.width,
      height: c.height,
      cleanup: () => releaseCanvas(c),
    };
  }

  if (ext === 'wmf' || mimeType === 'image/x-wmf') {
    const c = renderWmfToCanvas(bytes, 1400);
    if (!c) return null;
    return {
      source: c,
      width: c.width,
      height: c.height,
      cleanup: () => releaseCanvas(c),
    };
  }

  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mimeType });

  if (ext !== 'svg' && mimeType !== 'image/svg+xml' && typeof createImageBitmap !== 'undefined') {
    try {
      const bm = await createImageBitmap(blob);
      return {
        source: bm,
        width: bm.width,
        height: bm.height,
        cleanup: () => releaseImageBitmap(bm),
      };
    } catch {
      // Fallback to HTMLImageElement below
    }
  }

  if (typeof Image !== 'undefined' && typeof URL !== 'undefined') {
    const url = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image decode failed'));
        el.src = url;
      });
      return {
        source: img,
        width: Math.max(1, img.naturalWidth || 800),
        height: Math.max(1, img.naturalHeight || 600),
        cleanup: () => URL.revokeObjectURL(url),
      };
    } catch {
      URL.revokeObjectURL(url);
      return null;
    }
  }

  return null;
}

function buildCanvasFont(run: PptxTextRun, pxPerPt: number, scale: number): string {
  const sizeMult = run.baseline !== 0 ? 0.68 : 1;
  const fam = run.fontFamily || 'Calibri';
  const lower = fam.toLowerCase();
  // Windows Calibri / Arial Narrow are ~6% narrower than system Helvetica/Arial/DejaVu fallbacks
  const metricCal =
    lower.includes('calibri') || lower.includes('narrow') || lower.includes('candara') ? 0.94 : 1;
  const px = Math.max(8, run.fontSizePt * pxPerPt * scale * sizeMult * metricCal);
  const weight = run.bold ? '700' : '400';
  const italic = run.italic ? 'italic ' : '';
  let stack = `"${fam}", -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, Helvetica, sans-serif`;
  if (lower.includes('times') || lower.includes('georgia') || lower.includes('cambria') || lower.includes('garamond')) {
    stack = `"${fam}", Georgia, "Times New Roman", serif`;
  } else if (lower.includes('courier') || lower.includes('consolas') || lower.includes('mono')) {
    stack = `"${fam}", ui-monospace, SFMono-Regular, Menlo, monospace`;
  }
  return `${italic}${weight} ${px.toFixed(2)}px ${stack}`;
}

interface LaidOutSegment {
  text: string;
  run: PptxTextRun;
  xOffset: number;
  width: number;
  fontStr: string;
  fontPx: number;
}

interface LaidOutLine {
  segments: LaidOutSegment[];
  align: 'l' | 'ctr' | 'r' | 'just';
  lineStartX: number;
  lineWidth: number;
  maxFontPx: number;
  lineHeightPx: number;
  spaceBeforePx: number;
  bulletText: string | null;
  bulletX: number;
  bulletColor: string;
  bulletFontStr: string;
}

function formatAutoNum(type: string, index1: number): string {
  if (type.startsWith('alphaLc')) {
    return `${String.fromCharCode(96 + ((index1 - 1) % 26) + 1)}.`;
  }
  if (type.startsWith('alphaUc')) {
    return `${String.fromCharCode(64 + ((index1 - 1) % 26) + 1)}.`;
  }
  if (type.startsWith('romanUc')) {
    const romans = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
    return `${romans[index1 - 1] ?? index1}.`;
  }
  return `${index1}.`;
}

function layoutTextBody(
  ctx: CanvasRenderingContext2D,
  tb: PptxTextBody,
  innerW: number,
  pxPerEmu: number,
  pxPerPt: number,
  scale: number,
): { lines: LaidOutLine[]; totalHeight: number } {
  const lines: LaidOutLine[] = [];
  const tabPx = Math.max(24, tb.defTabSzEmu * pxPerEmu);
  const autoNumCounters = new Map<number, number>();

  for (let pIdx = 0; pIdx < tb.paragraphs.length; pIdx++) {
    const para = tb.paragraphs[pIdx]!;

    // Split paragraph runs into explicit break-separated logical lines
    const logicalGroups: PptxTextRun[][] = [[]];
    for (const r of para.runs) {
      if (r.isBreak) {
        logicalGroups.push([]);
      } else {
        logicalGroups[logicalGroups.length - 1]!.push(r);
      }
    }

    const baseMarLPx = Math.min(innerW * 0.35, Math.max(0, para.marLEmu * pxPerEmu));
    const indentPx = para.indentEmu * pxPerEmu;
    const firstLineStartX = Math.max(0, Math.min(innerW * 0.4, baseMarLPx + indentPx));
    const wrapLineStartX = Math.max(0, Math.min(innerW * 0.4, baseMarLPx));

    // Compute optional bullet marker for the first logical line of this paragraph
    let paraBullet: string | null = null;
    if (!para.bulletNone && para.runs.some((r) => !r.isBreak && r.text.trim().length > 0)) {
      if (para.bulletAutoNum) {
        const next = (autoNumCounters.get(para.level) ?? 0) + 1;
        autoNumCounters.set(para.level, next);
        paraBullet = formatAutoNum(para.bulletAutoNum, next);
      } else if (para.bulletChar) {
        paraBullet = para.bulletChar;
      }
    }

    const paraSpaceBeforePx = pIdx === 0 ? 0 : para.spaceBeforePt * pxPerPt * scale;
    const paraSpaceAfterPx = para.spaceAfterPt * pxPerPt * scale;

    for (let gIdx = 0; gIdx < logicalGroups.length; gIdx++) {
      const groupRuns = logicalGroups[gIdx]!;
      const isFirstLogical = gIdx === 0;
      const startX = isFirstLogical ? firstLineStartX : wrapLineStartX;

      // Blank line from consecutive <a:br><a:br>
      if (groupRuns.length === 0) {
        const refPt = para.runs[0]?.fontSizePt ?? 16;
        const blankPx = Math.max(8, refPt * pxPerPt * scale * 0.65);
        lines.push({
          segments: [],
          align: para.align,
          lineStartX: startX,
          lineWidth: 0,
          maxFontPx: blankPx,
          lineHeightPx: blankPx,
          spaceBeforePx: isFirstLogical ? paraSpaceBeforePx : 0,
          bulletText: null,
          bulletX: 0,
          bulletColor: '#181715',
          bulletFontStr: '',
        });
        continue;
      }

      // Tokenize styled runs into tabs, words, and spaces
      interface StyledToken {
        kind: 'tab' | 'text';
        text: string;
        run: PptxTextRun;
        fontStr: string;
        fontPx: number;
      }
      const tokens: StyledToken[] = [];
      for (const r of groupRuns) {
        const fontStr = buildCanvasFont(r, pxPerPt, scale);
        const fontPx = Math.max(8, r.fontSizePt * pxPerPt * scale);
        // Split keeping tabs and word/space boundaries
        const parts = r.text.split(/(\t|\s+)/);
        for (const part of parts) {
          if (!part) continue;
          if (part === '\t') {
            tokens.push({ kind: 'tab', text: '\t', run: r, fontStr, fontPx });
          } else {
            tokens.push({ kind: 'text', text: part, run: r, fontStr, fontPx });
          }
        }
      }

      let curLineX = startX;
      let cursorX = curLineX;
      let curSegs: LaidOutSegment[] = [];
      let curMaxPx = 0;
      let isVeryFirstVisualLine = isFirstLogical;

      const flushVisualLine = () => {
        // Trim trailing whitespace segment width for clean centering/right alignment
        while (curSegs.length > 0 && /^\s+$/.test(curSegs[curSegs.length - 1]!.text)) {
          curSegs.pop();
        }
        const firstSeg = curSegs[0];
        const lastSeg = curSegs[curSegs.length - 1];
        const usedWidth =
          firstSeg && lastSeg ? lastSeg.xOffset + lastSeg.width - curLineX : 0;
        const maxFontPx = curMaxPx || (groupRuns[0]?.fontSizePt ?? 16) * pxPerPt * scale;
        const lineHeightPx = maxFontPx * para.lineSpacingMult;

        const bText = isVeryFirstVisualLine ? paraBullet : null;
        const bRun = groupRuns[0]!;
        const bFontStr = buildCanvasFont({ ...bRun, bold: false, italic: false }, pxPerPt, scale);
        const bColor = para.bulletColor ?? bRun.color;

        // If bullet exists and startX has no hanging room, shift segments slightly right
        let bulletX = Math.max(0, curLineX - maxFontPx * 0.85);
        if (bText && curLineX < maxFontPx * 0.75) {
          const shift = maxFontPx * 0.85;
          bulletX = curLineX;
          for (const seg of curSegs) seg.xOffset += shift;
        }

        lines.push({
          segments: curSegs,
          align: para.align,
          lineStartX: curLineX,
          lineWidth: Math.max(0, usedWidth),
          maxFontPx,
          lineHeightPx,
          spaceBeforePx: isVeryFirstVisualLine ? paraSpaceBeforePx : 0,
          bulletText: bText,
          bulletX,
          bulletColor: bColor,
          bulletFontStr: bFontStr,
        });

        isVeryFirstVisualLine = false;
        curLineX = wrapLineStartX;
        cursorX = curLineX;
        curSegs = [];
        curMaxPx = 0;
      };

      for (const tok of tokens) {
        if (tok.kind === 'tab') {
          // Only honor tabs if text follows on the same line (ignore trailing tabs!)
          const nextTabX = (Math.floor(cursorX / tabPx) + 1) * tabPx;
          // Cap tab jump so tabs never push a title past 75% of the box width
          if (nextTabX < innerW * 0.78) {
            cursorX = nextTabX;
          } else {
            cursorX = Math.min(innerW * 0.78, cursorX + tok.fontPx * 0.5);
          }
          continue;
        }

        ctx.font = tok.fontStr;
        const w = ctx.measureText(tok.text).width;

        // Skip leading spaces on wrapped continuation lines
        if (curSegs.length === 0 && !isVeryFirstVisualLine && /^\s+$/.test(tok.text)) {
          continue;
        }

        if (curSegs.length > 0 && cursorX + w > innerW + 2 && !/^\s+$/.test(tok.text)) {
          flushVisualLine();
          if (/^\s+$/.test(tok.text)) continue;
        }

        // Handle ultra-long unbreakable words (e.g. URLs) gracefully by character split
        if (curSegs.length === 0 && cursorX + w > innerW + 2 && tok.text.length > 6) {
          let chunk = '';
          for (let ci = 0; ci < tok.text.length; ci++) {
            const test = chunk + tok.text[ci]!;
            if (cursorX + ctx.measureText(test).width > innerW && chunk.length > 0) {
              const cw = ctx.measureText(chunk).width;
              curSegs.push({
                text: chunk,
                run: tok.run,
                xOffset: cursorX,
                width: cw,
                fontStr: tok.fontStr,
                fontPx: tok.fontPx,
              });
              curMaxPx = Math.max(curMaxPx, tok.fontPx);
              flushVisualLine();
              chunk = tok.text[ci]!;
            } else {
              chunk = test;
            }
          }
          if (chunk) {
            const cw = ctx.measureText(chunk).width;
            curSegs.push({
              text: chunk,
              run: tok.run,
              xOffset: cursorX,
              width: cw,
              fontStr: tok.fontStr,
              fontPx: tok.fontPx,
            });
            cursorX += cw;
            curMaxPx = Math.max(curMaxPx, tok.fontPx);
          }
          continue;
        }

        curSegs.push({
          text: tok.text,
          run: tok.run,
          xOffset: cursorX,
          width: w,
          fontStr: tok.fontStr,
          fontPx: tok.fontPx,
        });
        cursorX += w;
        curMaxPx = Math.max(curMaxPx, tok.fontPx);
      }

      if (curSegs.length > 0) {
        flushVisualLine();
      }
    }

    if (paraSpaceAfterPx > 0 && lines.length > 0) {
      lines[lines.length - 1]!.lineHeightPx += paraSpaceAfterPx;
    }
  }

  let totalHeight = 0;
  for (const ln of lines) {
    totalHeight += ln.spaceBeforePx + ln.lineHeightPx;
  }

  return { lines, totalHeight };
}

function drawFillOnPath(
  ctx: CanvasRenderingContext2D,
  fill: PptxFill,
  x: number,
  y: number,
  w: number,
  h: number,
  imageCache: Map<Uint8Array, DecodedRaster>,
) {
  if (fill.kind === 'none') return;
  if (fill.kind === 'solid') {
    ctx.fillStyle = fill.color;
    ctx.fill();
  } else if (fill.kind === 'gradient' && fill.stops.length > 0) {
    const rad = ((fill.angleDeg - 90) * Math.PI) / 180;
    const cx = x + w / 2;
    const cy = y + h / 2;
    const half = Math.hypot(w, h) / 2;
    const grad = ctx.createLinearGradient(
      cx - Math.cos(rad) * half,
      cy - Math.sin(rad) * half,
      cx + Math.cos(rad) * half,
      cy + Math.sin(rad) * half,
    );
    for (const s of fill.stops) grad.addColorStop(s.pos, s.color);
    ctx.fillStyle = grad;
    ctx.fill();
  } else if (fill.kind === 'image') {
    const dec = imageCache.get(fill.bytes);
    if (dec) {
      ctx.save();
      ctx.clip();
      ctx.drawImage(dec.source, x, y, w, h);
      ctx.restore();
    }
  }
}

function traceShapeGeometry(
  ctx: CanvasRenderingContext2D,
  geom: string,
  x: number,
  y: number,
  w: number,
  h: number,
) {
  ctx.beginPath();
  if (geom === 'ellipse' || geom === 'oval') {
    ctx.ellipse(x + w / 2, y + h / 2, Math.max(1, w / 2), Math.max(1, h / 2), 0, 0, Math.PI * 2);
  } else if (geom === 'roundRect' || geom === 'snipRoundRect') {
    const r = Math.min(w, h) * 0.14;
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  } else if (geom === 'triangle' || geom === 'isoscelesTriangle') {
    ctx.moveTo(x + w / 2, y);
    ctx.lineTo(x + w, y + h);
    ctx.lineTo(x, y + h);
    ctx.closePath();
  } else if (geom === 'diamond' || geom === 'flowChartDecision') {
    ctx.moveTo(x + w / 2, y);
    ctx.lineTo(x + w, y + h / 2);
    ctx.lineTo(x + w / 2, y + h);
    ctx.lineTo(x, y + h / 2);
    ctx.closePath();
  } else if (geom === 'rightArrow') {
    const headW = Math.min(w * 0.4, h * 0.6);
    const barT = y + h * 0.25;
    const barB = y + h * 0.75;
    ctx.moveTo(x, barT);
    ctx.lineTo(x + w - headW, barT);
    ctx.lineTo(x + w - headW, y);
    ctx.lineTo(x + w, y + h / 2);
    ctx.lineTo(x + w - headW, y + h);
    ctx.lineTo(x + w - headW, barB);
    ctx.lineTo(x, barB);
    ctx.closePath();
  } else if (geom === 'leftArrow') {
    const headW = Math.min(w * 0.4, h * 0.6);
    const barT = y + h * 0.25;
    const barB = y + h * 0.75;
    ctx.moveTo(x + w, barT);
    ctx.lineTo(x + headW, barT);
    ctx.lineTo(x + headW, y);
    ctx.lineTo(x, y + h / 2);
    ctx.lineTo(x + headW, y + h);
    ctx.lineTo(x + headW, barB);
    ctx.lineTo(x + w, barB);
    ctx.closePath();
  } else if (geom === 'downArrow') {
    const headH = Math.min(h * 0.4, w * 0.6);
    const barL = x + w * 0.25;
    const barR = x + w * 0.75;
    ctx.moveTo(barL, y);
    ctx.lineTo(barR, y);
    ctx.lineTo(barR, y + h - headH);
    ctx.lineTo(x + w, y + h - headH);
    ctx.lineTo(x + w / 2, y + h);
    ctx.lineTo(x, y + h - headH);
    ctx.lineTo(barL, y + h - headH);
    ctx.closePath();
  } else if (geom === 'upArrow') {
    const headH = Math.min(h * 0.4, w * 0.6);
    const barL = x + w * 0.25;
    const barR = x + w * 0.75;
    ctx.moveTo(barL, y + h);
    ctx.lineTo(barR, y + h);
    ctx.lineTo(barR, y + headH);
    ctx.lineTo(x + w, y + headH);
    ctx.lineTo(x + w / 2, y);
    ctx.lineTo(x, y + headH);
    ctx.lineTo(barL, y + headH);
    ctx.closePath();
  } else {
    ctx.rect(x, y, w, h);
  }
}

function drawArrowHead(
  ctx: CanvasRenderingContext2D,
  tipX: number,
  tipY: number,
  angle: number,
  size: number,
  color: string,
) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(tipX, tipY);
  ctx.lineTo(tipX - size * Math.cos(angle - 0.42), tipY - size * Math.sin(angle - 0.42));
  ctx.lineTo(tipX - size * Math.cos(angle + 0.42), tipY - size * Math.sin(angle + 0.42));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawTextBodyInBox(
  ctx: CanvasRenderingContext2D,
  tb: PptxTextBody,
  x: number,
  y: number,
  w: number,
  h: number,
  canvasH: number,
  pxPerEmu: number,
  pxPerPt: number,
) {
  const padL = Math.max(4, tb.lInsEmu * pxPerEmu);
  const padR = Math.max(4, tb.rInsEmu * pxPerEmu);
  const padT = Math.max(2, tb.tInsEmu * pxPerEmu);
  const padB = Math.max(2, tb.bInsEmu * pxPerEmu);

  const innerW = Math.max(24, w - padL - padR);
  // Allow modest downward breathing room when spAutoFit is set, always staying safely inside slide bottom
  const slideBottomAvail = Math.max(h, canvasH - y - 16);
  const targetH = tb.spAutoFit ? slideBottomAvail - padT - padB : Math.max(20, h - padT - padB);

  // Auto-fit safety loop: shrink font smoothly ONLY if text would overflow its declared box
  let scale = tb.fontScale;
  let layout = layoutTextBody(ctx, tb, innerW, pxPerEmu, pxPerPt, scale);

  const maxAllowedH = Math.max(targetH, slideBottomAvail - padT - padB);
  while (layout.totalHeight > targetH * 1.01 && scale > 0.44) {
    scale = Math.max(0.44, scale * 0.94);
    layout = layoutTextBody(ctx, tb, innerW, pxPerEmu, pxPerPt, scale);
  }
  // Second hard guarantee: NEVER overflow past the bottom edge of the slide!
  while (layout.totalHeight > maxAllowedH && scale > 0.36) {
    scale = Math.max(0.36, scale * 0.9);
    layout = layoutTextBody(ctx, tb, innerW, pxPerEmu, pxPerPt, scale);
  }

  let curY = y + padT;
  const effectiveBoxH = Math.max(targetH, layout.totalHeight);
  if (tb.anchor === 'ctr' && layout.totalHeight < effectiveBoxH) {
    curY = y + padT + (effectiveBoxH - layout.totalHeight) / 2;
  } else if (tb.anchor === 'b' && layout.totalHeight < effectiveBoxH) {
    curY = y + padT + (effectiveBoxH - layout.totalHeight);
  }

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  for (const ln of layout.lines) {
    curY += ln.spaceBeforePx;
    const baselineY = curY + ln.maxFontPx * 0.86;

    let alignShift = 0;
    const availLineW = Math.max(0, innerW - ln.lineStartX);
    if (ln.align === 'ctr') {
      alignShift = Math.max(0, (availLineW - ln.lineWidth) / 2);
    } else if (ln.align === 'r') {
      alignShift = Math.max(0, availLineW - ln.lineWidth);
    }

    if (ln.bulletText) {
      ctx.font = ln.bulletFontStr;
      ctx.fillStyle = ln.bulletColor;
      ctx.fillText(ln.bulletText, x + padL + ln.bulletX + alignShift, baselineY);
    }

    for (const seg of ln.segments) {
      const drawX = x + padL + seg.xOffset + alignShift;
      const superShift =
        seg.run.baseline > 0
          ? -seg.fontPx * 0.32
          : seg.run.baseline < 0
            ? seg.fontPx * 0.22
            : 0;
      const drawY = baselineY + superShift;

      ctx.font = seg.fontStr;
      ctx.fillStyle = seg.run.color;
      ctx.fillText(seg.text, drawX, drawY);

      if (seg.run.underline) {
        ctx.fillRect(drawX, drawY + Math.max(1.5, seg.fontPx * 0.08), seg.width, Math.max(1, seg.fontPx * 0.06));
      }
      if (seg.run.strike) {
        ctx.fillRect(drawX, drawY - seg.fontPx * 0.3, seg.width, Math.max(1, seg.fontPx * 0.06));
      }
    }

    curY += ln.lineHeightPx;
  }
}

function drawChartElement(
  ctx: CanvasRenderingContext2D,
  chart: PptxChartElement,
  x: number,
  y: number,
  w: number,
  h: number,
) {
  ctx.save();
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = 'rgba(24, 23, 21, 0.14)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x, y, w, h);

  const pad = Math.min(w, h) * 0.08;
  let plotTop = y + pad;
  if (chart.title) {
    ctx.fillStyle = '#181715';
    ctx.font = `700 ${Math.max(16, Math.round(h * 0.055))}px -apple-system, Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(chart.title, x + w / 2, y + pad * 0.5, w - pad * 2);
    plotTop += Math.max(26, h * 0.085);
  }

  const plotBottom = y + h - pad * 1.4;
  const plotLeft = x + pad * 1.3;
  const plotRight = x + w - pad;
  const plotW = Math.max(20, plotRight - plotLeft);
  const plotH = Math.max(20, plotBottom - plotTop);

  const allVals = chart.series.flatMap((s) => s.values);
  const maxVal = Math.max(1, ...allVals.map((v) => Math.abs(v)));

  if (chart.chartType === 'pie' && chart.series[0]) {
    const vals = chart.series[0].values;
    const sum = vals.reduce((a, b) => a + Math.max(0, b), 0) || 1;
    const cx = plotLeft + plotW * 0.42;
    const cy = plotTop + plotH * 0.5;
    const rad = Math.min(plotW * 0.36, plotH * 0.44);
    let ang = -Math.PI / 2;
    for (let i = 0; i < vals.length; i++) {
      const slice = (Math.max(0, vals[i]!) / sum) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, rad, ang, ang + slice);
      ctx.closePath();
      ctx.fillStyle = CHART_PALETTE[i % CHART_PALETTE.length]!;
      ctx.fill();
      ang += slice;
    }
  } else {
    // Gridlines
    ctx.strokeStyle = 'rgba(24, 23, 21, 0.12)';
    ctx.lineWidth = 1;
    for (let g = 0; g <= 4; g++) {
      const gy = plotBottom - (plotH * g) / 4;
      ctx.beginPath();
      ctx.moveTo(plotLeft, gy);
      ctx.lineTo(plotRight, gy);
      ctx.stroke();
    }

    const numCats = Math.max(1, ...chart.series.map((s) => s.values.length));
    const numSer = chart.series.length;

    if (chart.chartType === 'line') {
      for (const ser of chart.series) {
        ctx.beginPath();
        ctx.strokeStyle = ser.color;
        ctx.lineWidth = 3;
        for (let i = 0; i < ser.values.length; i++) {
          const px = plotLeft + ((i + 0.5) / numCats) * plotW;
          const py = plotBottom - (Math.max(0, ser.values[i]!) / maxVal) * plotH;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }
    } else {
      const groupW = plotW / numCats;
      const barW = Math.max(4, (groupW * 0.72) / numSer);
      for (let c = 0; c < numCats; c++) {
        for (let s = 0; s < numSer; s++) {
          const v = Math.max(0, chart.series[s]!.values[c] ?? 0);
          const bh = (v / maxVal) * plotH;
          const bx = plotLeft + c * groupW + groupW * 0.14 + s * barW;
          ctx.fillStyle = chart.series[s]!.color;
          ctx.fillRect(bx, plotBottom - bh, Math.max(2, barW - 2), bh);
        }
        const label = chart.categories[c];
        if (label) {
          ctx.fillStyle = '#4A4640';
          ctx.font = `400 ${Math.max(11, Math.round(h * 0.03))}px -apple-system, Arial, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.fillText(label.slice(0, 14), plotLeft + (c + 0.5) * groupW, plotBottom + 6, groupW);
        }
      }
    }
  }

  ctx.restore();
}

/**
 * Render a parsed `PptxVisualSlide` onto an HTMLCanvasElement at full visual fidelity
 * (backgrounds, master graphics, exact shape coordinates, rich text styling, tables,
 * charts, SmartArt, and PNG/JPEG/SVG/EMF/WMF embedded pictures).
 */
export async function renderPptxVisualSlideToCanvas(
  slide: PptxVisualSlide,
): Promise<HTMLCanvasElement> {
  const aspect = slide.slideWidthEmu / Math.max(1, slide.slideHeightEmu);
  const canvasW = aspect >= 1.5 ? 1920 : 1600;
  const canvasH = Math.max(600, Math.round(canvasW / aspect));

  const pxPerEmu = canvasW / Math.max(1, slide.slideWidthEmu);
  const pxPerPt = 12700 * pxPerEmu;

  const canvas = document.createElement('canvas');
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext('2d')!;

  // Pre-decode all unique images referenced by this slide (background, shapes, pictures)
  const imageCache = new Map<Uint8Array, DecodedRaster>();
  const toDecode: Array<{ bytes: Uint8Array; mimeType: string; ext: string }> = [];
  if (slide.background.kind === 'image') {
    toDecode.push(slide.background);
  }
  for (const el of slide.elements) {
    if (el.kind === 'picture') {
      toDecode.push(el);
    } else if (el.kind === 'shape' && el.fill.kind === 'image') {
      toDecode.push(el.fill);
    }
  }

  try {
    for (const img of toDecode) {
      if (imageCache.has(img.bytes)) continue;
      const decoded = await decodeSlideImage(img.bytes, img.mimeType, img.ext);
      if (decoded) imageCache.set(img.bytes, decoded);
    }

    // 1) Draw slide background
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvasW, canvasH);
    if (slide.background.kind !== 'none') {
      ctx.beginPath();
      ctx.rect(0, 0, canvasW, canvasH);
      drawFillOnPath(ctx, slide.background, 0, 0, canvasW, canvasH, imageCache);
    }

    // 2) Render every element in exact PowerPoint Z-order
    for (const el of slide.elements) {
      const x = el.box.x * pxPerEmu;
      const y = el.box.y * pxPerEmu;
      const w = el.box.w * pxPerEmu;
      const h = el.box.h * pxPerEmu;

      ctx.save();
      if (el.box.rotDeg !== 0 || el.box.flipH || el.box.flipV) {
        ctx.translate(x + w / 2, y + h / 2);
        if (el.box.rotDeg !== 0) ctx.rotate((el.box.rotDeg * Math.PI) / 180);
        ctx.scale(el.box.flipH ? -1 : 1, el.box.flipV ? -1 : 1);
        ctx.translate(-(x + w / 2), -(y + h / 2));
      }

      if (el.kind === 'picture') {
        const dec = imageCache.get(el.bytes);
        if (dec) {
          const sx = dec.width * el.srcRect.l;
          const sy = dec.height * el.srcRect.t;
          const sw = Math.max(1, dec.width * (1 - el.srcRect.l - el.srcRect.r));
          const sh = Math.max(1, dec.height * (1 - el.srcRect.t - el.srcRect.b));
          ctx.drawImage(dec.source, sx, sy, sw, sh, x, y, w, h);
        }
      } else if (el.kind === 'shape') {
        if (el.isConnector || el.geom === 'line' || el.geom === 'straightConnector1') {
          if (el.stroke) {
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x + w, y + h);
            ctx.strokeStyle = el.stroke.color;
            ctx.lineWidth = Math.max(1.5, el.stroke.widthEmu * pxPerEmu);
            if (el.stroke.dash === 'dash') ctx.setLineDash([10, 6]);
            else if (el.stroke.dash === 'dot') ctx.setLineDash([3, 5]);
            ctx.stroke();
            ctx.setLineDash([]);
            const ang = Math.atan2(h, w);
            const arrowSize = Math.max(10, ctx.lineWidth * 4.2);
            if (el.stroke.tailArrow) drawArrowHead(ctx, x + w, y + h, ang, arrowSize, el.stroke.color);
            if (el.stroke.headArrow) drawArrowHead(ctx, x, y, ang + Math.PI, arrowSize, el.stroke.color);
          }
        } else {
          if (el.fill.kind !== 'none' || el.stroke) {
            traceShapeGeometry(ctx, el.geom, x, y, w, h);
            drawFillOnPath(ctx, el.fill, x, y, w, h, imageCache);
            if (el.stroke) {
              ctx.strokeStyle = el.stroke.color;
              ctx.lineWidth = Math.max(1.2, el.stroke.widthEmu * pxPerEmu);
              if (el.stroke.dash === 'dash') ctx.setLineDash([10, 6]);
              else if (el.stroke.dash === 'dot') ctx.setLineDash([3, 5]);
              ctx.stroke();
              ctx.setLineDash([]);
            }
          }
          if (el.textBody) {
            drawTextBodyInBox(ctx, el.textBody, x, y, w, h, canvasH, pxPerEmu, pxPerPt);
          }
        }
      } else if (el.kind === 'table') {
        const totalDeclaredW = el.colWidthsEmu.reduce((a, b) => a + b, 0) || el.box.w;
        const colScale = w / Math.max(1, totalDeclaredW);
        const colPx = el.colWidthsEmu.map((cw) => cw * colScale);

        const totalDeclaredH = el.rowHeightsEmu.reduce((a, b) => a + b, 0) || el.box.h;
        const rowScale = h / Math.max(1, totalDeclaredH);
        const rowPx = el.rowHeightsEmu.map((rh) => Math.max(28, rh * rowScale));

        let cy = y;
        for (let rIdx = 0; rIdx < el.rows.length; rIdx++) {
          const row = el.rows[rIdx]!;
          let cx = x;
          for (let cIdx = 0; cIdx < row.length; cIdx++) {
            const cell = row[cIdx]!;
            const baseColW = colPx[cIdx] ?? w / Math.max(1, row.length);
            if (!cell.skip) {
              let spanW = 0;
              for (let s = 0; s < cell.colSpan; s++) {
                spanW += colPx[cIdx + s] ?? baseColW;
              }
              let spanH = 0;
              for (let s = 0; s < cell.rowSpan; s++) {
                spanH += rowPx[rIdx + s] ?? 36;
              }

              ctx.beginPath();
              ctx.rect(cx, cy, spanW, spanH);
              drawFillOnPath(ctx, cell.fill, cx, cy, spanW, spanH, imageCache);
              ctx.strokeStyle = cell.borderColor;
              ctx.lineWidth = 1.2;
              ctx.strokeRect(cx, cy, spanW, spanH);

              if (cell.textBody) {
                drawTextBodyInBox(ctx, cell.textBody, cx, cy, spanW, spanH, canvasH, pxPerEmu, pxPerPt);
              }
            }
            cx += baseColW;
          }
          cy += rowPx[rIdx] ?? 36;
        }
      } else if (el.kind === 'chart') {
        drawChartElement(ctx, el, x, y, w, h);
      }

      ctx.restore();
    }
  } finally {
    for (const dec of imageCache.values()) {
      dec.cleanup();
    }
  }

  return canvas;
}
