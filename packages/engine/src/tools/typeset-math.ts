/**
 * Build-time mathematics verification for static Astro documentation sites.
 *
 * Supports two modes:
 * - **Automatic structural mode** (`expected` omitted): whenever a page holds
 *   KaTeX formulas, `language-math` blocks, `katex-error`, or `requireMath` is
 *   set, verifies zero untypeset `language-math` nodes, every formula has both
 *   MathML + KaTeX HTML, zero `katex-error`, a local KaTeX stylesheet, locally
 *   emitted KaTeX fonts (no remote URLs), and zero client `<script>` tags.
 * - **Strict manifest mode** (`expected` provided as an array): additionally
 *   verifies exact ordered formulas, positive literal controls, and authored
 *   TeX preservation in raw sources / `llms-full.txt`.
 */
import { Parser } from 'htmlparser2';
import type { Finding } from '../verify.js';
import { disallowedClientScripts } from './scripts.js';

export const MATH_GUARDS = ['instances', 'errors', 'literals', 'stylesheet', 'fonts', 'scripts', 'sources'] as const;
export type MathGuard = (typeof MATH_GUARDS)[number];

export type ExpectedFormula = { readonly tex: string; readonly display?: boolean };
export type MathLiteralControl = { readonly text: string; readonly code?: undefined } | { readonly code: string; readonly text?: undefined };
export type MathSourceSurface = { readonly where: string; readonly text: string };

export type TypesetFormula = {
  readonly tex: string | undefined;
  readonly display: boolean | undefined;
  readonly mathml: boolean;
  readonly drawn: boolean;
};

export type MathFindingsInput = {
  readonly where: string;
  readonly html: string;
  /** Omit for automatic structural mode; pass an array (possibly empty) for strict manifest mode. */
  readonly expected?: readonly ExpectedFormula[];
  readonly literals?: readonly MathLiteralControl[];
  readonly stylesheets?: ReadonlyMap<string, string>;
  readonly emitted?: (href: string) => boolean;
  readonly sources?: readonly MathSourceSurface[];
  readonly requireMath?: boolean;
  readonly skip?: readonly MathGuard[];
};

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (text: string): string =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) =>
    e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENTITIES[e.toLowerCase()] ?? m),
  );
