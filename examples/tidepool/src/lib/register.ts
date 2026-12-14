/**
 * The note register: each published note's number, and its neighbours.
 *
 * A note's register number is its 1-based position among the **published**
 * notes ordered by `pubDate` ascending, ties broken by the note id ascending, so
 * the oldest note is 01. Drafts are never counted. It is presentation chrome this
 * project derives from data, never markup inside a note: the index card and the
 * note page both show it, and both get it here, so they cannot disagree.
 *
 * The index renders this order reversed (newest first), so on a `pubDate` tie
 * the list order and the numbers still agree. The feed and both `llms*.txt` keep
 * the engine's own `newestFirst` order and never call this.
 *
 * A new note with the latest `pubDate` takes the next number and renumbers
 * nothing. A backdated note renumbers every note after it; that is accepted.
 */

import { publishedOnly } from '@maquinista-dev/manifold/content';

/** The fields the register reads from an entry: Astro's collection entry satisfies it. */
type Registrable = { id: string; data: { pubDate: Date; draft?: boolean } };

export type RegisterEntry<T> = {
  entry: T;
  /** Two digits, zero-padded, widening naturally past 99. */
  number: string;
  /** The published note just before this one in the register, if any. */
  earlier?: T;
  /** The published note just after this one in the register, if any. */
  later?: T;
};

/** Oldest first: `pubDate` ascending, then id ascending. */
const registerOrder = (a: Registrable, b: Registrable): number =>
  a.data.pubDate.valueOf() - b.data.pubDate.valueOf() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The published notes in register order (oldest = 01), each with its number and neighbours. */
export function register<T extends Registrable>(posts: readonly T[]): RegisterEntry<T>[] {
  const ordered = publishedOnly(posts).sort(registerOrder);
  return ordered.map((entry, index) => ({
    entry,
    number: String(index + 1).padStart(2, '0'),
    earlier: ordered[index - 1],
    later: ordered[index + 1],
  }));
}
