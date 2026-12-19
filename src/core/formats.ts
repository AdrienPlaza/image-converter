/**
 * Format source of truth: capabilities, detection, warnings.
 *
 * Rule: anything Chrome cannot encode natively is flagged
 * (WASM, custom encoder, or lack of support). Nothing fails silently.
 */

export type FormatId = 'png' | 'jpeg' | 'webp' | 'avif' | 'gif' | 'bmp' | 'ico' | 'svg' | 'tiff';
export type InputFormat = FormatId | 'heic';
/** SVG is input-only: an SVG containing a base64 PNG is pointless. */
export type OutputFormatId = Exclude<FormatId, 'svg'>;

export type EncodeKind = 'native' | 'wasm' | 'custom' | 'unsupported';
export type DecodeKind = 'native' | 'wasm' | 'unsupported';

export interface FormatInfo {
  id: FormatId;
  label: string;
  mime: string;
  ext: string;
  /** The format can store alpha. */
  supportsAlpha: boolean;
  /** Lossy encoding (quality applies). */
  lossy: boolean;
  /** The quality setting has an effect. */
  quality: boolean;
  decode: DecodeKind;
  encode: EncodeKind;
}

export const FORMATS: Record<FormatId, FormatInfo> = {
  png: {
    id: 'png',
    label: 'PNG',
    mime: 'image/png',
    ext: 'png',
    supportsAlpha: true,
    lossy: false,
    quality: false,
    decode: 'native',
    encode: 'native',
  },
  jpeg: {
    id: 'jpeg',
    label: 'JPEG',
    mime: 'image/jpeg',
    ext: 'jpg',
    supportsAlpha: false,
    lossy: true,
    quality: true,
    decode: 'native',
    encode: 'native',
  },
  webp: {
    id: 'webp',
    label: 'WebP',
    mime: 'image/webp',
    ext: 'webp',
    supportsAlpha: true,
    lossy: true,
    quality: true,
    decode: 'native',
    encode: 'native',
  },
  avif: {
    id: 'avif',
    label: 'AVIF',
    mime: 'image/avif',
    ext: 'avif',
    supportsAlpha: true,
    lossy: true,
    quality: true,
    // Chrome decodes AVIF but does not encode it via canvas: WASM required.
    decode: 'native',
    encode: 'wasm',
  },
  gif: {
    id: 'gif',
    label: 'GIF',
    mime: 'image/gif',
    ext: 'gif',
    supportsAlpha: true,
    lossy: true,
    quality: false,
    decode: 'native',
    encode: 'custom',
  },
  bmp: {
    id: 'bmp',
    label: 'BMP',
    mime: 'image/bmp',
    ext: 'bmp',
    supportsAlpha: false,
    lossy: false,
    quality: false,
    decode: 'native',
    encode: 'custom',
  },
  ico: {
    id: 'ico',
    label: 'ICO',
    mime: 'image/x-icon',
    ext: 'ico',
    supportsAlpha: true,
    lossy: false,
    quality: false,
    decode: 'native',
    encode: 'custom',
  },
  svg: {
    id: 'svg',
    label: 'SVG',
    mime: 'image/svg+xml',
    ext: 'svg',
    supportsAlpha: true,
    lossy: false,
    quality: false,
    decode: 'native',
    encode: 'unsupported',
  },
  tiff: {
    id: 'tiff',
    label: 'TIFF',
    mime: 'image/tiff',
    ext: 'tif',
    supportsAlpha: true,
    lossy: false,
    quality: false,
    decode: 'wasm',
    encode: 'wasm',
  },
};

export const OUTPUT_FORMATS: readonly OutputFormatId[] = [
  'png',
  'jpeg',
  'webp',
  'avif',
  'gif',
  'bmp',
  'ico',
  'tiff',
];

/** Attribut `accept` de l'input file (MIME + extensions). */
export const ACCEPT_ATTRIBUTE = [
  ...Object.values(FORMATS).map((f) => f.mime),
  '.heic',
  '.heif',
  'image/heic',
  'image/heif',
  '.tif',
  '.tiff',
  '.jpg',
  '.jpeg',
  '.ico',
].join(',');

const MIME_TO_FORMAT: Record<string, InputFormat> = {
  'image/png': 'png',
  'image/jpeg': 'jpeg',
  'image/jpg': 'jpeg',
  'image/pjpeg': 'jpeg',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
  'image/x-ms-bmp': 'bmp',
  'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico',
  'image/svg+xml': 'svg',
  'image/tiff': 'tiff',
  'image/heic': 'heic',
  'image/heif': 'heic',
};