const textOf = (html: string): string => decode(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

const hasClass = (attribs: Record<string, string>, name: string): boolean =>
  (attribs.class ?? '').trim().split(/\s+/).includes(name);

function spans(html: string, name: string): [number, number][] {
  const found: [number, number][] = [];
  let activeStart: number | undefined;
  let depth = 0;
  let templateDepth = 0;
  const parser: Parser = new Parser(
    {
      onopentag(rawName, attribs) {
        const tag = rawName.toLowerCase();
        if (tag === 'template') {
          templateDepth += 1;
          return;
        }
        if (templateDepth > 0 || tag !== 'span') return;
        if (activeStart !== undefined) {
          depth += 1;
        } else if (hasClass(attribs, name)) {
          activeStart = parser.startIndex;
          depth = 1;
        }
      },
      onclosetag(rawName) {
        const tag = rawName.toLowerCase();
        if (tag === 'template') {
          if (templateDepth > 0) templateDepth -= 1;
          return;
        }
        if (templateDepth > 0 || tag !== 'span' || activeStart === undefined) return;
        depth -= 1;
        if (depth === 0) {
          found.push([activeStart, parser.endIndex + 1]);
          activeStart = undefined;
        }
      },
    },
    { lowerCaseAttributeNames: true, recognizeSelfClosing: true },
  );
  parser.write(html);
  parser.end();
  if (activeStart !== undefined) found.push([activeStart, html.length]);
  return found;
}

/** Every formula KaTeX rendered on a page, in document order. */
export function typesetFormulas(html: string): TypesetFormula[] {
  return spans(html, 'katex').map(([start, end]) => {
    const element = html.slice(start, end);
    let hasMath = false;
    let displayBlock: boolean | undefined;
    let hasAnnotation = false;
    let inAnnotation = false;
    const annotationChunks: string[] = [];
    let drawn = false;
    let templateDepth = 0;
    const parser = new Parser(
      {
        onopentag(rawName, attribs) {
          const tag = rawName.toLowerCase();
          if (tag === 'template') {
            templateDepth += 1;
            return;
          }
          if (templateDepth > 0) return;
          if (tag === 'math' && !hasMath) {
            hasMath = true;
            displayBlock = attribs.display === 'block';
          } else if (tag === 'annotation' && attribs.encoding === 'application/x-tex' && !hasAnnotation) {
            hasAnnotation = true;
            inAnnotation = true;
          } else if (tag === 'span' && hasClass(attribs, 'katex-html') && attribs['aria-hidden'] === 'true') {
            drawn = true;
          }
        },
        ontext(chunk) {
          if (templateDepth === 0 && inAnnotation) annotationChunks.push(chunk);
        },
        onclosetag(rawName) {
          const tag = rawName.toLowerCase();
          if (tag === 'template') {
            if (templateDepth > 0) templateDepth -= 1;
            return;
          }
          if (tag === 'annotation' && inAnnotation) inAnnotation = false;
        },
      },
      { lowerCaseAttributeNames: true, recognizeSelfClosing: true },
    );
    parser.write(element);
    parser.end();
    return {
      tex: hasAnnotation ? annotationChunks.join('') : undefined,
      display: hasMath ? displayBlock : undefined,
      mathml: hasMath && hasAnnotation,
      drawn,
    };
  });
}

/** The page with every KaTeX formula and error removed: what is left is text. */
export function withoutFormulas(html: string): string {
  let rest = html;
  for (const name of ['katex', 'katex-error']) {
    for (const [start, end] of spans(rest, name).reverse()) rest = rest.slice(0, start) + rest.slice(end);
  }
  return rest;
}

/** Local stylesheet hrefs, and stylesheet hrefs that name another origin. */
export function stylesheetLinks(html: string): { local: string[]; remote: string[] } {
  const hrefs: string[] = [];
  let templateDepth = 0;
  const parser = new Parser(
    {
      onopentag(rawName, attribs) {
        const tag = rawName.toLowerCase();
        if (tag === 'template') {
          templateDepth += 1;
          return;
        }
        if (templateDepth > 0 || tag !== 'link') return;
        const relTokens = (attribs.rel ?? '').trim().toLowerCase().split(/\s+/);
        if (relTokens.includes('stylesheet')) hrefs.push(attribs.href ?? '');
      },
      onclosetag(rawName) {
        if (rawName.toLowerCase() === 'template' && templateDepth > 0) templateDepth -= 1;
      },
    },
    { lowerCaseAttributeNames: true, recognizeSelfClosing: true },
  );
  parser.write(html);
  parser.end();
  const remote = (href: string): boolean => /^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(href);
  return { local: hrefs.filter((h) => !remote(h)), remote: hrefs.filter(remote) };
}

/** Every `url(...)` inside an `@font-face` rule, unquoted. */
export function fontUrls(css: string): string[] {
  return [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].flatMap(([, body]) =>
    [...body.matchAll(/url\(\s*(['"]?)([^'")]*)\1\s*\)/g)].map((m) => m[2]),
  );
}

const display = (f: { tex?: string; display?: boolean }): string => `${f.display ? '$$' : '$'}${f.tex}${f.display ? '$$' : '$'}`;

/** Verify mathematics on one built HTML page (automatic structural or strict manifest mode). */
export function mathFindings({
  where,
  html,
  expected,
  literals = [],
  stylesheets = new Map<string, string>(),
  emitted = () => false,
  sources = [],
  requireMath = false,
  skip = [],
}: MathFindingsInput): Finding[] {
  const on = (guard: MathGuard): boolean => !skip.includes(guard);
  const findings: Finding[] = [];
  const add = (guard: MathGuard, detail: string): void => {
    findings.push({ guideline: `Mathematics (${guard})`, where, detail });
  };

  const actual = typesetFormulas(html);
  let leftover = 0;
  {
    let templateDepth = 0;
    const parser = new Parser(
      {
        onopentag(rawName, attribs) {
          const tag = rawName.toLowerCase();
          if (tag === 'template') {
            templateDepth += 1;
            return;
          }
          if (templateDepth > 0) return;
          if (hasClass(attribs, 'language-math')) leftover += 1;
        },
        onclosetag(rawName) {
          if (rawName.toLowerCase() === 'template' && templateDepth > 0) templateDepth -= 1;
        },
      },
      { lowerCaseAttributeNames: true, recognizeSelfClosing: true },
    );
    parser.write(html);
    parser.end();
  }
  const errorSpans = spans(html, 'katex-error');

  if (on('instances')) {
    if (leftover > 0) {
      add('instances', `${leftover} formula(s) left as untypeset language-math code — is rehype-katex in the markdown processor?`);
    }
    for (const f of actual.filter((item) => !item.mathml || !item.drawn)) {
      add('instances', `a formula lacks ${f.mathml ? 'KaTeX HTML' : 'MathML with its TeX annotation'}: ${f.tex === undefined ? '(no annotation)' : display(f)}`);
    }
    if (expected !== undefined) {
      const key = (f: { tex?: string; display?: boolean }): string => `${f.display ? 'D' : 'I'}\u0000${f.tex}`;
      const remaining = actual.filter((f) => f.tex !== undefined).map(key);
      let at = 0;
      for (const f of expected) {
        const found = remaining.indexOf(key(f), at);
        if (found === -1) add('instances', `expected formula is not typeset (in this order): ${display(f)}`);
        else {
          for (const extra of remaining.slice(at, found)) add('instances', `unexpected formula typeset: ${extra.slice(2)}`);
          at = found + 1;
        }
      }
      for (const extra of remaining.slice(at)) add('instances', `unexpected formula typeset: ${extra.slice(2)}`);
    }
  }

  if (on('errors')) {
    for (const [start, end] of errorSpans) {
      add('errors', `invalid TeX was published as a katex-error: ${textOf(html.slice(start, end))}`);
    }
  }

  if (on('literals') && literals.length > 0) {
    const rest = withoutFormulas(html);
    const prose = textOf(rest);
    const code = [...rest.matchAll(/<code\b[^>]*>([\s\S]*?)<\/code>/g)].map((m) => decode(m[1].replace(/<[^>]+>/g, '')));
    for (const literal of literals) {
      if (literal.code !== undefined ? !code.some((c) => c.includes(literal.code)) : !prose.includes(literal.text)) {
        add(
          'literals',
          literal.code !== undefined ? `code example is not rendered as code: ${literal.code}` : `text is not rendered as text: ${literal.text}`,
        );
      }
    }
  }

  const math = expected !== undefined ? expected.length > 0 : requireMath || actual.length > 0 || leftover > 0 || errorSpans.length > 0;
  const links = stylesheetLinks(html);
  let katexCss: string | undefined;
  if (on('stylesheet') && math) {
    for (const href of links.remote) add('stylesheet', `links a stylesheet from another origin: ${href}`);
    for (const href of links.local.filter((h) => stylesheets.get(h) === undefined)) add('stylesheet', `links ${href}, which the build did not emit`);
  }
  if (math) katexCss = links.local.map((h) => stylesheets.get(h)).find((css) => css !== undefined && /\.katex\s*\{/.test(css));
  if (on('stylesheet') && math && katexCss === undefined) {
    add('stylesheet', 'no local stylesheet with KaTeX rules is linked — the formulas render without their styles');
  }

  if (on('fonts') && katexCss !== undefined) {
    const urls = fontUrls(katexCss);
    if (!urls.some((u) => /KaTeX_Main-Regular/.test(u) || u.startsWith('data:'))) add('fonts', 'the KaTeX stylesheet names no KaTeX_Main font');
    for (const url of urls) {
      if (url.startsWith('data:')) continue;
      if (/^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(url)) add('fonts', `font from another origin: ${url}`);
      else if (!url.startsWith('/')) add('fonts', `font URL is not site-root: ${url}`);
      else if (!emitted(decodeURIComponent(url.split(/[?#]/)[0]))) add('fonts', `font ${url} was not emitted`);
    }
  }

  if (on('scripts') && math) {
    for (const openTag of disallowedClientScripts(html)) {
      add('scripts', `runs a client script, but typesetting is build-time: ${openTag}`);
    }
  }

  if (on('sources') && expected !== undefined) {
    for (const { where: surface, text } of sources) {
      for (const f of expected) {
        if (!text.includes(f.display ? f.tex : `$${f.tex}$`)) add('sources', `${surface} does not keep the authored TeX ${display(f)}`);
      }
    }
  }
  return findings;
}
