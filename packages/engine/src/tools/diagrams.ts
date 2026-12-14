/**
 * Static diagram verification, inert-SVG XML scanner, and Typst provenance
 * checking for documentation sites.
 *
 * Supports both automatic structural mode (`expected` omitted) and strict
 * manifest mode (`expected` array supplied). Typst provenance binds by default
 * to the executing packaged normalizer module (`dist/tools/flatten-svg.js`,
 * recorded as `PACKAGED_NORMALIZER_ID`), rather than a thin local shim.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Parser } from 'htmlparser2';
import type { Finding } from '../verify.js';
import { disallowedClientScripts } from './scripts.js';

export const DIAGRAM_GUARDS = ['instances', 'accessibility', 'inline', 'unrendered', 'assets', 'scripts', 'sources'] as const;
export type DiagramGuard = (typeof DIAGRAM_GUARDS)[number];

export type ExpectedDiagram = {
  readonly src: string;
  readonly alt: string;
  readonly caption: string;
  readonly description: string;
};

export type MachineCheck = {
  readonly where: string;
  readonly text: string;
  readonly must: readonly string[];
};

export type DiagramFigure = {
  readonly html: string;
  readonly img: Record<string, string> | undefined;
  readonly caption: string | undefined;
  readonly inlineSvg: boolean;
};

export type DiagramFindingsInput = {
  readonly where: string;
  readonly html: string;
  /** Omit for automatic structural mode; pass an array (possibly empty) for strict manifest mode. */
  readonly expected?: readonly ExpectedDiagram[];
  readonly asset?: (path: string) => string | undefined;
  readonly machine?: readonly MachineCheck[];
  readonly skip?: readonly DiagramGuard[];
};

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (text: string): string =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) =>
    e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENTITIES[e.toLowerCase()] ?? m),
  );

