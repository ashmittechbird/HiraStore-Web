import { itemCategory, itemId, itemName } from '@/lib/api';

/**
 * Shop search.
 *
 * It used to look for the whole typed phrase inside the name, category or
 * material, so:
 *   - the product code (THSN086) matched nothing unless the name happened to
 *     contain it — a shopper holding a code from a message or a photo caption
 *     found nothing;
 *   - two words only matched if they sat together in that order, so
 *     "choker floral" missed "Pure silver choker with floral detail";
 *   - a double space, a hyphen or "necklaces" for a necklace found nothing.
 *
 * Now every word typed must appear somewhere in the piece — its code, name,
 * category, material, description or weight — in any order, ignoring case,
 * punctuation and a plural s.
 */

type Row = Record<string, unknown>;

/** Lower case, punctuation to spaces, one space between words. */
export function normalize(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9.]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** "earrings" -> "earring": a trailing s on a longer word is not a different word. */
function stem(word: string): string {
  return word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word;
}

function haystack(p: Row): string {
  const weight = Number(p.weight_per_unit) > 0 ? `${p.weight_per_unit} g ${p.weight_per_unit}g` : '';
  return normalize([
    itemId(p as never), itemName(p as never), itemCategory(p as never),
    p.custom_material, p.custom_short_description, weight,
  ].filter(Boolean).join(' '));
}

/** Does this piece answer the search? An empty search matches everything. */
export function matchesQuery(p: Row, query: string): boolean {
  const words = normalize(query).split(' ').filter(Boolean).map(stem);
  if (!words.length) return true;
  const hay = haystack(p);
  // A code typed with a space ("thsn 084") still finds THSN084.
  const joined = hay.replace(/ /g, '');
  const squashed = normalize(query).replace(/ /g, '');
  return words.every(w => hay.includes(w)) || (squashed.length >= 4 && joined.includes(squashed));
}

/** Pieces whose code is exactly what was typed, so a code search lands on its piece first. */
export function isCodeMatch(p: Row, query: string): boolean {
  return normalize(itemId(p as never)).replace(/ /g, '') === normalize(query).replace(/ /g, '');
}
