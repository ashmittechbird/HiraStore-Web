import builtIn from '@/data/shop-order.json';
import grades from '@/data/photo-quality.json';

/**
 * Which pieces a shop section opens on.
 *
 * Each section — 'All' or a category — has its own list of pinned item codes,
 * shown first and in that order:
 *
 *   1. what the store pinned in Admin → Shop Order (saved in the database,
 *      Hira Store Settings), for the sections it has arranged;
 *   2. otherwise the built-in picks in catalog_images/shop-order.json — the
 *      best photographs, chosen by eye.
 *
 * Everything not pinned follows, sharpest photos first (photoGrade); within a
 * grade, described pieces before "Necklace THSN117" style names, then the
 * feed's own order (newest first).
 *
 * The shop and the admin's Shop Order screen both sort with this, so the admin
 * always shows exactly what shoppers see.
 */

export type ShopOrder = Record<string, string[] | null>;

export const BUILT_IN = builtIn as Record<string, string[]>;

/** The pinned codes for a section: the store's arrangement, else the built-in picks. */
export function pinnedFor(section: string, saved?: ShopOrder | null): string[] {
  return saved?.[section] ?? BUILT_IN[section] ?? [];
}

const GRADES = grades as Record<string, number>;

/**
 * How sharp a piece's photo is: 0 sharp, 1 soft, 2 blurry, 3 worst
 * (catalog_images/photo-quality.json). The grades describe the catalogue's own
 * photos; once the store uploads its own (a file not named after the code,
 * e.g. /files/IMG_2231.jpg), the piece counts as sharp.
 */
export function photoGrade(code: string, image?: string): number {
  const file = (image || '').split('/').pop() || '';
  if (file && !file.startsWith(code)) return 0;
  return GRADES[code] ?? 0;
}

/** Whether the store has arranged this section itself. */
export function isArranged(section: string, saved?: ShopOrder | null): boolean {
  return !!saved?.[section];
}

/**
 * Items in featured order for a section. Stable: unpinned pieces keep the
 * feed's order within each group.
 */
export function sortFeatured<T>(
  items: T[],
  pinned: string[],
  codeOf: (item: T) => string,
  isDescribed: (item: T) => boolean,
  imageOf?: (item: T) => string | undefined,
): T[] {
  const rank = new Map(pinned.map((code, i) => [code, i]));
  const key = (item: T): number => {
    const code = codeOf(item);
    const i = rank.get(code);
    if (i !== undefined) return i;
    return pinned.length + photoGrade(code, imageOf?.(item)) * 2 + (isDescribed(item) ? 0 : 1);
  };
  return [...items].sort((a, b) => key(a) - key(b));
}