/** Visible text: tags as spaces, entities decoded, whitespace collapsed. */
export const textOf = (html: string): string => decode(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
export const collapse = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** Hex SHA-256 of a string (as UTF-8) or bytes. */
export const sha256 = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');

/** JSON with object keys sorted at every level. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

/** The attributes of one HTML/SVG start tag, decoded (supports double- and single-quoted values). */
export function attributes(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [, name, , dq, sq] of tag.matchAll(/\s([^\s=/>]+)(\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g)) {
    out[name.toLowerCase()] = decode(dq ?? sq ?? '');
  }
  return out;
}

/**
 * Every `<article>` element carrying the exact `data-authored-content`
 * attribute in the active document tree (excluding inert `<template>` content),
 * parsed through `htmlparser2` in document order.
 */
export function authoredRegions(html: string): string[] {
  const regions: string[] = [];
  const stack: { marked: boolean; innerStart: number }[] = [];
  let templateDepth = 0;
  const parser: Parser = new Parser(
    {
      onopentag(rawName, attribs) {
        const name = rawName.toLowerCase();
        if (name === 'template') {
          templateDepth += 1;
          return;
        }
        if (templateDepth > 0 || name !== 'article') return;
        stack.push({
          marked: Object.prototype.hasOwnProperty.call(attribs, 'data-authored-content'),
          innerStart: parser.endIndex + 1,
        });
      },
      onclosetag(rawName) {
        const name = rawName.toLowerCase();
        if (name === 'template') {
          if (templateDepth > 0) templateDepth -= 1;
          return;
        }
        if (templateDepth > 0 || name !== 'article' || stack.length === 0) return;
        const frame = stack.pop()!;
        if (frame.marked) regions.push(html.slice(frame.innerStart, parser.startIndex));
      },
    },
    { lowerCaseAttributeNames: true, recognizeSelfClosing: true },
  );
  parser.write(html);
  parser.end();
  for (const frame of stack) {
    if (frame.marked) regions.push(html.slice(frame.innerStart));
  }
  return regions;
}

/** The authored-content region of a page, or the whole page when it has none. */
export const authored = (html: string): string => authoredRegions(html)[0] ?? html;

const BLOCK_TAGS = new Set([
  'address', 'article', 'aside', 'blockquote', 'br', 'dd', 'details', 'dialog', 'div', 'dl', 'dt',
  'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header',
  'hr', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'summary', 'table', 'tbody', 'td', 'tfoot',
  'th', 'thead', 'tr', 'ul',
]);

/** Every `<figure data-component="Diagram">` in a region (any attribute quoting, excluding `<template>`), in document order. */
export function diagramFigures(html: string): DiagramFigure[] {
  const out: DiagramFigure[] = [];
  type Frame = {
    isDiagram: boolean;
    outerStart: number;
    img?: Record<string, string>;
    captionChunks: string[];
    hasCaption: boolean;
    inCaption: number;
    inlineSvg: boolean;
  };
  const stack: Frame[] = [];
  let templateDepth = 0;
  const activeDiagram = (): Frame | undefined => {
    for (let i = stack.length - 1; i >= 0; i -= 1) {
      if (stack[i].isDiagram) return stack[i];
    }
    return undefined;
  };
  const parser: Parser = new Parser(
    {
      onopentag(rawName, attribs) {
        const name = rawName.toLowerCase();
        if (name === 'template') {
          templateDepth += 1;
          return;
        }
        if (templateDepth > 0) return;
        if (name === 'figure') {
          stack.push({
            isDiagram: attribs['data-component'] === 'Diagram',
            outerStart: parser.startIndex,
            captionChunks: [],
            hasCaption: false,
            inCaption: 0,
            inlineSvg: false,
          });
          return;
        }
        const diag = activeDiagram();
        if (!diag) return;
        if (diag.inCaption > 0 && BLOCK_TAGS.has(name)) diag.captionChunks.push(' ');
        if (name === 'img' && diag.img === undefined) diag.img = { ...attribs };
        else if (name === 'figcaption') {
          diag.hasCaption = true;
          diag.inCaption += 1;
        } else if (name === 'svg') {
          diag.inlineSvg = true;
        }
      },
      ontext(chunk) {
        if (templateDepth > 0) return;
        const diag = activeDiagram();
        if (diag && diag.inCaption > 0) diag.captionChunks.push(chunk);
      },
      onclosetag(rawName) {
        const name = rawName.toLowerCase();
        if (name === 'template') {
          if (templateDepth > 0) templateDepth -= 1;
          return;
        }
        if (templateDepth > 0) return;
        if (name === 'figcaption') {
          const diag = activeDiagram();
          if (diag && diag.inCaption > 0) diag.inCaption -= 1;
          return;
        }
        const diagOpen = activeDiagram();
        if (diagOpen && diagOpen.inCaption > 0 && BLOCK_TAGS.has(name)) diagOpen.captionChunks.push(' ');
        if (name === 'figure' && stack.length > 0) {
          const frame = stack.pop()!;
          if (frame.isDiagram) {
            out.push({
              html: html.slice(frame.outerStart, parser.endIndex + 1),
              img: frame.img,
              caption: frame.hasCaption ? collapse(frame.captionChunks.join('')) : undefined,
              inlineSvg: frame.inlineSvg,
            });
          }
        }
      },
    },
    { lowerCaseAttributeNames: true, recognizeSelfClosing: true },
  );
  parser.write(html);
  parser.end();
  return out;
}

/** Every non-empty `id` attribute on active HTML elements (excluding `<template>`), decoded. */
export function activeElementIds(html: string): string[] {
  const ids: string[] = [];
  let templateDepth = 0;
  const parser = new Parser(
    {
      onopentag(rawName, attribs) {
        const name = rawName.toLowerCase();
        if (name === 'template') {
          templateDepth += 1;
          return;
        }
        if (templateDepth > 0) return;
        if (typeof attribs.id === 'string' && attribs.id.length > 0) ids.push(attribs.id);
      },
      onclosetag(rawName) {
        if (rawName.toLowerCase() === 'template' && templateDepth > 0) templateDepth -= 1;
      },
    },
    { lowerCaseAttributeNames: true, recognizeSelfClosing: true },
  );
  parser.write(html);
  parser.end();
  return ids;
}

/** Visible text of every active element on the page carrying `id` (excluding `<template>`). */
export function elementsWithId(html: string, id: string): string[] {
  const out: string[] = [];
  type Capture = { tag: string; depth: number; chunks: string[] };
  const active: Capture[] = [];
  let templateDepth = 0;
  const parser = new Parser(
    {
      onopentag(rawName, attribs) {
        const name = rawName.toLowerCase();
        if (name === 'template') {
          templateDepth += 1;
          return;
        }
        if (templateDepth > 0) return;
        for (const cap of active) {
          if (BLOCK_TAGS.has(name)) cap.chunks.push(' ');
          if (cap.tag === name) cap.depth += 1;
        }
        if (attribs.id === id) {
          active.push({ tag: name, depth: 1, chunks: [] });
        }
      },
      ontext(chunk) {
        if (templateDepth > 0) return;
        for (const cap of active) cap.chunks.push(chunk);
      },
      onclosetag(rawName) {
        const name = rawName.toLowerCase();
        if (name === 'template') {
          if (templateDepth > 0) templateDepth -= 1;
          return;
        }
        if (templateDepth > 0) return;
        for (let i = active.length - 1; i >= 0; i -= 1) {
          const cap = active[i];
          if (BLOCK_TAGS.has(name)) cap.chunks.push(' ');
          if (cap.tag === name) {
            cap.depth -= 1;
            if (cap.depth === 0) {
              out.push(collapse(cap.chunks.join('')));
              active.splice(i, 1);
            }
          }
        }
      },
    },
    { lowerCaseAttributeNames: true, recognizeSelfClosing: true },
  );
  parser.write(html);
  parser.end();
  return out;
}

export const LOCAL = /^\/(?!\/)/;
export const REMOTE = /^(?:[a-z][a-z0-9+.-]*:)?\/\//i;

/** Positive allow-list of SVG elements admitted in inert static diagrams. */
export const SVG_ELEMENTS = new Set([
  'svg', 'g', 'defs', 'marker', 'path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon',
  'text', 'tspan', 'title', 'desc', 'style',
]);
const SVG_NS = 'http://www.w3.org/2000/svg';
const XML_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeXml(text: string, problems: string[]): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[A-Za-z][\w.-]*);/gi, (m, e: string) => {
    if (e[0] === '#') return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
    if (e in XML_ENTITIES) return XML_ENTITIES[e];
    problems.push(`uses the entity &${e};, which is not in the enforced subset`);
    return m;
  });
}

