import { test, expect, type Page } from '@playwright/test';
import { ADMIN, PREFIX, apiSession, call, signIn, watchErrors } from './helpers';

/** The owner's side: the admin panel, against the live records on the bench. */

async function openAdmin(page: Page) {
  await signIn(page, { email: ADMIN.usr, password: ADMIN.pwd });
  await page.goto('/admin');
  await expect(page.getByText('Total Revenue')).toBeVisible();
}

async function section(page: Page, name: string) {
  await page.locator('.sb-nav').getByRole('button', { name: new RegExp(`^${name}`) }).click();
}

test('dashboard: totals, recent orders and the way back to the shop', async ({ page }) => {
  const watch = watchErrors(page);
  await openAdmin(page);
  await expect(page.getByText('Total Products')).toBeVisible();
  await expect(page.getByText('Total Orders')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Recent Orders' })).toBeVisible();
  // The navbar offers the panel to the owner.
  await expect(page.getByRole('link', { name: 'Admin Panel' }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'View Site' })).toHaveAttribute('href', '/');
  watch.expectClean();
});

test('sidebar works from the keyboard', async ({ page }) => {
  await openAdmin(page);
  const products = page.locator('.sb-nav').getByRole('button', { name: /^Products/ });
  await products.focus();
  await page.keyboard.press('Enter');
  await expect(products).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('textbox', { name: 'Search products…' })).toBeVisible();
});

test('products: the catalogue is listed and searchable', async ({ page }) => {
  await openAdmin(page);
  await section(page, 'Products');
  const search = page.getByRole('textbox', { name: 'Search products…' });
  await search.fill('THSN023');
  await expect(page.getByText('Bridal Kemp Jadau majestic necklace').first()).toBeVisible();

  await page.getByRole('button', { name: 'Add Product' }).click();
  await expect(page.getByRole('heading', { name: /Add (New )?Product/ })).toBeVisible();
  await page.keyboard.press('Escape');
});

test('products: every photo in the list actually loads', async ({ page }) => {
  await openAdmin(page);
  await section(page, 'Products');
  const imgs = page.locator('img.prod-img');
  await expect(imgs.first()).toBeVisible();
  await page.waitForLoadState('networkidle');
  // Items store a bare file name (THSE001.jpeg). Used as the src it fetched the
  // storefront's page instead, and the error handler swapped in the ✦ placeholder.
  // The list lazy-loads, so load the first two dozen before judging them.
  const shown = await imgs.evaluateAll(list => Promise.all(list.slice(0, 24).map(async i => {
    const img = i as HTMLImageElement;
    img.loading = 'eager';
    await img.decode().catch(() => {});
    return { src: img.currentSrc || img.src, ok: img.complete && img.naturalWidth > 0 };
  })));
  expect(shown.length).toBeGreaterThan(0);
  expect(shown.filter(i => !i.ok || i.src.startsWith('data:')), 'placeholders or broken photos').toEqual([]);
  expect(shown.every(i => /\/catalog_images\/|\/files\//.test(i.src))).toBe(true);
});

test('homepage: saving publishes the selection the home page reads', async ({ page, request }) => {
  await openAdmin(page);
  await section(page, 'Homepage');
  await expect(page.getByRole('heading', { name: 'Most Loved Pieces' })).toBeVisible();
  // Saving with nothing ticked keeps the default picks; it lands in the
  // database, where every visitor's storefront reads it.
  await Promise.all([
    page.waitForResponse(r => r.url().includes('hira.api.settings.save_store_settings') && r.ok()),
    page.getByRole('button', { name: 'Save Homepage' }).click(),
  ]);
  const body = (await (await request.get(SETTINGS_API)).json()).message;
  expect(Array.isArray(body.ml) && Array.isArray(body.na)).toBe(true);
});

test('orders: listed with customer, amount and status, and searchable', async ({ page }) => {
  await openAdmin(page);
  await section(page, 'Orders');
  const rows = page.locator('table tbody tr');
  await expect(rows.first()).toBeVisible();
  const firstId = (await rows.first().locator('td').first().textContent())!.trim();
  expect(firstId).toMatch(/^SAL-ORD-/);
  await page.getByRole('textbox', { name: 'Search by order ID or customer…' }).fill(firstId);
  await expect(rows).toHaveCount(1);
});

test('customers are listed', async ({ page }) => {
  await openAdmin(page);
  await section(page, 'Customers');
  await expect(page.getByRole('heading', { name: 'All Customers' })).toBeVisible();
  await expect(page.locator('table tbody tr').first()).toBeVisible();
});

test('video calls: a new request shows up and its status can be changed', async ({ page, baseURL }) => {
  const guest = await apiSession(baseURL!);
  const name = `${PREFIX} Admin Check ${Date.now().toString(36)}`;
  const made = await call(guest, 'hira.api.bookings.create_booking', {
    customer_name: name, phone: '+1 408 555 0199', email: `${PREFIX}-admin@example.com`,
    preferred_date: new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10),
    preferred_time: '', notes: 'admin e2e',
  });
  expect(made.status).toBe(200);
  const ref = made.body.message.booking_id as string;
  await guest.dispose();

  await openAdmin(page);
  await section(page, 'Video Calls');
  const row = page.locator('table tbody tr').filter({ hasText: ref });
  await expect(row).toContainText(name);
  await row.getByRole('combobox').selectOption('Confirmed');
  await expect(page.getByText('Status updated')).toBeVisible();

  await page.reload();
  await section(page, 'Video Calls');
  await expect(page.locator('table tbody tr').filter({ hasText: ref }).getByRole('combobox')).toHaveValue('Confirmed');
});

test('offers: coupons are listed; one can be created and deleted', async ({ page, baseURL }) => {
  await openAdmin(page);
  await section(page, 'Offers');
  await expect(page.locator('table tbody tr').filter({ hasText: 'HIRA30' })).toBeVisible();

  const code = 'E2EUI' + Date.now().toString(36).toUpperCase().slice(-5);
  await page.getByRole('textbox', { name: 'SAVE20' }).fill(code);
  const nums = page.getByRole('spinbutton');
  await nums.nth(0).fill('15');
  await nums.nth(1).fill('50');                                    // minimum order
  const until = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
  await page.locator('input[type=date]').nth(1).fill(until);
  await page.getByRole('button', { name: 'Create Coupon Code' }).click();
  const row = page.locator('table tbody tr').filter({ hasText: code });
  await expect(row).toBeVisible();

  // The new code works at the till, minimum included.
  const guest = await apiSession(baseURL!);
  const priced = await call(guest, 'hira.api.coupons.validate_coupon', { code, subtotal: 100 }, 'GET');
  expect(priced.body.message?.discount).toBe(15);
  const under = await call(guest, 'hira.api.coupons.validate_coupon', { code, subtotal: 40 }, 'GET');
  expect(JSON.stringify(under.body)).toContain('Minimum order $50');
  await guest.dispose();

  await row.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).last().click();
  await expect(page.locator('table tbody tr').filter({ hasText: code })).toHaveCount(0);
});

