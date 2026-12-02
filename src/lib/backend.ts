/**
 * Backend router.
 *
 * Every call the storefront makes goes through `call()`. It tries the real
 * Frappe/ERPNext backend first and transparently falls back to the in-browser
 * demo store when Frappe isn't reachable — so the same build works against a
 * live bench, on Vercel with no backend, and on a laptop with the VPN off.
 *
 * Nothing above this file needs to know which mode it's in.
 */
import { FORCED_MODE, PROBE_TIMEOUT_MS } from './config';
import * as db from './demoDb';

export type Mode = 'frappe' | 'demo';

// ─── mode detection ──────────────────────────────────────────────────────────

let modePromise: Promise<Mode> | null = null;
let resolvedMode: Mode | null = null;

/**
 * True once the page has started to go away. The browser cancels whatever
 * requests are still in flight, and a cancelled request looks exactly like a
 * dead backend — which is how clicking through to the next page while the last
 * one was still loading put shoppers into "store unavailable" for a minute,
 * unable to sign in or pay.
 */
let leaving = false;
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => { leaving = true; });
  window.addEventListener('pagehide', () => { leaving = true; });
  window.addEventListener('pageshow', () => { leaving = false; });
}

/** Last known mode, or null before the first probe settles. */
export function currentMode(): Mode | null {
  return resolvedMode;
}

const modeListeners = new Set<(m: Mode) => void>();

export function onModeChange(fn: (m: Mode) => void): () => void {
  modeListeners.add(fn);
  return () => modeListeners.delete(fn);
}

function setMode(m: Mode) {
  if (resolvedMode === m) return m;
  resolvedMode = m;
  modeListeners.forEach(fn => fn(m));
  return m;
}

/**
 * How long a probe result is trusted across page loads, in ms.
 *
 * Without this every navigation pays the full probe timeout again when the
 * backend is down — an unreachable host can take seconds to refuse a TCP
 * connection. Short enough that starting a bench is picked up quickly.
 */
const PROBE_CACHE_MS = 60_000;

/**
 * How long an outage verdict is trusted on a store that has had a backend.
 * Short, because the usual cause is a restart or a cold worker that is back
 * within seconds, and until it expires the shopper cannot sign in or pay.
 */
const OUTAGE_CACHE_MS = 15_000;

/**
 * Second, more patient probe before a store that has had a backend declares
 * an outage. A Frappe worker answering its first request after a restart or a
 * deploy can take several seconds; one slow ping used to put the shopper into
 * "store unavailable" for a full minute.
 */
const PROBE_RETRY_TIMEOUT_MS = 8_000;
const PROBE_CACHE_KEY = 'hs_backend_mode';

/**
 * Sticky record that this browser has talked to a real bench.
 *
 * Demo mode exists for deploys that have no backend at all. On a live store it
 * means something else entirely: the bench is down. The difference matters,
 * because the demo store happily "accepts" an order into localStorage — the
 * shopper gets a confirmation screen, the merchant never sees the order, and
 * no card is ever charged. Once a browser has seen a real backend, a failed
 * probe is an outage, so writes are refused instead of faked.
 *
 * localStorage, not sessionStorage: an outage should not be forgotten just
 * because the shopper opened a new tab.
 */
const SEEN_REAL_KEY = 'hs_backend_real';

function markRealBackendSeen(): void {
  try {
    localStorage.setItem(SEEN_REAL_KEY, '1');
  } catch {
    /* private mode — degraded detection just falls back to plain demo */
  }
}

