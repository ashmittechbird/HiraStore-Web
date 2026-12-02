import { test, expect, type Page } from '@playwright/test';
import { ADMIN, apiSession, call, freshStorage, signIn } from './helpers';
import shopOrder from '../src/data/shop-order.json';
import photoQuality from '../src/data/photo-quality.json';

/** What a shopper sees first, and what they're told when the cart changes. */

test.beforeEach(async ({ page }) => { await freshStorage(page); });

const codes = (page: Page) =>
  page.getByRole('list', { name: 'Products' }).getByRole('listitem').evaluateAll(cards => cards.map(c => c.getAttribute('data-id')));

test.describe('cart notifications', () => {
  test('adding to the cart says so, with a way to the cart', async ({ page }) => {
    await page.goto('/product/THSE001');
    await page.getByRole('button', { name: /^Add to Cart/ }).first().click();
    const note = page.getByRole('status').filter({ hasText: 'Added to cart' });
    await expect(note).toBeVisible();
    await expect(note).toContainText('Pure silver earrings with pink meenakari details');
    await note.getByRole('link', { name: 'View cart' }).click();
    await expect(page).toHaveURL(/\/cart$/);
  });

  test('removing from the cart says so, and Undo puts it back', async ({ page }) => {
    await page.goto('/product/THSE001');
    await page.getByRole('button', { name: /^Add to Cart/ }).first().click();
    await page.goto('/cart');
    await page.getByRole('button', { name: 'Remove' }).click();
    const note = page.getByRole('status').filter({ hasText: 'Removed from cart' });
    await expect(note).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remove' })).toHaveCount(0);
    await note.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByRole('button', { name: 'Remove' })).toHaveCount(1);
  });

  test('adding from a shop card says so too', async ({ page }) => {
    await page.goto('/shop');
    const first = page.getByRole('list', { name: 'Products' }).getByRole('listitem').first();
    await first.hover();
    await first.getByRole('button', { name: /Add to Cart/i }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Added to cart' })).toBeVisible();
  });
});

