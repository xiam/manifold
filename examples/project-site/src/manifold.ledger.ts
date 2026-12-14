import Landing from '@maquinista-dev/manifold/themes/ledger/Landing.astro';
import DocumentLayout from '@maquinista-dev/manifold/themes/ledger/DocumentLayout.astro';
import Note from '@maquinista-dev/manifold/themes/ledger/Note.astro';
import Diagram from '@maquinista-dev/manifold/themes/ledger/Diagram.astro';
import Figure from '@maquinista-dev/manifold/themes/ledger/Figure.astro';
import { createKestrelEntry } from './manifold-base.ts';

export default createKestrelEntry({
  Landing,
  DocumentLayout,
  mdxComponents: { Note, Diagram, Figure },
});
