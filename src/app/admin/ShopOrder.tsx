import { useEffect, useMemo, useState } from 'react';
import { cachedHomepageConfig, getHomepageConfig, getStorefrontItems, type HomepageConfig } from '@/lib/backend';
import { itemId, itemImage, itemName } from '@/lib/api';
import { categoriesOf, categoryOf } from '@/lib/categories';
import { displayCategory } from '@/lib/structuredData.mjs';
import { isArranged, pinnedFor, sortFeatured, type ShopOrder as Order } from '@/lib/shopOrder';

/**
 * Admin → Shop Order: which pieces each shop section opens on.
 *
 * Each section — All, or one category — is arranged on its own: a piece can be
 * first in Earrings and seventh in All. The list is the section exactly as
 * shoppers see it (same feed, same sort as the shop, lib/shopOrder), so what
 * is arranged here is what goes live. Saved to Hira Store Settings.
 */

interface Row {
  name?: string; item_name?: string; item_group?: string; image?: string;
  custom_short_description?: string; [key: string]: unknown;
}

interface Props {
  saving: boolean;
  publish: (changes: Partial<HomepageConfig>, done: string) => Promise<void>;
}

const SHOW_UNPINNED = 30;

const code = (r: Row) => itemId(r as Parameters<typeof itemId>[0]);
const described = (r: Row) => !!String(r.custom_short_description || '').trim();

