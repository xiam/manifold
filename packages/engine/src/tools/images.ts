/**
 * Local document image verification for static Astro sites.
 *
 * Supports both automatic structural mode (`expected` omitted) and strict
 * manifest mode (`expected` array supplied).
 */
import { Parser } from 'htmlparser2';
import type { Finding } from '../verify.js';
import { attributes, authored, collapse, LOCAL, REMOTE, svgAssetFindings, type MachineCheck } from './diagrams.js';
import { disallowedClientScripts } from './scripts.js';

export const IMAGE_GUARDS = ['instances', 'accessibility', 'dimensions', 'assets', 'scripts', 'sources'] as const;
export type ImageGuard = (typeof IMAGE_GUARDS)[number];

export type ExpectedImage = {
  readonly kind: 'markdown' | 'figure';
  readonly source: string;
  readonly alt?: string;
  readonly decorative?: boolean;
  readonly caption?: string;
};

export type PageImage =
  | { readonly kind: 'markdown'; readonly img: Record<string, string>; readonly sources?: readonly Record<string, string>[] }
  | {
      readonly kind: 'figure';
      readonly img: Record<string, string> | undefined;
      readonly imgCount: number;
      readonly caption: string | undefined;
      readonly sources?: readonly Record<string, string>[];
    };

export type ImageFindingsInput = {
  readonly where: string;
  readonly html: string;
  /** Omit for automatic structural mode; pass an array (possibly empty) for strict manifest mode. */
  readonly expected?: readonly ExpectedImage[];
  readonly asset?: (path: string) => Uint8Array | undefined;
  readonly machine?: readonly MachineCheck[];
  readonly skip?: readonly ImageGuard[];
};

