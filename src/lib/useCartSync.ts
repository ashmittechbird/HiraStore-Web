import { useEffect, useState } from 'react';
import { useCart } from '@/store/cart';
import { getStorefrontItems } from '@/lib/backend';
import { itemId, itemPrice } from '@/lib/api';

export interface CartChange {
  id: string;
  name: string;
  kind: 'repriced' | 'removed';
  from?: number;
  to?: number;
}

/**
 * Keeps the cart honest with the shop.
 *
 * The cart is saved in the browser with the price it had when the piece was
 * added. The server prices every order itself and refuses a payment that
 * doesn't match what the shopper was shown, so a price edited — or a piece
 * sold — after it went in the cart left the shopper unable to pay, with a cart
 * that still showed the old figure and no way to fix it.
 *
 * This reads the live catalogue when the page opens (and when the tab comes
 * back into view), brings every price up to date and drops pieces that can no
 * longer be bought. It returns what it changed so the page can say so. When the
 * catalogue can't be read it changes nothing: an empty answer is a reason to
 * keep the cart, not to empty it.
 */
export function useCartSync(): { changes: CartChange[]; dismiss: () => void } {
  const [changes, setChanges] = useState<CartChange[]>([]);

  useEffect(() => {
    let alive = true;

    async function sync() {
      const { items } = useCart.getState();
      if (!items.length) return;
      let live;
      try { live = await getStorefrontItems(1000); } catch { return; }
      if (!alive || !Array.isArray(live) || live.length < 20) return;

      const byId = new Map(live.map(r => [itemId(r as never), r]));
      const found: CartChange[] = [];
      const gone = new Set<string>();
      const fresh = useCart.getState().items.map(line => {
        const row = byId.get(line.id);
        if (!row) { gone.add(line.id); found.push({ id: line.id, name: line.name, kind: 'removed' }); return line; }
        const price = Number(itemPrice(row as never));
        if (price > 0 && price !== line.price) {
          found.push({ id: line.id, name: line.name, kind: 'repriced', from: line.price, to: price });
          return { ...line, price };
        }
        return line;
      }).filter(line => !gone.has(line.id));

      if (found.length) {
        useCart.setState({ items: fresh });
        setChanges(c => [...c, ...found]);
      }
    }

    sync();
    const onShow = () => { if (document.visibilityState === 'visible') sync(); };
    document.addEventListener('visibilitychange', onShow);
    return () => { alive = false; document.removeEventListener('visibilitychange', onShow); };
  }, []);

  return { changes, dismiss: () => setChanges([]) };
}

export function describeChanges(changes: CartChange[]): string[] {
  return changes.map(c => c.kind === 'removed'
    ? `${c.name} is no longer available and was taken out of your cart.`
    : `${c.name} is now $${(c.to ?? 0).toFixed(2)} (was $${(c.from ?? 0).toFixed(2)}).`);
}