export default function ShopOrder({ saving, publish }: Props) {
  const [items, setItems] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [saved, setSaved] = useState<Order | undefined>(() => cachedHomepageConfig()?.shop_order);
  const [section, setSection] = useState('All');
  // Unsaved arrangements, per section, so switching tabs loses nothing.
  const [drafts, setDrafts] = useState<Record<string, string[] | null>>({});
  const [search, setSearch] = useState('');
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    let alive = true;
    getStorefrontItems(500).then(rows => { if (alive) { setItems(rows as Row[]); setLoading(false); } });
    getHomepageConfig(true).then(cfg => { if (alive && cfg) setSaved(cfg.shop_order); }).catch(() => {});
    const refresh = () => setSaved(cachedHomepageConfig()?.shop_order);
    window.addEventListener('hs_social_updated', refresh);
    return () => { alive = false; window.removeEventListener('hs_social_updated', refresh); };
  }, []);

  const sections = useMemo(() => ['All', ...categoriesOf(items).map(c => c.name)], [items]);
  const inSection = useMemo(
    () => (section === 'All' ? items : items.filter(r => categoryOf(r) === section)),
    [items, section],
  );
  const byCode = useMemo(() => new Map(inSection.map(r => [code(r), r])), [inSection]);

  // A draft of null means "reset to the built-in picks" once saved.
  const draft = drafts[section];
  const pinnedCodes = (draft === undefined ? pinnedFor(section, saved) : draft === null ? pinnedFor(section, {}) : draft)
    .filter(c => byCode.has(c));
  const pinned = pinnedCodes.map(c => byCode.get(c)!);
  const rest = sortFeatured(inSection.filter(r => !pinnedCodes.includes(code(r))), [], code, described, r => r.image);
  const q = search.trim().toLowerCase();
  const restShown = q
    ? rest.filter(r => `${itemName(r as Parameters<typeof itemName>[0])} ${code(r)}`.toLowerCase().includes(q))
    : showAll ? rest : rest.slice(0, SHOW_UNPINNED);

  const dirty = Object.keys(drafts).length > 0;
  const arrangedByStore = draft === undefined ? isArranged(section, saved) : draft !== null;

  function edit(next: string[]) {
    setDrafts(d => ({ ...d, [section]: next }));
  }
  function move(i: number, by: number) {
    const next = [...pinnedCodes];
    const j = i + by;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    edit(next);
  }

  async function save() {
    await publish({ shop_order: drafts }, 'Shop order saved — shoppers see it now');
    setDrafts({});
  }

  if (loading) return <div className="loading-overlay"><div className="spin" /><p>Loading the shop…</p></div>;

  return (
    <div className="so">
      <p className="so-intro">
        Choose which pieces each section of the shop opens on. <strong>Pinned</strong> pieces come first, in the
        order below; everything else follows automatically, sharpest photos first. Each section is arranged on its own.
      </p>

      <div className="so-tabs" role="tablist" aria-label="Shop section">
        {sections.map(s => (
          <button key={s} type="button" role="tab" aria-selected={s === section}
            className={`so-tab${s === section ? ' on' : ''}${drafts[s] !== undefined ? ' edited' : ''}`}
            onClick={() => { setSection(s); setSearch(''); setShowAll(false); }}>
            {s === 'All' ? 'All products' : displayCategory(s)}
          </button>
        ))}
      </div>

      <div className="so-head">
        <h3>Pinned to the top <span>{pinned.length}</span></h3>
        <span className={`badge ${arrangedByStore ? 'badge-blue' : 'badge-gray'}`}>
          {arrangedByStore ? 'Arranged by you' : 'Built-in picks'}
        </span>
      </div>
      {pinned.length === 0 ? (
        <p className="so-empty">Nothing pinned — this section shows the sharpest photos first, then the rest.</p>
      ) : (
        <ol className="so-list" aria-label="Pinned pieces">
          {pinned.map((r, i) => (
            <li key={code(r)} className="so-row pinned">
              <span className="so-pos">{i + 1}</span>
              <img src={itemImage(r as Parameters<typeof itemImage>[0])} alt="" loading="lazy" />
              <span className="so-name">{itemName(r as Parameters<typeof itemName>[0])}<small>{code(r)}</small></span>
              <span className="so-actions">
                <button type="button" className="btn btn-outline btn-sm" aria-label={`Move ${code(r)} up`} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
                <button type="button" className="btn btn-outline btn-sm" aria-label={`Move ${code(r)} down`} disabled={i === pinned.length - 1} onClick={() => move(i, 1)}>↓</button>
                <button type="button" className="btn btn-outline btn-sm" onClick={() => edit(pinnedCodes.filter(c => c !== code(r)))}>Unpin</button>
              </span>
            </li>
          ))}
        </ol>
      )}

      <div className="so-head">
        <h3>Then, automatically <span>{rest.length}</span></h3>
        <input className="form-input so-search" type="search" placeholder="Find a piece to pin…" aria-label="Find a piece to pin"
          value={search} onChange={e => setSearch(e.target.value)} />
      </div>
      <ul className="so-list" aria-label="Other pieces">
        {restShown.map(r => (
          <li key={code(r)} className="so-row">
            <img src={itemImage(r as Parameters<typeof itemImage>[0])} alt="" loading="lazy" />
            <span className="so-name">{itemName(r as Parameters<typeof itemName>[0])}<small>{code(r)}</small></span>
            <span className="so-actions">
              <button type="button" className="btn btn-gold btn-sm" onClick={() => edit([...pinnedCodes, code(r)])}>Pin</button>
            </span>
          </li>
        ))}
      </ul>
      {!q && !showAll && rest.length > SHOW_UNPINNED && (
        <button type="button" className="btn btn-outline btn-sm so-more" onClick={() => setShowAll(true)}>Show all {rest.length}</button>
      )}

      <div className="so-bar">
        <button type="button" className="btn btn-outline" disabled={saving || !arrangedByStore}
          onClick={() => setDrafts(d => ({ ...d, [section]: null }))}>Reset this section</button>
        <span className="so-bar-gap" />
        {dirty && <button type="button" className="btn btn-outline" disabled={saving} onClick={() => setDrafts({})}>Discard changes</button>}
        <button type="button" className="btn btn-gold" disabled={saving || !dirty} onClick={save}>
          {saving ? 'Saving…' : 'Save order'}
        </button>
      </div>
    </div>
  );
}