test('settings show the live backend', async ({ page }) => {
  await openAdmin(page);
  await section(page, 'Settings');
  await expect(page.getByText('Frappe / ERPNext')).toBeVisible();
});

const SETTINGS_API = '/api/method/hira.api.settings.get_store_settings';

/** Save Social Links, and wait for the database to have it. */
async function publish(page: Page) {
  await Promise.all([
    page.waitForResponse(r => r.url().includes('hira.api.settings.save_store_settings') && r.ok()),
    page.getByRole('button', { name: 'Save Social Links' }).click(),
  ]);
}

test('social links: a fresh admin browser shows what visitors see, and a saved link reaches every visitor', async ({ page, browser }) => {
  await openAdmin(page);
  // Nothing about the store's settings in this browser, as on any new device.
  await page.evaluate(() => localStorage.removeItem('hs_homepage_config'));
  await page.reload();
  await section(page, 'Settings');

  const field = (ph: string) => page.getByPlaceholder(ph);
  // Visitors get Instagram and WhatsApp out of the box, so the form must say so.
  await expect(field('https://instagram.com/yourhandle')).toHaveValue(/instagram\.com\//);
  await expect(field('https://wa.me/919876543210')).toHaveValue(/wa\.me\/\d{10,}/);

  const published = async () => (await (await page.request.get(SETTINGS_API)).json()).message;
  const before = await published();

  const facebook = `https://facebook.com/e2e-hira-${Date.now().toString(36)}`;
  await field('https://facebook.com/yourpage').fill(facebook);
  await publish(page);

  // Only the links changed: the homepage picks and posts are untouched.
  const after = await published();
  expect(after.social.facebook).toBe(facebook);
  for (const k of ['ml', 'na', 'ig']) expect(after[k] ?? [], k).toEqual(before[k] ?? []);

  // A different browser, with nothing saved, gets the link from the server.
  const visitor = await browser.newPage();
  await visitor.goto('/about');
  await expect(visitor.getByRole('contentinfo').getByRole('link', { name: 'Facebook' })).toHaveAttribute('href', facebook);

  // Removing it is published the same way.
  await page.getByRole('button', { name: 'Remove' }).nth(1).click();
  await expect(field('https://facebook.com/yourpage')).toHaveValue('');
  await publish(page);
  await visitor.reload();
  await expect(visitor.getByRole('contentinfo').getByRole('link', { name: 'Instagram' })).toBeVisible();
  await expect(visitor.getByRole('contentinfo').getByRole('link', { name: 'Facebook' })).toHaveCount(0);
  await visitor.close();
});

test('instagram posts: the admin slots hold the posts the home page shows', async ({ page }) => {
  await openAdmin(page);
  await page.evaluate(() => localStorage.removeItem('hs_homepage_config'));
  await page.goto('/');
  const firstEmbed = await page.locator('.ig-embed-item iframe').first().getAttribute('src');
  const postId = firstEmbed!.match(/\/(p|reel)\/([^/]+)/)![2];

  await page.goto('/admin');
  await expect(page.getByText('Total Revenue')).toBeVisible();
  await section(page, 'Settings');
  const slots = page.locator('input[placeholder*="instagram.com/p/"]');
  await expect(slots.first()).toHaveValue(new RegExp(postId));
});
