// Single source of truth for where product photos live — see lib/config.ts.
import { CATALOG_BASE } from './config';
import photoVersions from '@/data/photo-versions.json';
import photoWidths from '@/data/photo-widths.json';

/**
 * URL of a bundled product photo, carrying a fingerprint of its contents.
 *
 * Photos are cached for a week and keep their filename when replaced, so
 * without this a returning visitor kept seeing the old file after a deploy.
 * The fingerprint (written by scripts/build-catalog.mjs) changes only when the
 * file does. An unknown file — one uploaded through the admin, say — gets no
 * fingerprint rather than a wrong one.
 */
function catalogUrl(file: string): string {
  const v = (photoVersions as Record<string, string>)[file];
  return `${CATALOG_BASE}/${file}${v ? `?v=${v}` : ''}`;
}

/**
 * srcset for a product photo shown in a grid card, or undefined.
 *
 * Enhanced photos come in two sizes: <CODE>.jpeg (up to 1200px, for the
 * product page) and <CODE>.sm.jpeg (up to 600px). A shop card is ~165-280 CSS
 * px wide, so on any screen the small copy is enough — and a grid of 24 then
 * downloads a fraction of the bytes. Widths come from photo-widths.json,
 * written by the catalogue build; a photo without a small copy gets no srcset
 * and the browser simply uses src.
 */
export function cardSrcSet(src: string): string | undefined {
  const m = src.match(/\/catalog_images\/([^/?]+)\.jpe?g(?:\?|$)/i);
  if (!m) return undefined;
  const widths = (photoWidths as Record<string, number[]>)[`${m[1]}.jpeg`];
  if (!widths || widths.length < 2) return undefined;
  return `${catalogUrl(`${m[1]}.sm.jpeg`)} ${widths[1]}w, ${src} ${widths[0]}w`;
}

/** sizes attribute matching the shop grid: two columns on phones, ~300px otherwise. */
export const CARD_SIZES = '(max-width: 768px) 50vw, 300px';

// Frappe file URLs (/files/...) are same-origin: the Vite proxy handles them in
// development, api/[...path].js on Vercel.
const ERP_BASE = '';

/**
 * A stored image reference as a URL. Items keep their photo as a bare file name
 * from the catalogue (`THSR017.jpeg`); uploads from the admin are Frappe paths
 * (`/files/…`); either may also be a full URL.
 */
export function imageUrl(src: string): string {
  if (/^(https?:|data:|blob:)/.test(src)) return src;
  if (src.startsWith('/files/')) return `${ERP_BASE}${src}`;
  if (src.startsWith('/')) return src;
  return catalogUrl(src);
}

export function itemImage(item: { image?: string; name?: string; product_id?: string }) {
  if (!item.image) {
    const id = item.name || item.product_id;
    if (id) return catalogUrl(`${id}.jpeg`);
    return `${import.meta.env.BASE_URL}site-images/product-fallback.jpg`;
  }
  return imageUrl(item.image);
}

// Returns array of all product images.
// Uses custom_item_images (JSON array) from ERPNext if set, else repeats main image 4x.
/**
 * Every distinct photo for a product — one entry when there is only one.
 *
 * This used to pad the list out to four by repeating the same file, so a
 * product with a single photograph rendered a gallery of four identical
 * thumbnails and a carousel that appeared to move through nothing. Today that
 * is every product in the catalogue: 287 items, 287 photos, none with extras.
 *
 * Callers should treat `length === 1` as "no gallery" and hide the thumbnails,
 * dots and swipe affordance rather than showing controls that do nothing.
 */
export function itemImages(item: { image?: string; custom_item_images?: string }): string[] {
  const fallback = itemImage(item);

  if (item.custom_item_images) {
    try {
      const arr = JSON.parse(item.custom_item_images);
      if (Array.isArray(arr) && arr.length > 0) {
        const urls = arr
          .filter(Boolean)
          .map(imageUrl);
        const unique = [...new Set([fallback, ...urls])];
        if (unique.length) return unique;
      }
    } catch {
      // Malformed JSON in the admin field shouldn't cost the product its photo.
    }
  }

  return [fallback];
}

export function itemPrice(item: { standard_rate?: number; price_usd?: number; price?: number }) {
  return item.standard_rate || item.price_usd || item.price || 0;
}

export function itemName(item: { item_name?: string; name?: string }) {
  return item.item_name || item.name || '';
}

export function itemCategory(item: { item_group?: string; category?: string }) {
  return item.item_group || item.category || '';
}

export function itemId(item: { name?: string; product_id?: string }) {
  return item.name || item.product_id || '';
}
