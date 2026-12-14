/**
 * Shared client-script guard for build-time page verifiers (`typeset-math`,
 * `diagrams`, and `images`).
 *
 * Preserves the existing JSON-LD exemption verbatim (`type="application/ld+json"`
 * after trimming/lowercasing) and additively admits only Manifold's exact
 * canonical inline copy-code script (`isAllowedThemeScript`).
 */
import { Parser } from 'htmlparser2';
import { isAllowedThemeScript } from '../themes.js';

/**
 * Return the opening-tag slice of every `<script>` element in active HTML
 * (excluding `<template>` content) that is neither JSON-LD nor Manifold's exact
 * canonical inline copy-code script.
 */
export function disallowedClientScripts(html: string): string[] {
  const disallowed: string[] = [];
  let templateDepth = 0;
  let current:
    | {
        readonly openTag: string;
        readonly attribs: Record<string, string>;
        readonly chunks: string[];
      }
    | undefined;

  const isJsonLd = (attribs: Readonly<Record<string, string>>): boolean =>
    (attribs.type ?? '').trim().toLowerCase() === 'application/ld+json';

  const parser: Parser = new Parser(
    {
      onopentag(rawName, attribs) {
        const name = rawName.toLowerCase();
        if (name === 'template') {
          templateDepth += 1;
          return;
        }
        if (templateDepth > 0 || name !== 'script') return;
        current = {
          openTag: html.slice(parser.startIndex, parser.endIndex + 1),
          attribs: { ...attribs },
          chunks: [],
        };
      },
      ontext(chunk) {
        if (current !== undefined) current.chunks.push(chunk);
      },
      onclosetag(rawName) {
        const name = rawName.toLowerCase();
        if (name === 'template') {
          if (templateDepth > 0) templateDepth -= 1;
          return;
        }
        if (templateDepth > 0 || name !== 'script' || current === undefined) return;
        const { openTag, attribs, chunks } = current;
        current = undefined;
        if (isJsonLd(attribs)) return;
        if (isAllowedThemeScript(attribs, chunks.join(''))) return;
        disallowed.push(openTag);
      },
    },
    { lowerCaseAttributeNames: true, recognizeSelfClosing: true },
  );
  parser.write(html);
  parser.end();

  if (current !== undefined && !isJsonLd(current.attribs)) {
    disallowed.push(current.openTag);
  }
  return disallowed;
}