/** True when this browser has previously reached a live bench. */
export function hasSeenRealBackend(): boolean {
  try {
    return localStorage.getItem(SEEN_REAL_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Demo mode on a store that is meant to have a backend — i.e. an outage.
 * Browsing still works off the bundled catalogue; anything that writes does not.
 */
export function isDegraded(): boolean {
  return resolvedMode === 'demo' && hasSeenRealBackend();
}

/** Shown wherever a write is refused during an outage. */
export const STORE_UNAVAILABLE =
  'The store is temporarily unavailable. Nothing was charged or saved — please try again in a moment.';

/**
 * Calls that must never be answered by the demo store on a real shop.
 *
 * Reads are safe to serve from the bundle: the catalogue is accurate and a
 * browsable site beats a dead one. These are the ones that would silently
 * invent something — an order nobody will ship, a booking nobody will keep, or
 * a sign-in to the demo manager account with its published password.
 */
const NEVER_FAKE = new Set([
  'login',
  'frappe.core.doctype.user.user.sign_up',
  'frappe.core.doctype.user.user.reset_password',
  'frappe.core.doctype.user.user.update_password',
  'frappe.client.insert',
  'frappe.client.set_value',
  'frappe.client.delete',
  'hira.api.bookings.create_booking',
  'hira.api.bookings.set_booking_status',
  'hira.api.settings.save_store_settings',
  'hira.api.contact.submit_contact',
  'hira.api.payments.create_card_order',
  'upload_file',
]);

function readCachedMode(): Mode | null {
  try {
    const raw = sessionStorage.getItem(PROBE_CACHE_KEY);
    if (!raw) return null;
    const { mode, at } = JSON.parse(raw);
    const ttl = mode === 'demo' && hasSeenRealBackend() ? OUTAGE_CACHE_MS : PROBE_CACHE_MS;
    if (Date.now() - at > ttl) return null;
    return mode === 'frappe' || mode === 'demo' ? mode : null;
  } catch {
    return null;
  }
}

function cacheMode(mode: Mode): Mode {
  // A probe cut off by navigation proves nothing; don't make the next page
  // inherit it.
  if (mode === 'demo' && leaving) return setMode(mode);
  if (mode === 'frappe') markRealBackendSeen();
  try {
    sessionStorage.setItem(PROBE_CACHE_KEY, JSON.stringify({ mode, at: Date.now() }));
  } catch {
    /* private mode — just probe again next load */
  }
  return setMode(mode);
}

async function probe(timeoutMs: number): Promise<Mode> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch('/api/method/ping', {
      credentials: 'include',
      signal: ctrl.signal,
      headers: { Accept: 'application/json' },
    });
    if (!r.ok) return 'demo';
    const body = await r.json().catch(() => null);
    // A static host can return 200 with an HTML shell; require Frappe's shape.
    return body && typeof body === 'object' && 'message' in body ? 'frappe' : 'demo';
  } catch {
    return 'demo';
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Decide which backend is live.
 *
 * `/api/method/ping` is whitelisted for Guest on every Frappe install, so a 200
 * with Frappe's envelope means a real bench is answering. Anything else — a 404
 * from a static host, a network error, a timeout — means demo mode.
 */
export function detectMode(): Promise<Mode> {
  if (FORCED_MODE === 'demo' || FORCED_MODE === 'frappe') {
    return Promise.resolve(setMode(FORCED_MODE));
  }
  if (modePromise) return modePromise;

  const cached = readCachedMode();
  if (cached) {
    modePromise = Promise.resolve(setMode(cached));
    return modePromise;
  }

  modePromise = (async (): Promise<Mode> => {
    let mode = await probe(PROBE_TIMEOUT_MS);
    if (mode === 'demo' && hasSeenRealBackend()) mode = await probe(PROBE_RETRY_TIMEOUT_MS);
    return cacheMode(mode);
  })();

  return modePromise;
}

/** Drop the cached probe result and re-detect on the next call. */
export function resetModeCache(): void {
  modePromise = null;
  resolvedMode = null;
  try {
    sessionStorage.removeItem(PROBE_CACHE_KEY);
  } catch {
    /* nothing to clear */
  }
}

// ─── Frappe transport ────────────────────────────────────────────────────────

/**
 * CSRF token for write requests.
 *
 * Frappe's desk reads this out of the bootinfo embedded in the page it serves.
 * The storefront is served by Vite (or Vercel), so there is no boot to read and
 * the cookie isn't exposed either — which made every POST fail with
 * CSRFTokenError. The `hira` app hands the token to the same-origin frontend so
 * writes work without disabling CSRF protection on the bench.
 */
let csrfPromise: Promise<string> | null = null;

async function csrf(): Promise<string> {
  const fromCookie = document.cookie.match(/csrftoken=([^;]+)/)?.[1];
  if (fromCookie) return fromCookie;

  if (!csrfPromise) {
    csrfPromise = fetch('/api/method/hira.api.session.get_csrf_token', {
      credentials: 'include',
      headers: { Accept: 'application/json' },
    })
      .then(r => (r.ok ? r.json() : null))
      .then(b => b?.message?.csrf_token || 'fetch')
      .catch(() => 'fetch');
  }
  return csrfPromise;
}

/**
 * The session's CSRF token, for the few requests that go out as multipart
 * rather than through call() — file uploads. Frappe keeps it in the session,
 * not in a cookie, so reading document.cookie for it always came back empty.
 */
export function csrfToken(): Promise<string> {
  return csrf();
}

/** Drop the cached token — the session changed, or the server rejected it. */
export function resetCsrf(): void {
  csrfPromise = null;
}

/** Pull a readable message out of Frappe's error envelope. */
export function frappeError(data: unknown): string {
  const d = data as Record<string, any>;
  try {
    // An empty list ("[]") says nothing; it used to print as the word "undefined".
    const first = d?._server_messages ? JSON.parse(d._server_messages)[0] : undefined;
    if (first != null) {
      let msg: string;
      try {
        msg = JSON.parse(first).message || first;
      } catch {
        msg = first;
      }
      return String(msg).replace(/<[^>]+>/g, '').trim();
    }
    if (d?.exception) {
      const m = String(d.exception).split(':').slice(1).join(':').trim();
      if (m) return m;
    }
    if (typeof d?.message === 'string') return d.message;
  } catch {
    /* fall through */
  }
  return '';
}

class BackendError extends Error {}

async function frappePost(method: string, params: Record<string, unknown>, retry = true): Promise<any> {
  const r = await fetch(`/api/method/${method}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-Frappe-CSRF-Token': await csrf() },
    body: JSON.stringify(params),
  });
  const body = await r.json().catch(() => ({}));

  // A stale token after login/logout is normal — fetch a fresh one and retry once.
  if (!r.ok && body?.exc_type === 'CSRFTokenError' && retry) {
    resetCsrf();
    return frappePost(method, params, false);
  }

  if (!r.ok || body?.exc) throw new BackendError(frappeError(body) || `Request failed (${r.status})`);
  return body;
}

async function frappeGet(method: string, params: Record<string, unknown>): Promise<any> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    qs.set(k, typeof v === 'string' ? v : JSON.stringify(v));
  }
  const r = await fetch(`/api/method/${method}${qs.toString() ? `?${qs}` : ''}`, {
    credentials: 'include',
    headers: { Accept: 'application/json' },
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok || body?.exc) throw new BackendError(frappeError(body) || `Request failed (${r.status})`);
  return body;
}

// ─── demo query engine ───────────────────────────────────────────────────────

type Row = Record<string, any>;

/**
 * Phone number in the digits-with-country-code form wa.me requires.
 *
 * A bare 10-digit number has no country code and wa.me fails silently on those
 * — the tab opens to nothing and the store believes it messaged the customer.
 * Mirrors `_msisdn` in the hira app so both modes behave the same.
 */
const DEFAULT_COUNTRY_CODE =
  (import.meta.env.VITE_DEFAULT_COUNTRY_CODE as string) || '1';

export function normalizeMsisdn(raw: unknown): string {
  const s = String(raw ?? '').trim();
  let digits = s.replace(/\D/g, '');
  if (!digits) return '';

  if (s.startsWith('+')) return digits;
  if (s.startsWith('00')) return digits.replace(/^0+/, '');

  digits = digits.replace(/^0+/, '');
  const cc = DEFAULT_COUNTRY_CODE;
  if (digits.startsWith(cc) && digits.length > 10) return digits;
  return digits.length <= 10 ? cc + digits : digits;
}

/** Evaluate one Frappe filter triple against a row. */
function matchOne(row: Row, field: string, op: string, value: any): boolean {
  const v = row[field];
  switch (String(op).toLowerCase()) {
    case '=':
    case '==':
      // Frappe treats 0/false and undefined-on-a-flag as equivalent.
      if (typeof value === 'number' && (v === undefined || v === null)) return value === 0;
      return String(v ?? '') === String(value);
    case '!=':
      return String(v ?? '') !== String(value);
    case 'like':
      return new RegExp(String(value).replace(/%/g, '.*'), 'i').test(String(v ?? ''));
    case 'not like':
      return !new RegExp(String(value).replace(/%/g, '.*'), 'i').test(String(v ?? ''));
    case 'in':
      return (value as any[]).map(String).includes(String(v));
    case 'not in':
      return !(value as any[]).map(String).includes(String(v));
    case '>':
      return Number(v) > Number(value);
    case '<':
      return Number(v) < Number(value);
    case '>=':
      return Number(v) >= Number(value);
    case '<=':
      return Number(v) <= Number(value);
    default:
      return true;
  }
}

function applyFilters(rows: Row[], filters: unknown): Row[] {
  if (!filters) return rows;
  const triples: Array<[string, string, any]> = [];

  if (Array.isArray(filters)) {
    for (const f of filters as any[]) {
      if (Array.isArray(f)) {
        // ['field','=',v]  or  ['Doctype','field','=',v]
        if (f.length >= 4) triples.push([f[1], f[2], f[3]]);
        else if (f.length === 3) triples.push([f[0], f[1], f[2]]);
      }
    }
  } else if (typeof filters === 'object') {
    for (const [field, val] of Object.entries(filters as Row)) {
      if (Array.isArray(val) && val.length === 2) triples.push([field, val[0], val[1]]);
      else triples.push([field, '=', val]);
    }
  }
  return rows.filter(r => triples.every(([f, o, v]) => matchOne(r, f, o, v)));
}

function applyOrder(rows: Row[], orderBy: unknown): Row[] {
  if (!orderBy) return rows;
  let field = '';
  let dir = 'asc';
  if (typeof orderBy === 'string') {
    const [f, d] = orderBy.trim().split(/\s+/);
    field = f;
    dir = (d || 'asc').toLowerCase();
  } else if (typeof orderBy === 'object' && orderBy) {
    field = (orderBy as any).field;
    dir = String((orderBy as any).order || 'asc').toLowerCase();
  }
  if (!field) return rows;
  const sorted = [...rows].sort((a, b) => {
    const x = a[field];
    const y = b[field];
    if (typeof x === 'number' && typeof y === 'number') return x - y;
    return String(x ?? '').localeCompare(String(y ?? ''));
  });
  return dir.startsWith('desc') ? sorted.reverse() : sorted;
}

function pickFields(rows: Row[], fields: unknown): Row[] {
  if (!Array.isArray(fields) || !fields.length || (fields as string[]).includes('*')) return rows;
  const keep = (fields as string[]).map(f => String(f).replace(/^`?tab[^`]*`?\./, '').replace(/[`"]/g, ''));
  return rows.map(r => {
    const o: Row = {};
    for (const f of keep) if (f in r) o[f] = r[f];
    o.name = r.name; // Frappe always returns name
    return o;
  });
}

/** Rows backing each doctype in demo mode. */
function tableFor(doctype: string): Row[] {
  switch (doctype) {
    case 'Item':
      return db.allItems();
    case 'Coupon Code':
      return db.allCoupons();
    case 'Sales Order':
      return db.allOrders();
    case 'Customer':
      return db.allCustomers();
    case 'Company':
      return [{ name: 'The Hira Store' }];
    case 'Has Role': {
      const u = db.currentSession();
      return db.isAdmin(u) ? [{ name: 'demo-role', parent: u, role: 'System Manager' }] : [];
    }
    case 'User': {
      const u = db.currentSession();
      const doc = u ? db.getUser(u) : null;
      return doc ? [doc] : [];
    }
    default:
      return [];
  }
}

function demoGetList(params: Row): Row[] {
  const rows = tableFor(String(params.doctype));
  const filtered = applyFilters(rows, params.filters);
  const ordered = applyOrder(filtered, params.order_by ?? params.orderBy);
  const limit = Number(params.limit ?? params.limit_page_length ?? 0);
  const start = Number(params.limit_start ?? 0);
  const sliced = limit > 0 ? ordered.slice(start, start + limit) : ordered.slice(start);
  return pickFields(sliced, params.fields);
}

function demoGetDoc(doctype: string, name: string): Row {
  const row = tableFor(doctype).find(r => String(r.name) === String(name));
  if (!row) throw new BackendError(`${doctype} ${name} not found`);
  return row;
}

// ─── demo method router ──────────────────────────────────────────────────────

function demoCall(method: string, params: Row): any {
  // On a store that has a real backend, an outage must look like an outage.
  // Faking these is worse than failing: the shopper walks away believing an
  // order exists.
  if (isDegraded() && NEVER_FAKE.has(method)) throw new BackendError(STORE_UNAVAILABLE);

  switch (method) {
    case 'ping':
      return { message: 'pong' };

    // ── auth ──
    case 'login': {
      const { user, full_name } = db.login(String(params.usr), String(params.pwd));
      return { message: 'Logged In', full_name, user };
    }
    case 'logout':
      db.logout();
      return { message: 'Logged Out' };
    case 'frappe.auth.get_logged_user': {
      const u = db.currentSession();
      if (!u) throw new BackendError('Not permitted');
      return { message: u };
    }
    case 'frappe.core.doctype.user.user.sign_up': {
      db.signup(String(params.email), String(params.full_name), String(params.password || 'hira123'));
      return { message: [1, 'Account created successfully'] };
    }

    // ── generic doc access ──
    case 'frappe.client.get_list':
      return { message: demoGetList(params) };
    case 'frappe.client.get':
      return { message: demoGetDoc(String(params.doctype), String(params.name)) };
    case 'frappe.client.insert': {
      const doc = (params.doc ?? params) as Row;
      if (doc.doctype === 'Coupon Code') return { message: db.upsertCoupon(doc as any) };
      return { message: db.upsertItem(doc as any) };
    }
    case 'frappe.client.set_value': {
      const doctype = String(params.doctype);
      const name = String(params.name);
      const patch =
        params.fieldname && typeof params.fieldname === 'object'
          ? (params.fieldname as Row)
          : { [String(params.fieldname)]: params.value };
      if (doctype === 'Sales Order' && patch.status) {
        db.updateOrderStatus(name, String(patch.status));
        return { message: demoGetDoc(doctype, name) };
      }
      if (doctype === 'Coupon Code') return { message: db.upsertCoupon({ ...demoGetDoc(doctype, name), ...patch } as any) };
      return { message: db.upsertItem({ ...demoGetDoc(doctype, name), ...patch, name } as any) };
    }
    case 'frappe.client.delete': {
      const doctype = String(params.doctype);
      const name = String(params.name);
      if (doctype === 'Coupon Code') db.deleteCoupon(name);
      else db.deleteItem(name);
      return { message: 'ok' };
    }

    // ── storefront ──
    case 'hira.api.bookings.get_slots':
      return { message: { slots: [] } };
    case 'hira.api.bookings.create_booking': {
      const nm = String(params.customer_name || '').trim();
      if (!nm) throw new BackendError('Please tell us your name');
      const ph = String(params.phone || '').replace(/[^0-9+]/g, '');
      if (ph.replace(/\D/g, '').length < 7) throw new BackendError('Enter a valid phone number');
      const b = db.createBooking({ ...params, customer_name: nm, phone: ph } as any);
      return { message: { booking_id: b.name, status: b.status } };
    }
    case 'hira.api.contact.submit_contact': {
      if (!String(params.full_name || '').trim()) throw new BackendError('Please tell us your name');
      if (!/.+@.+\..+/.test(String(params.email || ''))) throw new BackendError('Please enter a valid email address so we can reply');
      if (String(params.message || '').trim().length < 10) throw new BackendError('Please write a little more so we know how to help');
      return { message: { ok: true } };
    }
    case 'hira.api.bookings.list_bookings':
      return { message: db.allBookings() };
    case 'hira.api.bookings.whatsapp_message': {
      const bk = db.allBookings().find(x => x.name === String(params.name));
      if (!bk) throw new BackendError('Booking not found');
      // wa.me needs a country code; a bare local number silently fails to open.
      const digits = normalizeMsisdn(bk.phone);
      if (!digits) throw new BackendError('This booking has no usable phone number');
      const first = (bk.customer_name || 'there').split(' ')[0];
      const when = bk.preferred_date
        ? `${bk.preferred_date}${bk.preferred_time ? ', ' + bk.preferred_time : ''}`
        : 'a time that suits you';
      const text =
        `Hi ${first}, this is The Hira Store. Your video call is confirmed for ${when}. ` +
        `Reference ${bk.name}.`;
      return {
        message: { phone: digits, text, url: `https://wa.me/${digits}?text=${encodeURIComponent(text)}` },
      };
    }
    case 'hira.api.bookings.set_booking_status': {
      db.setBookingStatus(String(params.name), String(params.status));
      return { message: { name: params.name, status: params.status } };
    }
    case 'hira.api.coupons.list_public_coupons':
      return {
        message: db.allCoupons().map(c => ({
          code: c.coupon_code,
          description: c.description,
          discount_percentage: c.discount_percentage,
          minimum_amount: c.minimum_amount,
        })),
      };
    case 'hira.api.coupons.validate_coupon': {
      const code = String(params.code || '').trim().toUpperCase();
      const subtotal = Number(params.subtotal || 0);
      const c = db.allCoupons().find(x => x.coupon_code.toUpperCase() === code);
      if (!c) throw new BackendError('Invalid coupon code');
      if (c.valid_upto && c.valid_upto < new Date().toISOString().slice(0, 10)) {
        throw new BackendError('This coupon code has expired');
      }
      if (c.minimum_amount && subtotal < c.minimum_amount) {
        throw new BackendError(`Minimum order $${c.minimum_amount} required for this code`);
      }
      return {
        message: {
          code: c.coupon_code,
          discount_percentage: c.discount_percentage,
          minimum_amount: c.minimum_amount,
          discount: Math.round(subtotal * c.discount_percentage) / 100,
        },
      };
    }
    case 'hira.api.products.get_public_item': {
      const it = db.getItem(String(params.name));
      if (!it || it.disabled) throw new BackendError('Product not found');
      return { message: it };
    }
    case 'hira.api.products.get_public_items': {
      const limit = Number(params.limit || 200);
      return { message: db.allItems().filter(i => !i.disabled).slice(0, limit) };
    }

    // ── payments / orders ──
    case 'hira.api.payments.get_payment_config':
      // Demo mode has no gateway and takes no money. Saying so lets the payment
      // page label itself honestly rather than imitating a real card form.
      return { message: { available: false, reason: 'demo_mode' } };
    case 'hira.api.payments.create_card_order': {
      const order = db.createOrder({
        customer: JSON.parse(String(params.customer || '{}')),
        cart: JSON.parse(String(params.cart_items || '[]')),
        discount: Number(params.discount || 0),
        shipping: Number(params.shipping || 0),
        couponCode: String(params.coupon_code || ''),
        paymentMethod: 'Demo Card',
        paymentId: String(params.source_id || ''),
      });
      return { message: { order_id: order.name, payment_id: order.payment_id } };
    }
    case 'hira.api.orders.get_my_orders':
      return { message: db.ordersFor(db.currentSession()) };

    case 'upload_file': {
      const f = params.__file as { name: string; dataUrl: string } | undefined;
      if (!f) throw new BackendError('No file provided');
      return { message: { file_url: db.saveFile(f.name, f.dataUrl) } };
    }

    default:
      throw new BackendError(`"${method}" is not available in demo mode`);
  }
}

// ─── public API ──────────────────────────────────────────────────────────────

export interface CallOptions {
  /** HTTP verb to use against a real Frappe backend. Ignored in demo mode. */
  method?: 'GET' | 'POST';
}

/**
 * Invoke a backend method, whichever backend is live.
 *
 * Falls back to demo automatically if Frappe turns out to be unreachable
 * mid-session (bench restart, VPN drop) — not just at startup.
 */
export async function call(
  path: string,
  params: Record<string, unknown> = {},
  opts: CallOptions = {}
): Promise<any> {
  const mode = await detectMode();

  if (mode === 'demo') return demoCall(path, params);

  try {
    return opts.method === 'GET' ? await frappeGet(path, params) : await frappePost(path, params);
  } catch (e) {
    // A thrown BackendError is a real answer from a live backend (bad password,
    // validation failure) — surface it. Anything else means the transport died,
    // so drop to demo rather than showing the user a dead screen.
    //
    // `demoCall` refuses the writes that matter once a real backend has been
    // seen, so a checkout whose connection drops mid-flight now reports an
    // outage instead of returning a confirmation for an order that does not
    // exist. Reads still fall through to the bundled catalogue.
    if (e instanceof BackendError) throw e;
    if (leaving) throw e;

    // One dropped request is not an outage. Ask the bench directly, patiently,
    // before deciding: if it answers, this was a blip — a read is simply sent
    // again; a write is not, since it may have landed, and the shopper is
    // asked to retry instead. Payments carry an idempotency key, so a retried
    // Pay can never charge twice.
    const recheck = (async (): Promise<Mode> => cacheMode(await probe(PROBE_RETRY_TIMEOUT_MS)))();
    modePromise = recheck;
    if ((await recheck) === 'frappe') {
      if (opts.method === 'GET') return frappeGet(path, params);
      throw new BackendError('The connection dropped before we heard back. Please try again.');
    }
    return demoCall(path, params);
  }
}

/** Convenience wrappers mirroring the shapes the pages already use. */
export const api = {
  getList: (doctype: string, args: Record<string, unknown> = {}) =>
    call('frappe.client.get_list', { doctype, ...args }).then(r => (r.message ?? []) as Row[]),

  getDoc: (doctype: string, name: string) =>
    call('frappe.client.get', { doctype, name }).then(r => r.message as Row),

  setValue: (doctype: string, name: string, fieldname: Record<string, unknown>) =>
    call('frappe.client.set_value', { doctype, name, fieldname }).then(r => r.message as Row),

  insert: (doc: Record<string, unknown>) =>
    call('frappe.client.insert', { doc }).then(r => r.message as Row),

  remove: (doctype: string, name: string) => call('frappe.client.delete', { doctype, name }),
};

export { db };

// ─── order placement ─────────────────────────────────────────────────────────

export interface PlaceOrderInput {
  customer: Record<string, string>;
  cart: Array<{ id: string; name: string; price: number; qty: number; image: string }>;
  subtotal: number;
  discount: number;
  shipping: number;
  total: number;
  couponCode?: string;
  /** Single-use card token from Square's Web Payments SDK. */
  sourceId?: string;
  /**
   * Stable for one attempt at one basket, so a double-clicked Pay button or a
   * retried request cannot charge the card twice. Regenerate it only when the
   * shopper genuinely retries — Square replays the original result for a
   * repeated key, which would otherwise return the old decline.
   */
  idempotencyKey?: string;
}

export interface PlacedOrder {
  orderId: string;
  paymentId: string;
  paymentLabel: string;
  receiptUrl?: string;
}

/**
 * Book the order against whichever backend is live.
 *
 * In demo mode this always succeeds and persists locally. Against a real
 * backend a failure is surfaced rather than swallowed — a customer must never
 * see a confirmation for an order the merchant will never receive.
 */
export async function placeOrder(input: PlaceOrderInput): Promise<PlacedOrder> {
  const mode = await detectMode();

  if (mode === 'demo') {
    const order = db.createOrder({
      customer: input.customer,
      cart: input.cart,
      discount: input.discount,
      shipping: input.shipping,
      couponCode: input.couponCode,
      paymentMethod: 'Demo Card',
      paymentId: input.sourceId,
    });
    return { orderId: order.name, paymentId: order.payment_id, paymentLabel: 'Demo Card' };
  }

  // The total goes up as `expected_total` only — the server prices the basket
  // from its own records and refuses if the two disagree, so the shopper is
  // never charged a figure they weren't shown, and a tampered request is
  // rejected rather than obeyed.
  const res = await call('hira.api.payments.create_card_order', {
    customer: JSON.stringify(input.customer),
    cart_items: JSON.stringify(input.cart),
    coupon_code: input.couponCode || '',
    source_id: input.sourceId,
    idempotency_key: input.idempotencyKey,
    expected_total: input.total,
  });

  const m = res?.message;
  if (!m?.order_id) throw new Error('The payment went through but the order could not be created. Please contact us.');
  return {
    orderId: m.order_id,
    paymentId: m.payment_id,
    paymentLabel: m.payment_method || 'Card',
    receiptUrl: m.receipt_url,
  };
}

// ─── homepage curation ───────────────────────────────────────────────────────

const HP_LOCAL_KEY = 'hs_homepage_config';

export interface HomepageConfig {
  /** Item names shown in "Most Loved Pieces", in the order the admin picked. */
  ml: string[];
  /** Item names shown in "New Arrivals". */
  na: string[];
  /**
   * Instagram post URLs for "Spotted in Hira".
   *
   * Published with the rest of this config rather than kept in localStorage,
   * which is where it used to live — so the posts the shop added showed on the
   * admin's own browser and on no visitor's.
   */
  ig?: string[];
  /** Settings → Social Media. Absent entries fall back to the store's own accounts (lib/contact.ts). */
  social?: SocialLinks;
  /**
   * Admin → Shop Order: pinned item codes per shop section (lib/shopOrder.ts).
   * When saving, a section set to null goes back to the built-in picks.
   */
  shop_order?: Record<string, string[] | null>;
}

/**
 * Apply a save to a settings object the way the backend does: only the
 * sections given change, and shop_order merges section by section.
 */
export function mergeSettings(base: HomepageConfig, changes: Partial<HomepageConfig>): HomepageConfig {
  const next: HomepageConfig = { ...base, ...changes };
  if (changes.shop_order) {
    const order = { ...(base.shop_order || {}) };
    for (const [section, codes] of Object.entries(changes.shop_order)) {
      if (codes === null) delete order[section];
      else order[section] = codes;
    }
    next.shop_order = order;
  }
  return next;
}

export interface SocialLinks {
  instagram?: string;
  facebook?: string;
  pinterest?: string;
  tiktok?: string;
  whatsapp?: string;
}

/** The settings as last fetched or saved on this device, read synchronously. */
export function cachedHomepageConfig(): HomepageConfig | null {
  try {
    return JSON.parse(localStorage.getItem(HP_LOCAL_KEY) || 'null') as HomepageConfig | null;
  } catch {
    return null;
  }
}

/** Tells the footer and contact buttons to re-read the links. */
function announce() {
  window.dispatchEvent(new Event('hs_social_updated'));
}

/**
 * Read the admin's published settings: homepage curation and social links.
 *
 * On a live backend these live in the database (hira's Hira Store Settings),
 * so every visitor sees the same; localStorage is the offline cache and the
 * demo-mode store.
 *
 * Fetched once per page load and shared (the footer and the home page both
 * ask); `fresh` refetches, for the admin to merge into before publishing.
 */
let homepageConfigLoad: Promise<HomepageConfig | null> | null = null;

export function getHomepageConfig(fresh = false): Promise<HomepageConfig | null> {
  if (fresh || !homepageConfigLoad) homepageConfigLoad = fetchHomepageConfig();
  return homepageConfigLoad;
}

async function fetchHomepageConfig(): Promise<HomepageConfig | null> {
  const local = cachedHomepageConfig();

  if ((await detectMode()) === 'demo') return local;

  // The settings live in the database (hira's Hira Store Settings).
  try {
    const res = await call('hira.api.settings.get_store_settings', {}, { method: 'GET' });
    const cfg = res?.message;
    if (cfg && typeof cfg === 'object') {
      cacheHomepageConfig(cfg as HomepageConfig);
      return cfg as HomepageConfig;
    }
  } catch (err) {
    // A hiccup keeps the cached copy. Only a backend from before
    // hira.api.settings falls through to the file it used to publish.
    if (!isMissingMethod(err)) return local;
  }

  try {
    const r = await fetch(`/files/homepage_config.json?t=${Date.now()}`, { credentials: 'include' });
    if (!r.ok) return local;
    const cfg = await r.json();
    if (cfg && (Array.isArray(cfg.ml) || Array.isArray(cfg.na) || Array.isArray(cfg.ig) || cfg.social)) {
      localStorage.setItem(HP_LOCAL_KEY, JSON.stringify(cfg));
      announce();
      return cfg as HomepageConfig;
    }
  } catch {
    /* keep whatever we cached — never wipe a good config on a network blip */
  }
  return local;
}

/** Frappe's answer for a whitelisted method this backend doesn't have yet. */
export function isMissingMethod(err: unknown): boolean {
  return /Failed to get method/i.test(String((err as Error)?.message || err));
}

export function cacheHomepageConfig(cfg: HomepageConfig): void {
  try {
    localStorage.setItem(HP_LOCAL_KEY, JSON.stringify(cfg));
  } catch {
    /* best effort */
  }
  announce();
}

/** Products for the storefront, newest first. Works in both modes. */
export async function getStorefrontItems(limit = 200): Promise<Row[]> {
  const res = await call('hira.api.products.get_public_items', { limit }, { method: 'GET' }).catch(
    () => null
  );
  if (Array.isArray(res?.message) && res.message.length) return res.message as Row[];

  // The custom `hira` app isn't installed on every bench — fall back to the
  // stock Item list, which any ERPNext site can answer.
  return api.getList('Item', {
    fields: [
      'name', 'item_name', 'item_group', 'standard_rate', 'image',
      'custom_item_images', 'custom_is_featured', 'custom_material',
      'custom_short_description', 'weight_per_unit', 'disabled',
    ],
    filters: [['disabled', '=', 0], ['is_sales_item', '=', 1]],
    order_by: 'modified desc',
    // frappe.client.get_list reads limit_page_length; `limit` alone caps at 20.
    limit,
    limit_page_length: limit,
  });
}

/**
 * One product, guest-readable.
 *
 * Frappe's Item doctype is not readable by Guest, so a plain `frappe.client.get`
 * returns nothing for a logged-out shopper. The `hira` app exposes a whitelisted
 * endpoint over a safe field list; this falls back to the raw doc for benches
 * without that app, and finally to the bundled catalogue.
 */
export async function getStorefrontItem(name: string): Promise<Row | null> {
  const decoded = decodeURIComponent(name);

  // "Product not found" from the hira app is the answer. Only a bench without
  // the app (or an outage) falls through to the stock Item read, which a guest
  // can't make anyway — it only added a 403 to the console for every dead link.
  let gone = false;
  const viaApp = await call('hira.api.products.get_public_item', { name: decoded }, { method: 'GET' })
    .then(r => r?.message as Row | undefined)
    .catch((e: unknown) => { gone = /not found|does not exist/i.test(String((e as Error)?.message || e)); return undefined; });
  if (viaApp) return viaApp;
  if (gone) return null;

  return api.getDoc('Item', decoded).catch(() => null);
}

/**
 * Order history for the signed-in shopper. Falls back to the demo store.
 */
export async function getMyOrders(): Promise<Row[]> {
  const res = await call('hira.api.orders.get_my_orders', {}, { method: 'GET' }).catch(() => null);
  if (Array.isArray(res?.message)) return res.message as Row[];
  return [];
}

// ─── coupons ─────────────────────────────────────────────────────────────────

export interface CouponResult {
  code: string;
  discount: number;
  discount_percentage: number;
  minimum_amount: number;
}

/**
 * Validate a coupon and get the money amount to subtract.
 *
 * Validation belongs on the server: guests can't read `Coupon Code`, and
 * ERPNext stores the percentage on the linked Pricing Rule rather than on the
 * coupon itself — reading `discount_percentage` off the coupon doc (as the
 * pages used to) always yielded 0.
 */
export async function validateCoupon(code: string, subtotal: number): Promise<CouponResult> {
  const trimmed = code.trim();
  if (!trimmed) throw new Error('Enter a coupon code');

  const res = await call(
    'hira.api.coupons.validate_coupon',
    { code: trimmed, subtotal },
    { method: 'GET' }
  );
  const m = res?.message as CouponResult | undefined;
  if (!m) throw new Error('Invalid coupon code');
  return m;
}

// ─── video call bookings ─────────────────────────────────────────────────────

export interface BookingInput {
  customer_name: string;
  phone: string;
  email?: string;
  preferred_date?: string;
  preferred_time?: string;
  notes?: string;
}

export interface BookingRow extends Row {
  name: string;
  customer_name: string;
  phone: string;
  status: string;
}

/** Time slots the store offers, from the backend where one is available. */
export async function getBookingSlots(): Promise<string[]> {
  const res = await call('hira.api.bookings.get_slots', {}, { method: 'GET' }).catch(() => null);
  const slots = res?.message?.slots;
  return Array.isArray(slots) && slots.length ? (slots as string[]) : [];
}

/** Request a video call. Works for guests — this is a first point of contact. */
export async function createBooking(input: BookingInput): Promise<{ booking_id: string }> {
  const res = await call('hira.api.bookings.create_booking', { ...input });
  const m = res?.message;
  if (!m?.booking_id) throw new Error('We could not record your request. Please try again.');
  return m;
}

/** Bookings for the admin panel. */
export async function listBookings(limit = 100): Promise<BookingRow[]> {
  const res = await call('hira.api.bookings.list_bookings', { limit }, { method: 'GET' }).catch(() => null);
  return Array.isArray(res?.message) ? (res.message as BookingRow[]) : [];
}

export async function setBookingStatus(name: string, status: string) {
  return call('hira.api.bookings.set_booking_status', { name, status });
}

/**
 * Pre-filled WhatsApp link for confirming a booking with the customer.
 *
 * Sending WhatsApp automatically needs the Business API and a paid provider;
 * a click-to-send link needs nothing and reaches them on the channel they use.
 */
export async function bookingWhatsappLink(
  name: string,
  kind: 'confirmed' | 'followup' = 'confirmed'
): Promise<string> {
  const res = await call('hira.api.bookings.whatsapp_message', { name, kind }, { method: 'GET' })
    .catch(() => null);
  return res?.message?.url || '';
}

// ─── contact form ────────────────────────────────────────────────────────────

/** The topics hira.api.contact.TOPICS files as a Lead's request type. */
export const CONTACT_TOPICS = [
  'General question',
  'A product',
  'Custom or bespoke piece',
  'My order',
  'Wholesale',
  'Feedback',
] as const;

export interface ContactInput {
  full_name: string;
  email: string;
  phone?: string;
  topic?: string;
  message: string;
  /** Honeypot. Always empty from a person. */
  website?: string;
}

/** Send a contact-form message; the backend saves it as an ERPNext Lead. */
export async function submitContact(input: ContactInput): Promise<void> {
  const res = await call('hira.api.contact.submit_contact', { ...input });
  if (!res?.message?.ok) throw new Error('We could not send your message. Please try again.');
}

/**
 * Active coupons with their real discount and minimum spend.
 *
 * ERPNext's `Coupon Code` has no `minimum_amount` field — asking for it makes
 * the whole query fail with a DataError, which is why the admin's Offers tab
 * came back empty. Both numbers live on the linked Pricing Rule, and the `hira`
 * app resolves them.
 */
export async function listCoupons(): Promise<Row[]> {
  const res = await call('hira.api.coupons.list_public_coupons', {}, { method: 'GET' }).catch(() => null);
  return Array.isArray(res?.message) ? (res.message as Row[]) : [];
}
