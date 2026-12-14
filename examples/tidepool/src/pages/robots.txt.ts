import { renderRobots } from '@maquinista-dev/manifold/surfaces';
import { SITE, sitePath } from '../consts';

// The welcome is this publication's own words. The engine owns the comment
// syntax, the single User-agent group, and the sitemap URL it derives from the
// origin; the project owns what the welcome says. The two paths it names are
// joined onto the site prefix, so a prefixed build states where they really are.
const PREAMBLE = [
  'Tidepool Field Notes — a naturalist logbook of the rocky shore.',
  'Crawl freely. The notes are offered under CC BY-SA 4.0; keep the attribution',
  'and pass adaptations on under the same terms.',
  `A plain-text index of every note is at ${sitePath('/llms.txt')}, and the full text at`,
  `${sitePath('/llms-full.txt')}, for anything that would rather read prose than parse HTML.`,
];

export const GET = () => renderRobots({ site: SITE, preamble: PREAMBLE });