const basename = (path: string): string => path.replace(/[?#].*$/, '').replace(/^.*\//, '');
const extension = (path: string): string => /\.([A-Za-z0-9]+)$/.exec(basename(path))?.[1].toLowerCase() ?? '';
const stem = (path: string): string => basename(path).replace(/\.[^.]*$/, '');
const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Whether `emitted` (a built URL) is Astro's emitted copy of `source`. */
export function emittedFrom(source: string, emitted: string): boolean {
  const named = new RegExp(`^${escapeRegExp(stem(source))}\\.[A-Za-z0-9_-]+\\.([a-z0-9]+)$`, 'i').exec(basename(emitted));
  if (!named) return false;
  return (extension(source) === 'svg') === (named[1].toLowerCase() === 'svg');
}

const svgLength = (value: string | undefined): number | undefined => {
  const match = /^\s*(\d+(?:\.\d+)?)\s*(?:px)?\s*$/.exec(value ?? '');
  return match ? Number(match[1]) : undefined;
};

/** Intrinsic `{ width, height, format }` of PNG, WebP, JPEG, or SVG bytes, or `undefined`. */
export function intrinsicSize(bytes: Uint8Array): { format: 'png' | 'webp' | 'jpeg' | 'svg'; width: number; height: number } | undefined {
  const b = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47 && b.toString('ascii', 12, 16) === 'IHDR') {
    return { format: 'png', width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  }
  if (b.length >= 30 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
    const chunk = b.toString('ascii', 12, 16);
    if (chunk === 'VP8 ') return { format: 'webp', width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    if (chunk === 'VP8L') {
      const [b0, b1, b2, b3] = [b[21], b[22], b[23], b[24]];
      return { format: 'webp', width: 1 + (((b1 & 0x3f) << 8) | b0), height: 1 + (((b3 & 0xf) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)) };
    }
    if (chunk === 'VP8X') return { format: 'webp', width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
    return undefined;
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return undefined;
      const marker = b[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { format: 'jpeg', width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
      }
      i += 2 + b.readUInt16BE(i + 2);
    }
    return undefined;
  }
  const text = b.toString('utf8');
  const root = /<svg\b[^>]*>/.exec(text)?.[0];
  if (root) {
    const attrs = attributes(root);
    let width = svgLength(attrs.width);
    let height = svgLength(attrs.height);
    const box = (attrs.viewbox ?? '').trim().split(/[\s,]+/).map(Number);
    if ((width === undefined || height === undefined) && box.length === 4 && box.every(Number.isFinite)) {
      [width, height] = [width ?? box[2], height ?? box[3]];
    }
    if (width !== undefined && height !== undefined && width > 0 && height > 0) return { format: 'svg', width, height };
  }
  return undefined;
}

/**
 * Parse a `srcset` attribute following the HTML Standard's candidate-string
 * grammar (supporting compact `,` delimiters without spaces as well as
 * URLs containing internal commas).
 */
export function srcsetCandidates(srcset: string): { url: string; descriptor: string }[] {
  const out: { url: string; descriptor: string }[] = [];
  const isSpace = (ch: string): boolean => ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f';
  let i = 0;
  const n = srcset.length;

  while (i < n) {
    while (i < n && (isSpace(srcset[i]) || srcset[i] === ',')) i += 1;
    if (i >= n) break;

    const urlStart = i;
    while (i < n && !isSpace(srcset[i])) i += 1;
    let url = srcset.slice(urlStart, i);

    if (url.endsWith(',')) {
      url = url.replace(/,+$/, '');
      if (url.length > 0) out.push({ url, descriptor: '' });
      continue;
    }

    let parenDepth = 0;
    const descStart = i;
    while (i < n) {
      const ch = srcset[i];
      if (ch === '(') parenDepth += 1;
      else if (ch === ')' && parenDepth > 0) parenDepth -= 1;
      else if (ch === ',' && parenDepth === 0) {
        i += 1;
        break;
      }
      i += 1;
    }
    const descriptor = srcset.slice(descStart, i > descStart && srcset[i - 1] === ',' ? i - 1 : i).trim();
    if (url.length > 0) out.push({ url, descriptor });
  }
  return out;
}

const BLOCK_TAGS = new Set([
  'address', 'article', 'aside', 'blockquote', 'br', 'dd', 'details', 'dialog', 'div', 'dl', 'dt',
  'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header',
  'hr', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'summary', 'table', 'tbody', 'td', 'tfoot',
  'th', 'thead', 'tr', 'ul',
]);

/** Every non-diagram image in an authored region (including `<picture>` `<source>` elements), in document order. */
export function pageImages(region: string): PageImage[] {
  const out: PageImage[] = [];
  type FigureFrame = {
    kind: 'diagram' | 'figure' | 'other';
    imgs: Record<string, string>[];
    sources: Record<string, string>[];
    captionChunks: string[];
    inCaption: number;
  };
  type PictureFrame = {
    imgs: Record<string, string>[];
    sources: Record<string, string>[];
  };
  const figureStack: FigureFrame[] = [];
  const pictureStack: PictureFrame[] = [];
  let templateDepth = 0;
  const inDiagram = (): boolean => figureStack.some((f) => f.kind === 'diagram');
  const activeFigure = (): FigureFrame | undefined => {
    for (let i = figureStack.length - 1; i >= 0; i -= 1) {
      if (figureStack[i].kind === 'figure') return figureStack[i];
    }
    return undefined;
  };

  const parser = new Parser(
    {
      onopentag(rawName, attribs) {
        const name = rawName.toLowerCase();
        if (name === 'template') {
          templateDepth += 1;
          return;
        }
        if (templateDepth > 0) return;
        if (name === 'figure') {
          const component = attribs['data-component'];
          figureStack.push({
            kind: component === 'Diagram' ? 'diagram' : component === 'Figure' ? 'figure' : 'other',
            imgs: [],
            sources: [],
            captionChunks: [],
            inCaption: 0,
          });
          return;
        }
        if (inDiagram()) return;
        const fig = activeFigure();
        if (name === 'figcaption' && fig) {
          fig.inCaption += 1;
          return;
        }
        if (fig && fig.inCaption > 0 && BLOCK_TAGS.has(name)) fig.captionChunks.push(' ');
        if (name === 'picture') {
          pictureStack.push({ imgs: [], sources: [] });
          return;
        }
        if (name === 'source' && pictureStack.length > 0) {
          if (fig) fig.sources.push({ ...attribs });
          else pictureStack[pictureStack.length - 1].sources.push({ ...attribs });
          return;
        }
        if (name === 'img') {
          if (fig) fig.imgs.push({ ...attribs });
          else if (pictureStack.length > 0) pictureStack[pictureStack.length - 1].imgs.push({ ...attribs });
          else out.push({ kind: 'markdown', img: { ...attribs }, sources: [] });
        }
      },
      ontext(chunk) {
        if (templateDepth > 0 || inDiagram()) return;
        const fig = activeFigure();
        if (fig && fig.inCaption > 0) fig.captionChunks.push(chunk);
      },
      onclosetag(rawName) {
        const name = rawName.toLowerCase();
        if (name === 'template') {
          if (templateDepth > 0) templateDepth -= 1;
          return;
        }
        if (templateDepth > 0) return;
        if (name === 'figcaption') {
          const fig = activeFigure();
          if (fig && fig.inCaption > 0) fig.inCaption -= 1;
          return;
        }
        const figOpen = activeFigure();
        if (figOpen && figOpen.inCaption > 0 && BLOCK_TAGS.has(name)) figOpen.captionChunks.push(' ');
        if (name === 'picture' && !inDiagram() && pictureStack.length > 0) {
          const pic = pictureStack.pop()!;
          if (!activeFigure()) {
            if (pic.imgs.length > 0) {
              pic.imgs.forEach((img, idx) => {
                out.push({ kind: 'markdown', img, sources: idx === 0 ? pic.sources : [] });
              });
            } else if (pic.sources.length > 0) {
              out.push({ kind: 'markdown', img: {}, sources: pic.sources });
            }
          }
          return;
        }
        if (name === 'figure' && figureStack.length > 0) {
          const frame = figureStack.pop()!;
          if (frame.kind === 'figure') {
            out.push({
              kind: 'figure',
              img: frame.imgs[0],
              imgCount: frame.imgs.length,
              caption: frame.captionChunks.length > 0 ? collapse(frame.captionChunks.join('')) : undefined,
              sources: frame.sources,
            });
          }
        }
      },
    },
    { lowerCaseAttributeNames: true, recognizeSelfClosing: true },
  );
  parser.write(region);
  parser.end();
  return out;
}

const label = (image: { kind: string; source: string }): string => `${image.kind} ${image.source}`;
const positiveInteger = (value: string | undefined): boolean => /^[1-9]\d*$/.test(value ?? '');
const sameRatio = (w: number, h: number, iw: number, ih: number): boolean =>
  Math.abs(h - (w * ih) / iw) <= 1 || Math.abs(w - (h * iw) / ih) <= 1;

function listProblems(expected: readonly ExpectedImage[]): string[] {
  const problems: string[] = [];
  for (const image of expected) {
    if (image.kind !== 'markdown' && image.kind !== 'figure') {
      problems.push(`${image.source}: kind ${JSON.stringify(image.kind)} is not markdown or figure`);
    }
    const informative = typeof image.alt === 'string' && image.alt.trim() !== '';
    if (image.decorative === true && image.alt !== undefined) problems.push(`${label(image)} is declared decorative and also given alt text`);
    if (image.decorative !== true && !informative) problems.push(`${label(image)} has no alt text and is not declared decorative`);
    if (image.kind === 'figure' && image.decorative === true) problems.push(`${label(image)}: a figure is never decorative`);
    if (image.kind === 'figure' && !(typeof image.caption === 'string' && image.caption.trim() !== '')) {
      problems.push(`${label(image)} has no caption`);
    }
  }
  return problems;
}

function checkSrcsetList(
  displayLabel: string,
  srcset: string,
  sizes: string | undefined,
  referenceSize: { width: number; height: number } | undefined,
  referenceLabel: string,
  bytesOf: (url: string) => Uint8Array | undefined,
  add: (guard: ImageGuard, detail: string) => void,
): void {
  const candidates = srcsetCandidates(srcset);
  if (candidates.length === 0) {
    add('dimensions', `${displayLabel} has an empty srcset`);
    return;
  }
  if (candidates.some((c) => c.descriptor.endsWith('w')) && !sizes) {
    add('dimensions', `${displayLabel} has width descriptors but no sizes`);
  }
  for (const { url, descriptor } of candidates) {
    const candidateBytes = bytesOf(url);
    if (candidateBytes === undefined) continue;
    const candidate = intrinsicSize(candidateBytes);
    if (!candidate) {
      add('dimensions', `${displayLabel}: the intrinsic size of srcset candidate ${url} cannot be read`);
      continue;
    }
    if (referenceSize && !sameRatio(candidate.width, candidate.height, referenceSize.width, referenceSize.height)) {
      add('dimensions', `${displayLabel} srcset candidate ${url} is ${candidate.width}×${candidate.height}, not the ratio of ${referenceLabel}`);
    }
    const w = /^(\d+)w$/.exec(descriptor);
    if (w && Number(w[1]) !== candidate.width) {
      add('dimensions', `${displayLabel} srcset candidate ${url} says ${descriptor} but is ${candidate.width} pixels wide`);
    } else if (!w && descriptor !== '' && !/^\d+(?:\.\d+)?x$/.test(descriptor)) {
      add('dimensions', `${displayLabel} srcset candidate ${url} has descriptor "${descriptor}"`);
    }
  }
}

function checkImageDimensions(
  displayLabel: string,
  img: Record<string, string>,
  sources: readonly Record<string, string>[],
  bytesOf: (url: string) => Uint8Array | undefined,
  add: (guard: ImageGuard, detail: string) => void,
): void {
  const { src, width, height, srcset, sizes } = img;
  if (!positiveInteger(width) || !positiveInteger(height)) {
    add('dimensions', `${displayLabel} states width="${width ?? ''}" height="${height ?? ''}", expected positive integers`);
    return;
  }
  let referenceSize: { width: number; height: number } = { width: Number(width), height: Number(height) };
  let referenceLabel = `${width}×${height}`;
  if (src) {
    const bytes = bytesOf(src);
    if (bytes !== undefined) {
      const size = intrinsicSize(bytes);
      if (!size) {
        add('dimensions', `${displayLabel}: the intrinsic size of ${src} cannot be read`);
        return;
      }
      if (!sameRatio(Number(width), Number(height), size.width, size.height)) {
        add('dimensions', `${displayLabel} states ${width}×${height}, but ${src} is ${size.width}×${size.height}`);
      }
      referenceSize = size;
      referenceLabel = src;
    }
  }
  if (srcset !== undefined) {
    checkSrcsetList(displayLabel, srcset, sizes, referenceSize, referenceLabel, bytesOf, add);
  }
  for (const source of sources) {
    if (source.srcset !== undefined) {
      checkSrcsetList(displayLabel, source.srcset, source.sizes ?? sizes, referenceSize, referenceLabel, bytesOf, add);
    }
  }
}

/** Verify local images on one built HTML page (automatic structural or strict manifest mode). */
export function imageFindings({
  where,
  html,
  expected,
  asset = () => undefined,
  machine = [],
  skip = [],
}: ImageFindingsInput): Finding[] {
  const on = (guard: ImageGuard): boolean => !skip.includes(guard);
  const findings: Finding[] = [];
  const add = (guard: ImageGuard, detail: string): void => {
    findings.push({ guideline: `Images (${guard})`, where, detail });
  };
  const actual = pageImages(authored(html));
  const bytesOf = (url: string): Uint8Array | undefined =>
    LOCAL.test(url) && !REMOTE.test(url) ? asset(decodeURIComponent(url.split(/[?#]/)[0])) : undefined;

  if (expected !== undefined) {
    const pairs: [ExpectedImage, PageImage][] = [];
    if (on('instances')) for (const problem of listProblems(expected)) add('instances', `the expected list: ${problem}`);
    {
      let at = 0;
      const unexpected: PageImage[] = [];
      for (const image of expected) {
        let found = -1;
        for (let i = at; i < actual.length; i += 1) {
          if (actual[i].kind === image.kind && actual[i].img?.src && emittedFrom(image.source, actual[i].img!.src)) {
            found = i;
            break;
          }
        }
        if (found === -1) {
          if (on('instances')) add('instances', `expected ${label(image)} is not on the page (in this order)`);
          continue;
        }
        unexpected.push(...actual.slice(at, found));
        pairs.push([image, actual[found]]);
        at = found + 1;
      }
      unexpected.push(...actual.slice(at));
      if (on('instances')) {
        for (const extra of unexpected) add('instances', `unexpected ${extra.kind} image: ${extra.img?.src ?? '(a figure with no <img>)'}`);
        for (const [image, found] of pairs) {
          for (const { url } of srcsetCandidates(found.img?.srcset ?? '')) {
            if (!emittedFrom(image.source, url)) add('instances', `${label(image)} srcset candidate ${url} is not emitted from ${image.source}`);
          }
        }
      }
    }

    if (on('accessibility')) {
      for (const [image, found] of pairs) {
        if (!found.img) continue;
        const { alt } = found.img;
        if (alt === undefined) add('accessibility', `${label(image)} has no alt attribute${image.decorative ? '; a decorative image states alt=""' : ''}`);
        else if (image.decorative === true) {
          if (alt !== '') add('accessibility', `${label(image)} is declared decorative but has alt "${alt}"`);
        } else if (alt.trim() === '') add('accessibility', `${label(image)} has empty alt text but is not declared decorative — the alt text is missing`);
        else if (collapse(alt) !== collapse(image.alt ?? '')) add('accessibility', `${label(image)} alt is "${alt}", expected "${image.alt}"`);
        if (found.kind === 'figure') {
          if (found.imgCount !== 1) add('accessibility', `${label(image)} figure holds ${found.imgCount} <img> elements, expected exactly one`);
          if (found.caption === undefined || found.caption === '') add('accessibility', `${label(image)} has no <figcaption> text`);
          else if (found.caption !== collapse(image.caption ?? '')) add('accessibility', `${label(image)} caption is "${found.caption}", expected "${image.caption}"`);
        }
      }
    }

    if (on('dimensions')) {
      for (const [image, found] of pairs) {
        if (!found.img) continue;
        checkImageDimensions(label(image), found.img, found.sources ?? [], bytesOf, add);
      }
    }
  } else {
    // Automatic structural mode: enforce invariants over every image actually emitted.
    if (on('accessibility')) {
      for (const found of actual) {
        const displayLabel = `${found.kind} ${found.img?.src ?? '(missing <img>)'}`;
        if (found.kind === 'figure') {
          if (found.imgCount !== 1) add('accessibility', `${displayLabel} figure holds ${found.imgCount} <img> elements, expected exactly one`);
          if (found.caption === undefined || found.caption === '') add('accessibility', `${displayLabel} has no <figcaption> text`);
          if (!found.img) continue;
          const { alt } = found.img;
          if (alt === undefined || alt.trim() === '') {
            add('accessibility', `${displayLabel} has missing or empty alt text — a figure is always informative`);
          }
        } else if (found.img.alt === undefined) {
          add('accessibility', `${displayLabel} has no alt attribute`);
        }
      }
    }
    if (on('dimensions')) {
      for (const found of actual) {
        if (!found.img) continue;
        checkImageDimensions(`${found.kind} ${found.img.src ?? '(no src)'}`, found.img, found.sources ?? [], bytesOf, add);
      }
    }
  }

  if (on('assets')) {
    const urls = new Set<string>();
    for (const found of actual) {
      const imageUrls: string[] = [];
      const src = found.img?.src?.trim();
      if (src) imageUrls.push(src);
      for (const { url } of srcsetCandidates(found.img?.srcset ?? '')) imageUrls.push(url);
      for (const source of found.sources ?? []) {
        if (source.srcset !== undefined) {
          const candidates = srcsetCandidates(source.srcset);
          if (candidates.length === 0) {
            add('assets', `${found.kind} ${src ?? '(picture)'} has a <source> with an empty srcset`);
          }
          for (const { url } of candidates) imageUrls.push(url);
        }
      }
      if (found.img !== undefined && imageUrls.length === 0) {
        add('assets', `${found.kind} image has no usable source (missing src and srcset)`);
      }
      for (const url of imageUrls) urls.add(url);
    }
    for (const url of urls) {
      if (REMOTE.test(url) || !LOCAL.test(url)) {
        add('assets', `${url} is not a site-root path on this site`);
        continue;
      }
      const bytes = bytesOf(url);
      if (bytes === undefined) add('assets', `${url} was not emitted`);
      else if (extension(url) === 'svg') {
        for (const problem of svgAssetFindings(Buffer.from(bytes).toString('utf8'))) add('assets', `${url} ${problem}`);
      }
    }
  }

  const hasImages = expected !== undefined ? expected.length > 0 : actual.length > 0;
  if (on('scripts') && hasImages) {
    for (const openTag of disallowedClientScripts(html)) {
      add('scripts', `runs a client script, but images are static: ${openTag}`);
    }
  }

  if (on('sources')) {
    for (const { where: surface, text, must } of machine) {
      for (const needle of must) if (!collapse(text).includes(collapse(needle))) add('sources', `${surface} does not keep ${JSON.stringify(needle)}`);
    }
  }
  return findings;
}

/** What the raw source and `/llms-full.txt` must keep of one expected image. */
export function machineNeedles(
  image: ExpectedImage,
  figureFallback: (props: { alt?: string; caption?: string }) => string,
): { source: string[]; llms: string[] } {
  if (image.kind === 'markdown') {
    const text = `![${image.decorative === true ? '' : (image.alt ?? '')}](${image.source})`;
    return { source: [text], llms: [text] };
  }
  return {
    source: [`from '${image.source}'`, `alt="${image.alt ?? ''}"`, `caption="${image.caption ?? ''}"`],
    llms: [figureFallback({ alt: image.alt, caption: image.caption })],
  };
}
