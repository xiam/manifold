/**
 * The landing page's copy, as typed data.
 *
 * Content, not presentation: each theme's `Landing.astro` decides how this
 * looks, and neither may hard-code a sentence of it. Changing the pitch is an
 * edit to this file only. Every `href` here is also checked after the build by
 * `manifold verify` (`manifold.verify.ts`), the same way a navigation link is.
 */
import type { Landing } from '@maquinista-dev/manifold/themes';

export const LANDING: Landing = {
  title: 'Kestrel — backups on a schedule',
  description: 'Kestrel schedules local backups from one small configuration file.',
  eyebrow: 'Open source · command line',
  headline: 'Backups that run while you forget about them.',
  lede: 'Kestrel reads one TOML file, takes snapshots on the schedule you write down, and prunes the old ones for you.',
  primary: { label: 'Start in five minutes', href: '/guides/quick-start/' },
  secondary: { label: 'Read the manual', href: '/manual/getting-started/installing/' },
  install: { label: 'Install with one command', command: 'pnpm add --global kestrel-backup' },
  features: [
    { title: 'One file', body: 'Sources, destinations and schedules live in a single kestrel.toml.' },
    { title: 'Plain schedules', body: 'Write "daily at 02:00" instead of a cron expression.' },
    { title: 'Safe pruning', body: 'Retention rules never delete the newest snapshot.' },
  ],
  closing: {
    heading: 'Complete setup',
    body: 'See a complete nightly setup.',
    link: { label: 'Nightly backup example', href: '/examples/nightly-backup/' },
  },
};
