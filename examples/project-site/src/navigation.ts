/**
 * The site's navigation tree: explicit, ordered, and checked by manifold.
 *
 * This is the one place reading order is declared. `buildNavigation` refuses a
 * node that names a document the catalog does not hold, a draft, or a resource
 * it did not admit, so a renamed chapter breaks the build rather than a link.
 * Adding a page is an edit here and a new file under `src/content/`; no layout
 * or route changes.
 */
import type { NavigationNode } from '@maquinista-dev/manifold/content';

export const NAVIGATION: NavigationNode[] = [
  {
    kind: 'group',
    label: 'Get started',
    children: [{ kind: 'document', collection: 'guides', id: 'quick-start' }],
  },
  {
    kind: 'group',
    label: 'Manual',
    children: [
      {
        kind: 'group',
        label: 'Getting started',
        children: [
          { kind: 'document', collection: 'manual', id: 'getting-started/installing' },
          { kind: 'document', collection: 'manual', id: 'getting-started/configuring' },
        ],
      },
      {
        kind: 'group',
        label: 'Reference',
        children: [
          { kind: 'document', collection: 'manual', id: 'reference/commands' },
          { kind: 'document', collection: 'manual', id: 'reference/storage' },
        ],
      },
    ],
  },
  {
    kind: 'group',
    label: 'Examples',
    children: [
      { kind: 'document', collection: 'examples', id: 'nightly-backup' },
      { kind: 'resource', id: 'sample-config' },
      { kind: 'resource', id: 'toml-spec' },
    ],
  },
];
