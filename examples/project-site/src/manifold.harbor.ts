import Landing from '@maquinista-dev/manifold/themes/harbor/Landing.astro';
import DocumentLayout from '@maquinista-dev/manifold/themes/harbor/DocumentLayout.astro';
import Note from '@maquinista-dev/manifold/themes/harbor/Note.astro';
import Diagram from '@maquinista-dev/manifold/themes/harbor/Diagram.astro';
import Figure from '@maquinista-dev/manifold/themes/harbor/Figure.astro';
import { createKestrelEntry } from './manifold-base.ts';

export default createKestrelEntry({
  Landing,
  DocumentLayout,
  mdxComponents: { Note, Diagram, Figure },
});
