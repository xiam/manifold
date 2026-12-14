import { test } from 'node:test';
import assert from 'node:assert/strict';

// Import every public subpath by its published name, so this exercises the real
// boundary — node's resolution of `@maquinista-dev/manifold/<subpath>` through the
// package `exports` map into the built `dist/` — not the source files directly.
// If a subpath is missing from the exports map, mis-wired to the wrong module,
// or the package was not built, one of these imports fails and the test cannot
// run, which is exactly the regression this guards.
import * as astro from '@maquinista-dev/manifold/astro';
import * as content from '@maquinista-dev/manifold/content';
import * as metadata from '@maquinista-dev/manifold/metadata';
import * as render from '@maquinista-dev/manifold/render';
import * as surfaces from '@maquinista-dev/manifold/surfaces';
import * as themes from '@maquinista-dev/manifold/themes';
import * as tools from '@maquinista-dev/manifold/tools';
import * as verify from '@maquinista-dev/manifold/verify';

test('every public subpath resolves through the exports map to its own module', () => {
  // Every division now carries real exports; `verify` began filling in #36.
  const expected = {
    content: [
      // Posts.
      'postSchema', 'sourceExtension', 'sourceHref', 'publishedOnly', 'newestFirst', 'isPublishedPlaceholder', 'normalizePost',
      // Documents and the publication catalog (#12).
      'documentSchema', 'normalizeDocument', 'normalizePublicationPath', 'buildDocumentCatalog',
      'publishedDocuments', 'draftDocuments', 'findDocument', 'documentSource',
      // Document navigation and the table of contents (#13).
      'buildNavigation', 'breadcrumbs', 'adjacentDocuments', 'tableOfContents',
      // The site prefix (#27, milestone "Site prefix").
      'normalizeBase', 'joinBase',
    ],
    metadata: [
      'buildDiscovery', 'serializeJsonLd', 'composePageTitle',
      // Document discovery (#14).
      'buildDocumentDiscovery',
    ],
    render: ['plainMarkdown', 'markedComponents', 'feedSanitiserPolicy', 'assertSameOriginFetches', 'assertComponentsSurvived', 'assertInertBaseAllowList'],
    surfaces: [
      'renderFeed', 'renderLlmsIndex', 'renderLlmsFull', 'renderRobots', 'renderSource',
      // Document machine surfaces (#14).
      'renderDocumentLlmsIndex', 'renderDocumentLlmsFull', 'renderDocumentSource',
    ],
    verify: [
      'draftLeaks', 'draftFileEmitted', 'pageStatesLicence', 'textStatesLicence', 'feedStatesLicence',
      // Document outputs and structured references (#13).
      'catalogOutputsEmitted', 'draftOutputsAbsent', 'navigationReferences', 'referenceTargetsResolve',
    ],
    themes: ['diagramDescriptionId', 'figureWords', 'themeSiteHref', 'isAllowedThemeScript'],
    astro: [
      'manifoldDocs', 'assertEntrySiteMatches',
      'createDocumentPageProps', 'createLandingProps', 'createSurfaceHandlers',
      'expectedFixedSurfaces', 'resolveManifoldRoutes', 'hasAnyInjectedRoute',
      'catalogPathToRestParam', 'catalogSourcePathToRestParam',
      'classifyPagesFile', 'scanConsumerPages', 'routeClaims', 'enabledFixedEndpoints',
      'dynamicRouteMatchesTarget', 'assertSetupRouteBoundaries', 'assertCatalogRouteCollisions',
    ],
    tools: [
      'astroEntryId', 'loadMarkdownCollections', 'loadVerifyConfig', 'validateVerifyConfig', 'verifyDocumentSite',
      'mathFindings', 'typesetFormulas', 'withoutFormulas', 'stylesheetLinks', 'fontUrls',
      'activeElementIds', 'authoredRegions', 'diagramFindings', 'svgAssetFindings', 'typstProvenanceFindings', 'packagedNormalizerBytes', 'packagedNormalizerPath',
      'imageFindings', 'machineNeedles', 'emittedFrom', 'intrinsicSize', 'srcsetCandidates', 'pageImages',
      'flattenSvg', 'runFigures', 'bootstrap', 'buildFigures', 'provenanceCheck', 'inputFindings', 'binaryFindings',
      'initSite', 'upgradeSite', 'verifyCandidateArchive', 'checkStandaloneGraph', 'verifyLockedArtifact',
    ],
  };
  const modules = { content, metadata, render, surfaces, verify, themes, tools, astro };

  for (const [division, names] of Object.entries(expected)) {
    for (const name of names) {
      assert.equal(typeof modules[division][name], 'function', `${division}.${name} should be exported`);
    }
  }

  // The one non-function export the boundary owes: every surface has to find a
  // render again by the same attribute, so its name is the engine's to state.
  assert.equal(render.COMPONENT_MARKER, 'data-component');

  // The document model's reserved field names, which a consumer's extension
  // fields may not use (#12).
  assert.deepEqual([...content.DOCUMENT_RESERVED_FIELDS], ['collection', 'id', 'filePath', 'sourceFormat', 'body']);

  // Canonical progressive-enhancement copy-code script contract (#68).
  assert.equal(themes.CODE_COPY_SCRIPT_ATTR, 'data-manifold-copy');
  assert.equal(typeof themes.CODE_COPY_SCRIPT, 'string');
  assert.ok(themes.CODE_COPY_SCRIPT.length > 0);
  assert.ok(!themes.CODE_COPY_SCRIPT.includes('</script'), 'canonical copy script must not contain a closing script sequence');
  assert.equal(themes.isAllowedThemeScript({ [themes.CODE_COPY_SCRIPT_ATTR]: '' }, themes.CODE_COPY_SCRIPT), true);
  assert.equal(themes.isAllowedThemeScript({ [themes.CODE_COPY_SCRIPT_ATTR]: '', src: '/x.js' }, themes.CODE_COPY_SCRIPT), false);
  assert.equal(themes.isAllowedThemeScript({ [themes.CODE_COPY_SCRIPT_ATTR]: '', onload: 'x()' }, themes.CODE_COPY_SCRIPT), false);
  assert.equal(themes.isAllowedThemeScript({ [themes.CODE_COPY_SCRIPT_ATTR]: '' }, `${themes.CODE_COPY_SCRIPT} `), false);

});