function cssProblems(raw: string, where: string): string[] {
  const problems: string[] = [];
  const css = `${raw}\n${raw.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, '')}`;
  if (css.includes('\\')) problems.push(`${where} contains a CSS escape, which the enforced subset does not allow`);
  if (/@import\b/i.test(css)) problems.push(`${where} imports a stylesheet`);
  if (/@font-face\b|image(?:-set)?\s*\(|cross-fade\s*\(|\bsrc\s*\(/i.test(css)) problems.push(`${where} names an external resource`);
  for (const [, target] of css.matchAll(/url\(\s*['"]?([^'")]*)/gi)) {
    if (!target.trim().startsWith('#')) problems.push(`${where} references url(${target.trim()}), which is not a fragment of this file`);
  }
  return problems;
}

/** Fail-closed XML scanner checking an SVG file against the inert positive subset. */
export function svgAssetFindings(svg: string): string[] {
  const problems: string[] = [];
  const text = svg.replace(/^\uFEFF/, '');
  let at = 0;
  let root: { name: string; xmlns: string | undefined } | undefined;
  let inStyle = false;
  let styleText = '';
  const stack: string[] = [];
  const fail = (detail: string): string[] => {
    problems.push(detail);
    return problems;
  };
  while (at < text.length) {
    const lt = text.indexOf('<', at);
    const chunk = text.slice(at, lt === -1 ? text.length : lt);
    if (inStyle) styleText += decodeXml(chunk, problems);
    else decodeXml(chunk, problems);
    if (lt === -1) break;
    if (inStyle && !/^<\/style\s*>/.test(text.slice(lt))) return fail('has markup inside <style>, which the enforced subset does not allow');
    if (text.startsWith('<!--', lt)) {
      const end = text.indexOf('-->', lt + 4);
      if (end === -1) return fail('has an unterminated comment');
      at = end + 3;
      continue;
    }
    if (text.startsWith('<?', lt)) {
      const end = text.indexOf('?>', lt + 2);
      if (end === -1) return fail('has an unterminated processing instruction');
      if (root !== undefined || !/^<\?xml\s/.test(text.slice(lt, end))) {
        problems.push('has a processing instruction other than the XML declaration');
      }
      at = end + 2;
      continue;
    }
    if (text.startsWith('<!', lt)) {
      return fail(`has a ${text.startsWith('<![CDATA[', lt) ? 'CDATA section' : 'DOCTYPE or other declaration'}, which the enforced subset does not allow`);
    }
    if (text.startsWith('</', lt)) {
      const close = /^<\/([^\s>]+)\s*>/.exec(text.slice(lt));
      if (!close) return fail('has a malformed end tag');
      if (stack.pop() !== close[1]) return fail(`closes <${close[1]}> out of order`);
      if (inStyle) problems.push(...cssProblems(styleText, 'its <style>'));
      inStyle = false;
      styleText = '';
      at = lt + close[0].length;
      continue;
    }
    const open = /^<([^\s/>]+)/.exec(text.slice(lt));
    if (!open) return fail('has a malformed start tag');
    const name = open[1];
    if (!SVG_ELEMENTS.has(name)) problems.push(`contains <${name}>, which is not in the enforced SVG subset`);
    if (stack.length === 0) {
      if (root !== undefined) problems.push(`has a second top-level element <${name}>`);
      else root = { name, xmlns: undefined };
    }
    let i = lt + open[0].length;
    let selfClosing = false;
    for (;;) {
      while (/\s/.test(text[i] ?? '')) i += 1;
      if (text.startsWith('/>', i)) {
        selfClosing = true;
        i += 2;
        break;
      }
      if (text[i] === '>') {
        i += 1;
        break;
      }
      const attrMatch = /^([^\s=/>]+)\s*=\s*(["'])/.exec(text.slice(i));
      if (!attrMatch) return fail(`<${name}> has an attribute that is not name="value" or name='value'`);
      const quote = attrMatch[2];
      const close = text.indexOf(quote, i + attrMatch[0].length);
      if (close === -1) return fail(`<${name}> has an unterminated attribute value`);
      const attrName = attrMatch[1];
      const value = decodeXml(text.slice(i + attrMatch[0].length, close), problems);
      i = close + 1;
      const lower = attrName.toLowerCase();
      if (attrName === 'xmlns') {
        if (value !== SVG_NS) problems.push(`<${name}> declares the default namespace ${value}, not SVG`);
        if (stack.length === 0 && root && root.xmlns === undefined) root.xmlns = value;
      } else if (attrName.includes(':')) {
        problems.push(`<${name}> has the namespaced attribute ${attrName}, which is not in the enforced subset`);
      } else if (lower.startsWith('on')) {
        problems.push(`has an event handler attribute ${attrName}`);
      } else if (lower === 'href' && !value.startsWith('#')) {
        problems.push(`has href="${value}", which is not a fragment of this file`);
      }
      problems.push(...cssProblems(value, `<${name} ${attrName}>`));
    }
    if (!selfClosing) {
      stack.push(name);
      inStyle = name === 'style';
    }
    at = i;
  }
  if (!root || root.name !== 'svg') problems.push('does not start with an <svg> element');
  else if (root.xmlns !== SVG_NS) problems.push('the root <svg> has no SVG namespace, so it does not load as an image');
  if (stack.length > 0) problems.push(`leaves <${stack.at(-1)}> unclosed`);
  return [...new Set(problems)];
}

/** Verify diagrams on one built HTML page (automatic structural or strict manifest mode). */
export function diagramFindings({
  where,
  html,
  expected,
  asset = () => undefined,
  machine = [],
  skip = [],
}: DiagramFindingsInput): Finding[] {
  const on = (guard: DiagramGuard): boolean => !skip.includes(guard);
  const findings: Finding[] = [];
  const add = (guard: DiagramGuard, detail: string): void => {
    findings.push({ guideline: `Diagrams (${guard})`, where, detail });
  };
  const region = authored(html);
  const figures = diagramFigures(region);

  if (on('instances')) {
    const actual = figures.map((f) => f.img?.src);
    for (const figure of figures.filter((f) => f.img === undefined)) {
      add('instances', `a Diagram figure holds no <img>${figure.inlineSvg ? ' (it inlines an <svg>)' : ''}`);
    }
    if (expected !== undefined) {
      let at = 0;
      for (const diagram of expected) {
        const found = actual.indexOf(diagram.src, at);
        if (found === -1) add('instances', `expected diagram is not on the page as an image (in this order): ${diagram.src}`);
        else {
          for (const extra of actual.slice(at, found)) if (extra !== undefined) add('instances', `unexpected diagram: ${extra}`);
          at = found + 1;
        }
      }
      for (const extra of actual.slice(at)) if (extra !== undefined) add('instances', `unexpected diagram: ${extra}`);
    }
  }

  if (on('accessibility')) {
    if (expected !== undefined) {
      for (const diagram of expected) {
        const figure = figures.find((f) => f.img?.src === diagram.src);
        if (!figure || !figure.img) continue;
        const { alt, 'aria-describedby': describedBy } = figure.img;
        if (alt === undefined || alt.trim() === '') add('accessibility', `${diagram.src} has no alt text, so it has no accessible name`);
        else if (collapse(alt) !== collapse(diagram.alt)) add('accessibility', `${diagram.src} alt is "${alt}", expected "${diagram.alt}"`);
        if (figure.caption === undefined) add('accessibility', `${diagram.src} has no <figcaption>`);
        else if (figure.caption !== collapse(diagram.caption)) add('accessibility', `${diagram.src} caption is "${figure.caption}", expected "${diagram.caption}"`);
        if (!describedBy) add('accessibility', `${diagram.src} has no aria-describedby, so it has no accessible description`);
        else {
          const targets = elementsWithId(html, describedBy);
          if (targets.length !== 1) add('accessibility', `${diagram.src} aria-describedby="${describedBy}" names ${targets.length} elements, expected exactly one`);
          else if (targets[0] !== collapse(diagram.description)) {
            add('accessibility', `${diagram.src} description is "${targets[0]}", expected "${diagram.description}"`);
          }
        }
      }
    } else {
      for (const figure of figures) {
        if (!figure.img) continue;
        const src = figure.img.src ?? '(diagram)';
        const { alt, 'aria-describedby': describedBy } = figure.img;
        if (alt === undefined || alt.trim() === '') add('accessibility', `${src} has no alt text, so it has no accessible name`);
        if (figure.caption === undefined || figure.caption === '') add('accessibility', `${src} has no <figcaption>`);
        if (!describedBy) add('accessibility', `${src} has no aria-describedby, so it has no accessible description`);
        else {
          const targets = elementsWithId(html, describedBy);
          if (targets.length !== 1) add('accessibility', `${src} aria-describedby="${describedBy}" names ${targets.length} elements, expected exactly one`);
          else if (targets[0] === '') add('accessibility', `${src} aria-describedby="${describedBy}" element is empty`);
        }
      }
    }
  }

  if (on('inline') || on('unrendered')) {
    let inline = 0;
    let mermaidBlocks = 0;
    let templateDepth = 0;
    const parser = new Parser(
      {
        onopentag(rawName, attribs) {
          const name = rawName.toLowerCase();
          if (name === 'template') {
            templateDepth += 1;
            return;
          }
          if (templateDepth > 0) return;
          if (name === 'svg') inline += 1;
          const classes = (attribs.class ?? '').trim().split(/\s+/);
          if (attribs['data-language'] === 'mermaid' || classes.includes('language-mermaid')) mermaidBlocks += 1;
        },
        onclosetag(rawName) {
          if (rawName.toLowerCase() === 'template' && templateDepth > 0) templateDepth -= 1;
        },
      },
      { lowerCaseAttributeNames: true, recognizeSelfClosing: true },
    );
    parser.write(region);
    parser.end();
    if (on('inline') && inline > 0) {
      add('inline', `${inline} inline <svg> element(s) in authored content — deliver a diagram or an SVG image as an <img> of its file`);
    }
    if (on('unrendered') && mermaidBlocks > 0) {
      add('unrendered', `${mermaidBlocks} Mermaid code block(s) published as code — generate the SVG and place it with <Diagram>`);
    }
  }

  if (on('assets')) {
    const srcs = new Set<string>();
    for (const figure of figures) {
      if (!figure.img) continue;
      const src = figure.img.src?.trim();
      if (!src) {
        add('assets', 'a Diagram <img> has no usable src');
        continue;
      }
      srcs.add(src);
    }
    for (const src of srcs) {
      if (REMOTE.test(src) || !LOCAL.test(src)) {
        add('assets', `${src} is not a site-root path on this site`);
        continue;
      }
      const text = asset(decodeURIComponent(src.split(/[?#]/)[0]));
      if (text === undefined) add('assets', `${src} was not emitted`);
      else for (const problem of svgAssetFindings(text)) add('assets', `${src} ${problem}`);
    }
  }

  const hasDiagrams = expected !== undefined ? expected.length > 0 : figures.length > 0;
  if (on('scripts') && hasDiagrams) {
    for (const openTag of disallowedClientScripts(html)) {
      add('scripts', `runs a client script, but diagrams are static images: ${openTag}`);
    }
  }

  if (on('sources')) {
    for (const { where: surface, text, must } of machine) {
      for (const needle of must) if (!collapse(text).includes(collapse(needle))) add('sources', `${surface} does not keep ${JSON.stringify(needle)}`);
    }
  }
  return findings;
}

// --- Typst figures ----------------------------------------------------------

export const FIGURE_KINDS = ['fletcher', 'diagraph', 'cetz-plot', 'cetz'] as const;
export const OFFLINE_PROXY = 'http://127.0.0.1:9';
export const TYPST_FLAGS = [
  '--root', 'figures',
  '--ignore-system-fonts',
  '--font-path', 'figures/fonts',
  '--package-path', 'figures/packages',
  '--package-cache-path', 'figures/packages',
  '--format', 'svg',
] as const;
export const THEME = 'figures/theme.typ';
export const PACKAGED_NORMALIZER_ID = '@maquinista-dev/manifold/tools/flatten-svg';
export const NORMALIZER = 'scripts/flatten-svg.mjs';

/** Exact path on disk of the executing packaged normalizer module. */
export function packagedNormalizerPath(): string {
  return fileURLToPath(new URL('./flatten-svg.js', import.meta.url));
}

/** Raw bytes of the executing packaged normalizer module (`dist/tools/flatten-svg.js`). */
export function packagedNormalizerBytes(): Buffer {
  return readFileSync(packagedNormalizerPath());
}

export type TypstProvenanceInput = {
  readonly spec?: {
    readonly figures?: readonly {
      readonly name: string;
      readonly kind: string;
      readonly source: string;
      readonly output: string;
    }[];
  };
  readonly lock: {
    readonly typst?: {
      readonly version?: string;
      readonly platforms?: Record<string, { readonly binarySha256?: string }>;
    };
    readonly packages?: readonly { readonly namespace: string; readonly name: string; readonly version: string; readonly treeSha256: string }[];
    readonly fonts?: readonly { readonly file: string; readonly sha256: string }[];
  };
  readonly provenance?: {
    readonly generator?: {
      readonly name?: string;
      readonly version?: string;
      readonly platform?: string;
      readonly binarySha256?: string;
      readonly flags?: readonly string[];
      readonly offline?: string;
    };
    readonly packages?: readonly { readonly id: string; readonly treeSha256: string }[];
    readonly fonts?: readonly { readonly file: string; readonly sha256: string }[];
    readonly theme?: { readonly path?: string; readonly sha256?: string };
    readonly normalizer?: { readonly id?: string; readonly path?: string; readonly sha256?: string };
    readonly figures?: readonly {
      readonly name: string;
      readonly kind: string;
      readonly source: string;
      readonly sourceSha256: string;
      readonly inputs?: readonly { readonly path: string; readonly sha256: string }[];
      readonly output: string;
      readonly outputSha256: string;
    }[];
  };
  readonly read?: (path: string) => Uint8Array | string | undefined;
  readonly emitted?: (path: string) => Uint8Array | string | undefined;
  /**
   * Optional local normalizer path (legacy compatibility). When omitted,
   * binds provenance directly to the executing packaged normalizer module
   * (`PACKAGED_NORMALIZER_ID` + `packagedNormalizerBytes()`).
   */
  readonly normalizerPath?: string;
  /** Override executing packaged normalizer bytes (for unit/mutation tests). */
  readonly normalizerBytes?: Uint8Array | string;
};

/**
 * Verify `diagrams/provenance.json`'s `typst` section against `figures/figures.json`,
 * `figures/lock.json`, local sources/theme/outputs, and the actual executing
 * normalizer (packaged `dist/tools/flatten-svg.js` by default).
 */
export function typstProvenanceFindings({
  spec,
  lock,
  provenance,
  read = () => undefined,
  emitted = () => undefined,
  normalizerPath,
  normalizerBytes,
}: TypstProvenanceInput): Finding[] {
  const findings: Finding[] = [];
  const add = (where: string, detail: string): void => {
    findings.push({ guideline: 'Diagrams (provenance)', where, detail });
  };
  const stale = 'changed since the figures were built (stale provenance) — run manifold figures build (or pnpm run figures:build)';
  const figures = spec?.figures ?? [];
  if (figures.length === 0) {
    add('figures/figures.json', 'is missing or lists no figures');
    if (provenance === undefined) {
      add('diagrams/provenance.json', 'has no typst section — run manifold figures build (or pnpm run figures:build)');
    }
    return findings;
  }
  if (provenance === undefined) {
    add('diagrams/provenance.json', 'has no typst section — run manifold figures build (or pnpm run figures:build)');
    return findings;
  }
  const { generator = {} } = provenance;
  if (generator.name !== 'typst' || generator.version !== lock.typst?.version) {
    add('diagrams/provenance.json', `records typst ${generator.version}, figures/lock.json locks ${lock.typst?.version}: the Typst version ${stale}`);
  }
  const platform = generator.platform ? lock.typst?.platforms?.[generator.platform] : undefined;
  if (!platform) {
    add('diagrams/provenance.json', `records the platform ${generator.platform}, which figures/lock.json does not lock`);
  } else if (generator.binarySha256 !== platform.binarySha256) {
    add('diagrams/provenance.json', `records a Typst binary (${generator.binarySha256}) that is not the locked ${generator.platform} binary`);
  }
  if (canonicalJson(generator.flags) !== canonicalJson(TYPST_FLAGS)) {
    add('diagrams/provenance.json', `records the compile flags ${JSON.stringify(generator.flags)}, the recipe requires ${JSON.stringify(TYPST_FLAGS)}`);
  }
  if (generator.offline !== OFFLINE_PROXY) add('diagrams/provenance.json', 'does not record an offline compile');

  const lockedPackages = (lock.packages ?? []).map((p) => ({ id: `@${p.namespace}/${p.name}:${p.version}`, treeSha256: p.treeSha256 }));
  if (canonicalJson(provenance.packages) !== canonicalJson(lockedPackages)) add('figures/lock.json', `the vendored packages ${stale}`);
  const lockedFonts = (lock.fonts ?? []).map((f) => ({ file: f.file, sha256: f.sha256 }));
  if (canonicalJson(provenance.fonts) !== canonicalJson(lockedFonts)) add('figures/lock.json', `the fonts ${stale}`);

  const themeBytes = read(THEME);
  if (themeBytes === undefined) add(THEME, 'is missing');
  else if (provenance.theme?.path !== THEME || provenance.theme?.sha256 !== sha256(themeBytes)) add(THEME, `the theme ${stale}`);

  if (normalizerPath !== undefined) {
    const bytes = read(normalizerPath);
    if (bytes === undefined) add(normalizerPath, 'is missing');
    else if (provenance.normalizer?.path !== normalizerPath || provenance.normalizer?.sha256 !== sha256(bytes)) {
      add(normalizerPath, `the normalizer ${stale}`);
    }
  } else {
    const bytes = normalizerBytes ?? packagedNormalizerBytes();
    const expectedSha = sha256(bytes);
    if (provenance.normalizer?.id !== PACKAGED_NORMALIZER_ID || provenance.normalizer?.sha256 !== expectedSha) {
      add(PACKAGED_NORMALIZER_ID, `the normalizer ${stale}`);
    }
  }

  const recorded = new Map((provenance.figures ?? []).map((f) => [f.name, f]));
  for (const name of recorded.keys()) {
    if (!figures.some((f) => f.name === name)) add('diagrams/provenance.json', `records the figure ${name}, which figures/figures.json does not list`);
  }
  for (const f of figures) {
    const entry = recorded.get(f.name);
    if (!entry) {
      add(f.name, 'has no provenance — run manifold figures build (or pnpm run figures:build)');
      continue;
    }
    for (const field of ['kind', 'source', 'output'] as const) {
      if (entry[field] !== f[field]) add(f.name, `provenance ${field} is ${entry[field]}, figures/figures.json says ${f[field]}`);
    }
    const source = read(f.source);
    if (source === undefined) add(f.name, `source ${f.source} is missing`);
    else if (sha256(source) !== entry.sourceSha256) add(f.name, `source ${f.source} ${stale}`);
    if (!Array.isArray(entry.inputs) || !entry.inputs.some((i) => i.path === f.source)) {
      add(f.name, 'provenance records no read inputs — run manifold figures build (or pnpm run figures:build)');
    } else {
      for (const input of entry.inputs) {
        const bytes = read(input.path);
        if (bytes === undefined) add(f.name, `input ${input.path} is missing`);
        else if (sha256(bytes) !== input.sha256) add(f.name, `input ${input.path} ${stale}`);
      }
    }
    const output = read(f.output);
    if (output === undefined) add(f.name, `output ${f.output} is missing`);
    else if (sha256(output) !== entry.outputSha256) add(f.name, `output ${f.output} is not the built file (its SHA-256 differs from the provenance)`);
    const built = emitted(f.output.replace(/^public\//, ''));
    if (built === undefined) add(f.name, `${f.output} was not emitted by the build`);
    else if (sha256(built) !== entry.outputSha256) add(f.name, `the built ${f.output.replace(/^public\//, '')} is not the generated file`);
  }
  return findings;
}