const EXT_TO_FORMAT: Record<string, InputFormat> = {
  png: 'png',
  jpg: 'jpeg',
  jpeg: 'jpeg',
  jfif: 'jpeg',
  webp: 'webp',
  avif: 'avif',
  gif: 'gif',
  bmp: 'bmp',
  dib: 'bmp',
  ico: 'ico',
  cur: 'ico',
  svg: 'svg',
  tif: 'tiff',
  tiff: 'tiff',
  heic: 'heic',
  heif: 'heic',
};

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) out += String.fromCharCode(bytes[offset + i] ?? 0);
  return out;
}

function matchesAt(bytes: Uint8Array, offset: number, signature: readonly number[]): boolean {
  if (bytes.length < offset + signature.length) return false;
  return signature.every((value, i) => bytes[offset + i] === value);
}

function afterDelimiter(text: string, offset: number, delimiter: string): number {
  const end = text.indexOf(delimiter, offset);
  return end === -1 ? -1 : end + delimiter.length;
}

function afterDoctype(text: string, offset: number): number {
  let inSubset = false;
  while (offset !== -1 && offset < text.length) {
    const char = text[offset];
    // A quoted value or markup inside the internal subset can contain '>'.
    if (char === '"' || char === "'") {
      offset = afterDelimiter(text, offset + 1, char);
    } else if (inSubset && text.startsWith('<!--', offset)) {
      offset = afterDelimiter(text, offset + 4, '-->');
    } else if (inSubset && text.startsWith('<?', offset)) {
      offset = afterDelimiter(text, offset + 2, '?>');
    } else {
      if (char === '[') inSubset = true;
      if (char === ']') inSubset = false;
      if (char === '>' && !inSubset) return offset + 1;
      offset++;
    }
  }
  return -1;
}

function hasSvgPrefix(head: string): boolean {
  const text = head.toLowerCase();
  let offset = 0;
  // Consume each prolog segment once. Never retry an earlier terminator.
  while (offset !== -1 && offset < text.length) {
    if (/\s/.test(text.charAt(offset))) offset++;
    else if (text.startsWith('<?xml', offset)) offset = afterDelimiter(text, offset + 5, '?>');
    else if (text.startsWith('<!--', offset)) offset = afterDelimiter(text, offset + 4, '-->');
    else if (text.startsWith('<!doctype', offset)) offset = afterDoctype(text, offset + 9);
    else return text.startsWith('<svg', offset);
  }
  return false;
}

/**
 * Detection by binary signature. More reliable than the MIME/extension provided
 * by the OS (often `application/octet-stream`).
 */