test.describe('which pieces a section opens on', () => {
  for (const section of ['All', 'Earrings', 'Necklaces']) {
    test(`${section} opens on its hand-picked pieces, then the sharpest photos`, async ({ page }) => {
      await page.goto(section === 'All' ? '/shop' : `/shop?cat=${encodeURIComponent(section)}`);
      await expect(page.getByRole('list', { name: 'Products' }).getByRole('listitem').first()).toBeVisible();
      const shown = (await codes(page)) as string[];
      const lead = (shopOrder as Record<string, string[]>)[section].slice(0, 10);
      expect(shown.slice(0, lead.length)).toEqual(lead);
      // 0 sharp … 3 worst: no blurrier photo comes before a sharper one.
      const grades = shown.map(c => (photoQuality as Record<string, number>)[c] ?? 0);
      expect(grades).toEqual([...grades].sort((a, b) => a - b));
    });
  }

  test('Shop Order: a piece pinned in Earrings leads Earrings, and All is left alone', async ({ page, baseURL }) => {
    const code = 'THSE157';   // not in the built-in Earrings picks
    const admin = await apiSession(baseURL!, ADMIN);
    try {
      await signIn(page, { email: ADMIN.usr, password: ADMIN.pwd });
      await page.goto('/admin');
      await page.locator('.sb-nav').getByRole('button', { name: /^Shop Order/ }).click();
      await page.getByRole('tab', { name: 'Earrings' }).click();
      await expect(page.getByText('Built-in picks')).toBeVisible();
      const shopper = await page.context().newPage();
      await shopper.goto('/shop?cat=Earrings');
      const opensOn = await shopper.getByRole('list', { name: 'Products' }).getByRole('listitem').first().getAttribute('data-id');
      await shopper.close();

      await page.getByRole('searchbox', { name: 'Find a piece to pin' }).fill(code);
      await page.getByRole('list', { name: 'Other pieces' }).getByRole('button', { name: 'Pin' }).click();
      const up = page.getByRole('button', { name: `Move ${code} up` });
      while (await up.isEnabled()) await up.click();
      await expect(page.getByRole('list', { name: 'Pinned pieces' }).getByRole('listitem').first()).toContainText(code);

      await Promise.all([
        page.waitForResponse(r => r.url().includes('save_store_settings') && r.ok()),
        page.getByRole('button', { name: 'Save order' }).click(),
      ]);
      await expect(page.getByText('Arranged by you')).toBeVisible();

      // Shoppers: first in Earrings…
      await page.goto('/shop?cat=Earrings');
      await expect(page.getByRole('list', { name: 'Products' }).getByRole('listitem').first()).toHaveAttribute('data-id', code);
      // …and All still opens on its own picks.
      await page.goto('/shop');
      await expect(page.getByRole('list', { name: 'Products' }).getByRole('listitem').first())
        .toHaveAttribute('data-id', (shopOrder as Record<string, string[]>).All[0]);

      // Reset puts the built-in picks back.
      await page.goto('/admin');
      await page.locator('.sb-nav').getByRole('button', { name: /^Shop Order/ }).click();
      await page.getByRole('tab', { name: 'Earrings' }).click();
      await page.getByRole('button', { name: 'Reset this section' }).click();
      await Promise.all([
        page.waitForResponse(r => r.url().includes('save_store_settings') && r.ok()),
        page.getByRole('button', { name: 'Save order' }).click(),
      ]);
      await page.goto('/shop?cat=Earrings');
      await expect(page.getByRole('list', { name: 'Products' }).getByRole('listitem').first())
        .toHaveAttribute('data-id', opensOn!);
    } finally {
      await call(admin, 'hira.api.settings.save_store_settings', { changes: JSON.stringify({ shop_order: { Earrings: null } }) });
      await admin.dispose();
    }
  });

  test('★ in the product list features a piece on the homepage in one tap', async ({ page, baseURL }) => {
    const code = 'THSE157';
    const admin = await apiSession(baseURL!, ADMIN);
    const featured = async () => (await call(admin, 'frappe.client.get_value', {
      doctype: 'Item', filters: code, fieldname: 'custom_is_featured',
    })).body.message.custom_is_featured;
    const before = await featured();
    try {
      await signIn(page, { email: ADMIN.usr, password: ADMIN.pwd });
      await page.goto('/admin');
      await page.locator('.sb-nav').getByRole('button', { name: /^Products/ }).click();
      await page.getByRole('textbox', { name: 'Search products…' }).fill(code);
      const star = page.locator('.prod-card').first().getByRole('button', { name: /^Feature .* on the homepage$/ });
      await star.click();
      await expect.poll(featured).toBe(before ? 0 : 1);
      await expect(star).toHaveAttribute('aria-pressed', before ? 'false' : 'true');
    } finally {
      await call(admin, 'frappe.client.set_value', { doctype: 'Item', name: code, fieldname: 'custom_is_featured', value: before || 0 });
      await admin.dispose();
    }
  });

  test('the weight typed in the product editor is saved, and the card shows code and weight', async ({ page, baseURL }) => {
    const code = 'THSE157';
    const admin = await apiSession(baseURL!, ADMIN);
    const weight = async () => (await call(admin, 'frappe.client.get_value', {
      doctype: 'Item', filters: code, fieldname: 'weight_per_unit',
    })).body.message.weight_per_unit;
    const before = await weight();
    try {
      await signIn(page, { email: ADMIN.usr, password: ADMIN.pwd });
      await page.goto('/admin');
      await page.locator('.sb-nav').getByRole('button', { name: /^Products/ }).click();
      await page.getByRole('textbox', { name: 'Search products…' }).fill(code);
      const card = page.locator('.prod-card').first();
      await expect(card.locator('.prod-meta')).toContainText(code);
      await card.locator('.edit-btn').click();
      await page.getByPlaceholder(/^e\.g\. 22/).fill('37.5 grams');
      await page.getByRole('button', { name: 'Save Changes' }).click();
      await expect.poll(weight).toBe(37.5);
      await expect(card.locator('.prod-meta')).toContainText('37.5 g');
    } finally {
      await call(admin, 'frappe.client.set_value', { doctype: 'Item', name: code, fieldname: 'weight_per_unit', value: before || 0 });
      await admin.dispose();
    }
  });

  test('a new product can be given its own code; a code already in use is refused; blank continues the category series', async ({ page, baseURL }) => {
    const mine = 'ZZTEST901';
    const auto = 'e2e auto-numbered necklace';
    const admin = await apiSession(baseURL!, ADMIN);
    const exists = async (name: string) => (await call(admin, 'frappe.client.get_list', { doctype: 'Item', filters: [['item_name', '=', name]], fields: ['name'] })).body.message as { name: string }[];
    const gone = async (code: string) => { await call(admin, 'frappe.client.delete', { doctype: 'Item', name: code }); };
    const fill = async (name: string, code: string) => {
      await page.getByRole('button', { name: /Add Product/ }).first().click();
      await page.getByPlaceholder(/^e\.g\. Silver Meenakari/).fill(name);
      await page.getByPlaceholder('0.00').fill('99');
      await page.getByPlaceholder('Start typing, or pick one…').fill('Necklaces');
      if (code) await page.getByPlaceholder(/leave blank/i).fill(code);
    };
    const save = () => page.locator('.modal').getByRole('button', { name: /^(Add Product|Save|Add)/ }).last().click();
    try {
      await signIn(page, { email: ADMIN.usr, password: ADMIN.pwd });
      await page.goto('/admin');
      await page.locator('.sb-nav').getByRole('button', { name: /^Products/ }).click();

      await fill('e2e coded necklace', mine.toLowerCase());
      await save();
      await expect.poll(async () => (await exists('e2e coded necklace')).map(i => i.name)).toEqual([mine]);

      await page.getByRole('textbox', { name: 'Search products…' }).fill(mine);
      await expect(page.locator('.prod-card').first().locator('.prod-meta')).toContainText(mine);

      await page.getByRole('textbox', { name: 'Search products…' }).fill('');
      await fill('e2e duplicate attempt', mine);
      await save();
      await expect(page.getByText(`Code ${mine} is already used`)).toBeVisible();
      expect(await exists('e2e duplicate attempt')).toHaveLength(0);
      await page.locator('.modal-close').click();

      await fill(auto, '');
      await save();
      await expect.poll(async () => (await exists(auto)).length).toBe(1);
      const code = (await exists(auto))[0].name;
      expect(code).toMatch(/^[A-Z]+\d{3,}$/);
      await gone(code);
    } finally {
      await gone(mine);
      await admin.dispose();
    }
  });
});

test.describe('catalogue corrections', () => {
  test('the deer motif earrings are earrings, not a set', async ({ page }) => {
    await page.goto('/product/THSE090');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Silver deer motif earrings with green stones and pearl drops');
    await expect(page.getByRole('link', { name: 'Earrings' }).first()).toBeVisible();
  });

  test('the pearl studs photo stands upright', async ({ request }) => {
    const res = await request.get('/catalog_images/THSE049.jpeg');
    const buf = await res.body();
    // JPEG SOF0/SOF2 marker carries height then width.
    let i = 2;
    while (i < buf.length && !(buf[i] === 0xff && (buf[i + 1] === 0xc0 || buf[i + 1] === 0xc2))) i++;
    const height = buf.readUInt16BE(i + 5), width = buf.readUInt16BE(i + 7);
    expect(height).toBeGreaterThan(width);
  });
});
