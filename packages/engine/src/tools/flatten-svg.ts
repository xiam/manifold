/**
 * Flatten a Typst SVG into the inert subset accepted by `svgAssetFindings`.
 *
 * Fixed structural rewrite (not a sanitiser): rewrites known Typst SVG
 * constructs (`<symbol>` + `<use>`, embedded base64 SVG `<image>`, exact-box
 * `<clipPath>`, `xmlns:xlink` / `xmlns:h5`) and throws `FlattenError` on
 * anything outside its rewrite table. Zero external dependencies.
 */

export class FlattenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FlattenError';
  }
}

function fail(message: string): never {
  throw new FlattenError(message);
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';
const H5_NS = 'http://www.w3.org/1999/xhtml';

/** The class every glyph group carries, so visual/structural controls can count them. */
export const GLYPH_CLASS = 'typst-glyph';

/** Elements copied through unchanged (their attributes are still checked). */
const PASS = new Set(['svg', 'g', 'defs', 'path', 'title', 'desc', 'ellipse', 'circle', 'rect', 'line', 'polyline', 'polygon']);

/** Attributes of `<use>` that move to the glyph group. Anything else on `<use>` is refused. */
const USE_PRESENTATION = new Set(['fill', 'fill-rule', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity', 'opacity']);

export type XmlElementNode = {
  type: 'element';
  name: string;
  attrs: [string, string][];
  children: XmlNode[];
  selfClosing: boolean;
};

export type XmlTextNode = { type: 'text'; raw: string };
export type XmlCommentNode = { type: 'comment'; raw: string };
export type XmlNode = XmlElementNode | XmlTextNode | XmlCommentNode;

export type XmlPrologItem =
  | { type: 'comment'; raw: string }
  | { type: 'declaration'; raw: string }
  | { type: 'doctype'; raw: string };

export type FlattenScopeReport = { glyphUses: number; glyphGroups: number };
export type FlattenImageReport = { x: string; y: string; width: string; height: string; viewBox: string };
export type FlattenReport = { scopes: FlattenScopeReport[]; images: FlattenImageReport[] };

const XML_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** Decode character references and the five predefined entities; refuse any other entity. */
export function decodeXml(text: string): string {
  return text.replace(/&([^;&\s]*);?/g, (match, body: string) => {
    if (!match.endsWith(';')) fail(`has a bare "&" (${JSON.stringify(match.slice(0, 12))}), which is not well-formed XML`);
    if (/^#x[0-9a-f]+$/i.test(body)) return String.fromCodePoint(parseInt(body.slice(2), 16));
    if (/^#\d+$/.test(body)) return String.fromCodePoint(Number(body.slice(1)));
    if (body in XML_ENTITIES) return XML_ENTITIES[body];
    return fail(`uses the entity &${body};, which the flattener does not know`);
  });
}

const escapeAttr = (value: string): string => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

/** Parse an SVG document into `{ prolog, root }`. */
export function parseXml(source: string): { prolog: XmlPrologItem[]; root: XmlElementNode } {
  const text = source.replace(/^\uFEFF/, '');
  let at = 0;
  const prolog: XmlPrologItem[] = [];
  const stack: XmlElementNode[] = [];
  let root: XmlElementNode | undefined;

  const readTag = (): XmlElementNode => {
    const open = /^<([A-Za-z_][\w.:-]*)/.exec(text.slice(at));
    if (!open) fail(`has a malformed start tag at offset ${at}`);
    const node: XmlElementNode = { type: 'element', name: open[1], attrs: [], children: [], selfClosing: false };
    let i = at + open[0].length;
    for (;;) {
      const space = /^\s*/.exec(text.slice(i))![0].length;
      i += space;
      if (text.startsWith('/>', i)) {
        node.selfClosing = true;
        i += 2;
        break;
      }
      if (text[i] === '>') {
        i += 1;
        break;
      }
      if (space === 0 && node.attrs.length > 0) fail(`<${node.name}> has attributes without whitespace between them`);
      const attrMatch = /^([A-Za-z_][\w.:-]*)\s*=\s*"/.exec(text.slice(i));
      if (!attrMatch) fail(`<${node.name}> has an attribute that is not name="value"`);
      const close = text.indexOf('"', i + attrMatch[0].length);
      if (close === -1) fail(`<${node.name}> has an unterminated attribute value`);
      const raw = text.slice(i + attrMatch[0].length, close);
      if (raw.includes('<')) fail(`<${node.name} ${attrMatch[1]}> contains "<"`);
      decodeXml(raw);
      if (node.attrs.some(([name]) => name === attrMatch[1])) fail(`<${node.name}> repeats the attribute ${attrMatch[1]}`);
      node.attrs.push([attrMatch[1], raw]);
      i = close + 1;
    }
    at = i;
    return node;
  };

  while (at < text.length) {
    const lt = text.indexOf('<', at);
    const chunk = text.slice(at, lt === -1 ? text.length : lt);
    if (chunk !== '') {
      if (stack.length === 0) {
        if (chunk.trim() !== '') fail('has text outside the root element');
      } else {
        decodeXml(chunk);
        stack.at(-1)!.children.push({ type: 'text', raw: chunk });
      }
    }
    if (lt === -1) break;
    at = lt;
    if (text.startsWith('<!--', at)) {
      const end = text.indexOf('-->', at + 4);
      if (end === -1) fail('has an unterminated comment');
      const raw = text.slice(at, end + 3);
      if (raw.slice(4, -3).includes('--')) fail('has a comment containing "--"');
      if (stack.length === 0) prolog.push({ type: 'comment', raw });
      else stack.at(-1)!.children.push({ type: 'comment', raw });
      at = end + 3;
      continue;
    }
    if (text.startsWith('<?', at)) {
      const end = text.indexOf('?>', at + 2);
      if (end === -1) fail('has an unterminated processing instruction');
      if (root !== undefined || stack.length > 0 || !/^<\?xml\s/.test(text.slice(at, end))) {
        fail('has a processing instruction other than the leading XML declaration');
      }
      prolog.push({ type: 'declaration', raw: text.slice(at, end + 2) });
      at = end + 2;
      continue;
    }
    if (text.startsWith('<!DOCTYPE', at)) {
      const end = text.indexOf('>', at);
      if (end === -1) fail('has an unterminated DOCTYPE');
      const raw = text.slice(at, end + 1);
      if (raw.includes('[')) fail('has a DOCTYPE with an internal subset (entity declarations)');
      if (root !== undefined || stack.length > 0) fail('has a DOCTYPE after the root element');
      prolog.push({ type: 'doctype', raw });
      at = end + 1;
      continue;
    }
    if (text.startsWith('<!', at)) {
      fail(`has a ${text.startsWith('<![CDATA[', at) ? 'CDATA section' : 'markup declaration'}, which the flattener does not know`);
    }
    if (text.startsWith('</', at)) {
      const close = /^<\/([A-Za-z_][\w.:-]*)\s*>/.exec(text.slice(at));
      if (!close) fail('has a malformed end tag');
      const open = stack.pop();
      if (open?.name !== close[1]) fail(`closes <${close[1]}> out of order`);
      at += close[0].length;
      continue;
    }
    const node = readTag();
    if (stack.length === 0) {
      if (root !== undefined) fail(`has a second top-level element <${node.name}>`);
      root = node;
    } else {
      stack.at(-1)!.children.push(node);
    }
    if (!node.selfClosing) stack.push(node);
  }
  if (stack.length > 0) fail(`leaves <${stack.at(-1)!.name}> unclosed`);
  if (!root) fail('has no root element');
  return { prolog, root };
}

/** One attribute's decoded value, or `undefined`. */
export const attr = (node: XmlElementNode, name: string): string | undefined => {
  const found = node.attrs.find(([n]) => n === name);
  return found === undefined ? undefined : decodeXml(found[1]);
};

/** Serialize an element tree back to XML text. */
export function serialize(node: XmlNode): string {
  if (node.type === 'text' || node.type === 'comment') return node.raw;
  const attrs = node.attrs.map(([name, raw]) => ` ${name}="${raw}"`).join('');
  if (node.children.length === 0 && node.selfClosing) return `<${node.name}${attrs}/>`;
  return `<${node.name}${attrs}>${node.children.map(serialize).join('')}</${node.name}>`;
}

const element = (name: string, attrs: [string, string | number | undefined][], children: XmlNode[] = []): XmlElementNode => ({
  type: 'element',
  name,
  attrs: attrs.filter((pair): pair is [string, string | number] => pair[1] !== undefined).map(([n, value]) => [n, escapeAttr(String(value))]),
  children,
  selfClosing: children.length === 0,
});

/** Every element below `node`, depth first, with its ancestors. */
export function* walk(
  node: XmlElementNode,
  ancestors: XmlElementNode[] = [],
): Generator<{ node: XmlElementNode; ancestors: XmlElementNode[] }> {
  for (const child of node.children) {
    if (child.type !== 'element') continue;
    yield { node: child, ancestors };
    yield* walk(child, [...ancestors, child]);
  }
}

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
const parseNumber = (value: string | undefined, what: string): number => {
  if (value === undefined) return 0;
  if (!NUMBER.test(value.trim())) fail(`${what} is ${JSON.stringify(value)}, not a plain number`);
  return Number(value);
};

type Box = { x: number; y: number; width: number; height: number };

function clipRectangle(clipPath: XmlElementNode): Box | undefined {
  const shapes = clipPath.children.filter((c): c is XmlElementNode => c.type === 'element');
  if (shapes.length !== 1 || shapes[0].name !== 'path' || shapes[0].attrs.some(([n]) => n !== 'd')) return undefined;
  const d = (attr(shapes[0], 'd') ?? '').trim();
  const m =
    /^M\s*(\S+)\s+(\S+)\s*h\s*(\S+)\s*v\s*(\S+)\s*h\s*(\S+)\s*v\s*(\S+)\s*Z$/.exec(d) ??
    /^M\s*(\S+)\s+(\S+)\s*h\s*(\S+)\s*v\s*(\S+)\s*h\s*(\S+)\s*Z$/.exec(d);
  if (!m) return undefined;
  const [x, y, w, h, back] = m.slice(1, 6).map((v) => Number(v));
  if ([x, y, w, h, back].some((v) => !Number.isFinite(v)) || back !== -w || (m[6] !== undefined && Number(m[6]) !== -h)) {
    return undefined;
  }
  return { x, y, width: w, height: h };
}

const sameBox = (a: Box, b: Box): boolean =>
  (['x', 'y', 'width', 'height'] as const).every((k) => Math.abs(a[k] - b[k]) <= 0.01);

const TRANSFORM = /^\s*(?:(?:matrix|translate|scale|rotate)\s*\(\s*[-+0-9.eE]+(?:[\s,]+[-+0-9.eE]+)*\s*\)\s*)+$/;

function checkAttributes(node: XmlElementNode, { clipPath = false } = {}): void {
  for (const [name] of node.attrs) {
    const value = attr(node, name) ?? '';
    if (name === 'clip-path' && !clipPath) fail(`<${node.name}> has clip-path="${value}" where the flattener does not resolve one`);
    if (name.includes(':')) fail(`<${node.name}> has the namespaced attribute ${name}, which the flattener does not know`);
    if (/^on/i.test(name)) fail(`<${node.name}> has the event handler ${name}`);
    if (name === 'href') fail(`<${node.name}> has href="${value}"`);
    if (name === 'style') fail(`<${node.name}> has a style attribute, which the flattener does not know`);
    if (name !== 'clip-path' && /url\s*\(/i.test(value)) fail(`<${node.name} ${name}> references ${value}`);
    if (name === 'transform') {
      if (!TRANSFORM.test(value)) fail(`<${node.name} transform="${value}"> is not a list of matrix/translate/scale/rotate with numbers`);
    } else if (name !== 'clip-path' && /[\\(@]|\/\*/.test(value)) {
      fail(`<${node.name} ${name}="${value}"> holds CSS syntax (an escape, comment, at-rule or function), which the flattener does not know`);
    }
    if (['mask', 'filter', 'marker-start', 'marker-mid', 'marker-end'].includes(name)) {
      fail(`<${node.name}> has ${name}, which the flattener does not know`);
    }
  }
}

function assertLeaf(node: XmlElementNode, where: string): void {
  for (const child of node.children) {
    if (child.type === 'element') fail(`${where} holds <${child.name}>, which the flattener would discard`);
    if (child.type === 'text' && child.raw.trim() !== '') fail(`${where} holds text, which the flattener would discard`);
  }
}

const DATA_SVG = 'data:image/svg+xml;base64,';

function decodeImage(href: string): string {
  if (!href.startsWith('data:')) fail(`has an <image> that references ${JSON.stringify(href.slice(0, 60))}, not an embedded SVG`);
  if (!href.startsWith(DATA_SVG)) {
    fail(`has an <image> with a ${JSON.stringify(href.slice(5, href.indexOf(',')))} data URL; only base64 SVG is flattened`);
  }
  const payload = href.slice(DATA_SVG.length);
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(payload)) fail('has an <image> whose data URL is not plain base64');
  return Buffer.from(payload, 'base64').toString('utf8');
}

function flattenTree(root: XmlElementNode, { depth, report }: { depth: number; report: FlattenReport }): FlattenScopeReport {
  const scope: FlattenScopeReport = { glyphUses: 0, glyphGroups: 0 };
  report.scopes.push(scope);

  for (const [name] of root.attrs) {
    const value = attr(root, name);
    if (name === 'xmlns' && value !== SVG_NS) fail(`declares the default namespace ${value}, not SVG`);
    if (name.startsWith('xmlns:')) {
      const known: Record<string, string> = { 'xmlns:xlink': XLINK_NS, 'xmlns:h5': H5_NS };
      if (known[name] !== value) fail(`declares the namespace ${name}="${value}", which the flattener does not know`);
    }
  }
  root.attrs = root.attrs.filter(([name]) => !name.startsWith('xmlns:'));

  const symbols = new Map<string, { node: XmlElementNode; uses: number }>();
  const clipPaths = new Map<string, { node: XmlElementNode; uses: number }>();
  for (const { node, ancestors } of walk(root)) {
    if (node.name === 'symbol' || node.name === 'clipPath') {
      const id = attr(node, 'id');
      if (!id) fail(`has a <${node.name}> without an id`);
      if (symbols.has(id) || clipPaths.has(id)) fail(`has two definitions with the id ${id}`);
      if (!ancestors.length || ancestors.at(-1)!.name !== 'defs') fail(`has a <${node.name} id="${id}"> outside <defs>`);
      (node.name === 'symbol' ? symbols : clipPaths).set(id, { node, uses: 0 });
    }
  }
  for (const [id, { node }] of symbols) {
    for (const [name] of node.attrs) {
      if (!['id', 'overflow'].includes(name)) fail(`has <symbol id="${id}"> with the attribute ${name}, which the flattener does not know`);
    }
    if (attr(node, 'overflow') !== 'visible') fail(`has <symbol id="${id}"> that clips its content (overflow is not "visible")`);
    for (const child of node.children) {
      if (child.type === 'element' && child.name !== 'path') fail(`has <symbol id="${id}"> holding <${child.name}>; a glyph symbol holds paths only`);
      if (child.type === 'text' && child.raw.trim() !== '') fail(`has <symbol id="${id}"> holding text`);
      if (child.type === 'element') {
        checkAttributes(child);
        assertLeaf(child, `<symbol id="${id}">'s <path>`);
      }
    }
  }
  for (const [id, { node }] of clipPaths) {
    for (const child of node.children) {
      if (child.type === 'text' && child.raw.trim() !== '') fail(`has <clipPath id="${id}"> holding text`);
      if (child.type === 'element') {
        checkAttributes(child);
        assertLeaf(child, `<clipPath id="${id}">'s <${child.name}>`);
      }
    }
  }

  const rewrite = (node: XmlElementNode): void => {
    const out: XmlNode[] = [];
    for (const child of node.children) {
      if (child.type !== 'element') {
        out.push(child);
        continue;
      }
      out.push(...rewriteElement(child));
    }
    node.children = out;
  };

  const rewriteElement = (node: XmlElementNode): XmlElementNode[] => {
    const { name } = node;
    if (name === 'defs') {
      checkAttributes(node);
      for (const [attrName] of node.attrs) if (attrName !== 'id') fail(`<defs> has the attribute ${attrName}, which the flattener does not know`);
      node.children = node.children.filter((c) => !(c.type === 'element' && (c.name === 'symbol' || c.name === 'clipPath')));
      rewrite(node);
      return node.children.some((c) => c.type === 'element' || (c.type === 'text' && c.raw.trim() !== '')) ? [node] : [];
    }
    if (name === 'use') return [glyph(node)];
    if (name === 'image') return [nested(node)];
    if (name === 'symbol' || name === 'clipPath') fail(`has a <${name}> outside the places Typst writes one`);
    if (!PASS.has(name)) fail(`contains <${name}>, which the flattener does not know`);
    if (name === 'svg' && node !== root) fail('contains a nested <svg> the flattener did not create');
    checkAttributes(node, { clipPath: true });
    const clip = attr(node, 'clip-path');
    if (clip !== undefined) dropClip(node, clip);
    rewrite(node);
    return [node];
  };

  const glyph = (use: XmlElementNode): XmlElementNode => {
    if (attr(use, 'xlink:href') !== undefined && attr(use, 'href') !== undefined) {
      fail('has a <use> with both href and xlink:href; the reference must be unambiguous');
    }
    const href = attr(use, 'xlink:href') ?? attr(use, 'href');
    if (href === undefined || !href.startsWith('#')) fail(`has a <use> that references ${JSON.stringify(href)}, not a glyph in this file`);
    const id = href.slice(1);
    const symbol = symbols.get(id);
    if (!symbol) fail(`has a <use> of #${id}, which is not a <symbol> in this document`);
    symbol.uses += 1;
    const moved: [string, string][] = [];
    let transform: string | undefined;
    for (const [name] of use.attrs) {
      const value = attr(use, name) ?? '';
      if (name === 'xlink:href' || name === 'href' || name === 'x' || name === 'y') continue;
      if (name === 'transform') transform = value;
      else if (USE_PRESENTATION.has(name)) moved.push([name, value]);
      else fail(`has <use xlink:href="#${id}"> with the attribute ${name}, which the flattener does not know`);
      if (/url\s*\(/i.test(value)) fail(`has <use xlink:href="#${id}"> whose ${name} references ${value}`);
    }
    assertLeaf(use, `<use xlink:href="#${id}">`);
    const x = parseNumber(attr(use, 'x'), '<use> x');
    const y = parseNumber(attr(use, 'y'), '<use> y');
    const translate = `translate(${x} ${y})`;
    scope.glyphUses += 1;
    scope.glyphGroups += 1;
    const paths: XmlElementNode[] = symbol.node.children
      .filter((c): c is XmlElementNode => c.type === 'element')
      .map((p) => ({ ...p, attrs: [...p.attrs], children: [], selfClosing: true }));
    return element('g', [['class', GLYPH_CLASS], ['transform', transform ? `${transform} ${translate}` : translate], ...moved], paths);
  };

  const dropClip = (node: XmlElementNode, value: string): void => {
    const ref = /^url\(#([^)]+)\)$/.exec(value.trim());
    if (!ref) fail(`<${node.name}> has clip-path="${value}", which is not a reference to a clip path in this file`);
    const clipPath = clipPaths.get(ref[1]);
    if (!clipPath) fail(`<${node.name}> clips to #${ref[1]}, which is not a <clipPath> in this document`);
    if (clipPath.uses > 0) fail(`clip path #${ref[1]} is used more than once`);
    clipPath.uses += 1;
    for (const [name] of clipPath.node.attrs) {
      if (name !== 'id') fail(`clip path #${ref[1]} has the attribute ${name}, which the flattener does not know`);
    }
    const rect = clipRectangle(clipPath.node);
    if (!rect) fail(`clip path #${ref[1]} is not a single rectangle`);
    const images = [...walk(node)].filter(({ node: n }) => n.name === 'image');
    if (images.length !== 1) fail(`clip path #${ref[1]} clips ${images.length} images; only a clip around exactly one diagraph image is dropped`);
    const between = images[0].ancestors.slice(images[0].ancestors.indexOf(node) + 1);
    if (between.some((g) => attr(g, 'transform') !== undefined) || attr(images[0].node, 'transform') !== undefined) {
      fail(`clip path #${ref[1]} and its image are in different coordinates (a transform lies between them)`);
    }
    const image = images[0].node;
    const box: Box = {
      x: parseNumber(attr(image, 'x'), 'image x'),
      y: parseNumber(attr(image, 'y'), 'image y'),
      width: parseNumber(attr(image, 'width'), 'image width'),
      height: parseNumber(attr(image, 'height'), 'image height'),
    };
    if (!sameBox(rect, box)) fail(`clip path #${ref[1]} (${JSON.stringify(rect)}) is not the box of the image it clips (${JSON.stringify(box)})`);
    node.attrs = node.attrs.filter(([name]) => name !== 'clip-path');
  };

  const nested = (image: XmlElementNode): XmlElementNode => {
    const allowed = new Set(['xlink:href', 'href', 'x', 'y', 'width', 'height', 'preserveAspectRatio']);
    for (const [name] of image.attrs) if (!allowed.has(name)) fail(`has an <image> with the attribute ${name}, which the flattener does not know`);
    if (image.children.some((c) => c.type === 'element')) fail('has an <image> with child elements');
    if (attr(image, 'xlink:href') !== undefined && attr(image, 'href') !== undefined) {
      fail('has an <image> with both href and xlink:href; the reference must be unambiguous');
    }
    const href = attr(image, 'xlink:href') ?? attr(image, 'href');
    if (href === undefined) fail('has an <image> without a reference');
    if (attr(image, 'preserveAspectRatio') !== 'none') {
      fail(`has an <image> with preserveAspectRatio="${attr(image, 'preserveAspectRatio')}"; only "none" maps onto a nested viewport`);
    }
    const width = attr(image, 'width');
    const height = attr(image, 'height');
    if (width === undefined || height === undefined) fail('has an <image> without a width and a height');
    for (const [what, v] of [
      ['x', attr(image, 'x')],
      ['y', attr(image, 'y')],
      ['width', width],
      ['height', height],
    ] as const) {
      parseNumber(v, `image ${what}`);
    }
    if (depth >= 4) fail('nests embedded SVG images more than four deep');
    const body = parseXml(decodeImage(href));
    const inner = body.root;
    if (inner.name !== 'svg') fail(`has an embedded image whose root is <${inner.name}>, not <svg>`);
    const viewBox = attr(inner, 'viewBox');
    if (viewBox === undefined) fail('has an embedded SVG without a viewBox');
    const vb = viewBox.trim().split(/[\s,]+/);
    if (vb.length !== 4 || vb.some((v) => !NUMBER.test(v))) fail(`has an embedded SVG whose viewBox ${JSON.stringify(viewBox)} is not four numbers`);
    for (const [name] of inner.attrs) {
      if (!['width', 'height', 'viewBox', 'xmlns', 'xmlns:xlink', 'version', 'preserveAspectRatio'].includes(name)) {
        fail(`has an embedded <svg> with the attribute ${name}, which the flattener does not know`);
      }
    }
    const innerAspect = attr(inner, 'preserveAspectRatio');
    if (innerAspect !== undefined && innerAspect !== 'none') fail(`has an embedded <svg> with preserveAspectRatio="${innerAspect}"`);
    const imageEntry: FlattenImageReport = { x: attr(image, 'x') ?? '0', y: attr(image, 'y') ?? '0', width, height, viewBox };
    report.images.push(imageEntry);
    inner.attrs = inner.attrs.filter(([name]) => name === 'xmlns' || name.startsWith('xmlns:'));
    flattenTree(inner, { depth: depth + 1, report });
    return element(
      'svg',
      [
        ['x', imageEntry.x],
        ['y', imageEntry.y],
        ['width', width],
        ['height', height],
        ['viewBox', viewBox],
        ['preserveAspectRatio', 'none'],
      ],
      inner.children,
    );
  };

  checkAttributes({ ...root, attrs: root.attrs.filter(([name]) => name !== 'xmlns') });
  rewrite(root);

  for (const [id, { uses }] of clipPaths) if (uses === 0) fail(`has the clip path #${id}, which nothing the flattener dropped referenced`);
  for (const [id, { uses }] of symbols) if (uses === 0) fail(`defines the glyph #${id}, which nothing uses; the flattener would discard it`);
  return scope;
}

/** Flatten one Typst SVG document into the inert subset accepted by `svgAssetFindings`. */
export function flattenSvg(source: string): { svg: string; report: FlattenReport } {
  const { prolog, root } = parseXml(source);
  for (const item of prolog) if (item.type === 'doctype') fail('has a DOCTYPE at the top level');
  if (root.name !== 'svg') fail(`has the root <${root.name}>, not <svg>`);
  if (attr(root, 'xmlns') !== SVG_NS) fail('has a root <svg> without the SVG namespace');
  const report: FlattenReport = { scopes: [], images: [] };
  flattenTree(root, { depth: 0, report });
  return { svg: `${serialize(root)}\n`, report };
}