export function sniffFormat(bytes: Uint8Array): InputFormat | null {
  if (bytes.length >= 8 && matchesAt(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return 'png';
  }
  if (matchesAt(bytes, 0, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (ascii(bytes, 0, 4) === 'GIF8') return 'gif';
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return 'webp';
  if (matchesAt(bytes, 0, [0x42, 0x4d])) return 'bmp';
  if (matchesAt(bytes, 0, [0x00, 0x00, 0x01, 0x00])) return 'ico';
  if (matchesAt(bytes, 0, [0x49, 0x49, 0x2a, 0x00]) || matchesAt(bytes, 0, [0x4d, 0x4d, 0x00, 0x2a])) {
    return 'tiff';
  }

  if (ascii(bytes, 4, 4) === 'ftyp') {
    const brands = ascii(bytes, 8, Math.min(56, Math.max(0, bytes.length - 8))).toLowerCase();
    if (brands.includes('avif') || brands.includes('avis') || brands.includes('av01')) return 'avif';
    if (/hei[csxvm]|heis|mif1/.test(brands)) return 'heic';
  }

  // SVG: text, possibly preceded by a BOM / XML declaration / comments.
  const head = new TextDecoder('utf-8', { fatal: false }).decode(
    bytes.subarray(0, Math.min(bytes.length, 2048)),
  );
  if (head.includes('<svg') && hasSvgPrefix(head)) {
    return 'svg';
  }
  return null;
}

/** Infers a format from name/MIME when the signature is inconclusive. */
export function formatFromHint(fileName: string, mime: string): InputFormat | null {
  const byMime = MIME_TO_FORMAT[mime.toLowerCase()];
  if (byMime) return byMime;
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  return EXT_TO_FORMAT[ext] ?? null;
}

export interface InputDetection {
  format: InputFormat | null;
  /** Signature binaire reconnue (vs simple indice extension/MIME). */
  sniffed: boolean;
}

export function detectInput(bytes: Uint8Array, fileName: string, mime = ''): InputDetection {
  const sniffed = sniffFormat(bytes);
  if (sniffed) return { format: sniffed, sniffed: true };
  return { format: formatFromHint(fileName, mime), sniffed: false };
}

/**
 * Animation heuristic. These formats keep only the first frame in
 * static output: the user must be warned.
 */
export function isAnimated(bytes: Uint8Array, format: InputFormat): boolean {
  try {
    if (format === 'gif') return countGifFrames(bytes) > 1;
    if (format === 'webp') {
      if (bytes.length < 30 || ascii(bytes, 12, 4) !== 'VP8X') return false;
      return ((bytes[20] ?? 0) & 0x02) !== 0;
    }
    if (format === 'avif') {
      return ascii(bytes, 0, 64).toLowerCase().includes('avis');
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * Counts GIF frames by skipping blocks (extensions, color tables,
 * LZW data). Stops at the trailer (0x3B).
 */
export function countGifFrames(bytes: Uint8Array): number {
  if (ascii(bytes, 0, 4) !== 'GIF8') return 0;
  let i = 6;
  const packed = bytes[10] ?? 0;
  if (packed & 0x80) i = 13 + 3 * 2 ** ((packed & 0x07) + 1);
  else i = 13;

  const skipSubBlocks = (): void => {
    while (i < bytes.length) {
      const size = bytes[i++] ?? 0;
      if (size === 0) return;
      i += size;
    }
  };

  let frames = 0;
  while (i < bytes.length) {
    const block = bytes[i++] ?? 0;
    if (block === 0x3b) break;
    if (block === 0x21) {
      if (i < bytes.length) i++; // label d'extension
      skipSubBlocks();
      continue;
    }
    if (block === 0x2c) {
      frames++;
      if (i + 9 > bytes.length) break;
      const localPacked = bytes[i + 8] ?? 0;
      i += 9;
      if (localPacked & 0x80) i += 3 * 2 ** ((localPacked & 0x07) + 1);
      if (i < bytes.length) i++; // code LZW minimal
      skipSubBlocks();
      continue;
    }
    break;
  }
  return frames;
}

export type WarningCode =
  | 'svg-rasterized'
  | 'gif-static'
  | 'gif-256'
  | 'gif-alpha'
  | 'ico-resized'
  | 'tiff-decode-experimental'
  | 'tiff-encode-experimental'
  | 'animation-first-frame'
  | 'exif-stripped'
  | 'exif-absent'
  | 'exif-orientation-baked'
  | 'alpha-flattened'
  | 'upscaled';

export interface Warning {
  code: WarningCode;
  params?: Record<string, string | number>;
}

/** Deterministic warnings for the input/output pair (before decoding). */
export function formatWarnings(
  source: InputFormat,
  target: OutputFormatId,
  animated = false,
  animationKept = false,
  keepTransparency = true,
): Warning[] {
  const warnings: Warning[] = [];
  if (source === 'svg') warnings.push({ code: 'svg-rasterized' });
  if (source === 'tiff') warnings.push({ code: 'tiff-decode-experimental' });
  if (target === 'gif') {
    if (!animated || !animationKept) warnings.push({ code: 'gif-static' });
    warnings.push({ code: 'gif-256' });
    if (keepTransparency && source !== 'heic' && FORMATS[source].supportsAlpha) {
      warnings.push({ code: 'gif-alpha' });
    }
  }
  if (target === 'tiff') warnings.push({ code: 'tiff-encode-experimental' });
  if (animated && !animationKept) warnings.push({ code: 'animation-first-frame' });
  return warnings;
}

/** Merges warnings, deduplicating by code. */
export function mergeWarnings(...groups: Warning[][]): Warning[] {
  const seen = new Set<WarningCode>();
  const out: Warning[] = [];
  for (const group of groups) {
    for (const warning of group) {
      if (seen.has(warning.code)) continue;
      seen.add(warning.code);
      out.push(warning);
    }
  }
  return out;
}
