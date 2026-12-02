import { test, expect } from '@playwright/test';
import { freshStorage } from './helpers';

/** Small things a shopper notices: forms that go somewhere, targets a thumb can hit, dead ends that help. */

test.beforeEach(async ({ page }) => { await freshStorage(page); });

test.describe('newsletter', () => {
  test('the footer sign-up reaches the store, not just the visitor\'s own browser', async ({ page }) => {
    let sent: Record<string, string> | null = null;
    await page.route('**/api/method/hira.api.contact.submit_contact', async route => {
      sent = JSON.parse(route.request().postData() || '{}');
      await route.fulfill({ json: { message: { ok: true } } });
    });
    await page.goto('/about');
    const box = page.getByRole('textbox', { name: 'Email address' });
    await box.scrollIntoViewIfNeeded();
    await box.fill('not-an-email');
    await page.getByRole('button', { name: 'Subscribe' }).click();
    expect(sent).toBeNull();

    await box.fill('  Reader@Example.com ');
    await page.getByRole('button', { name: 'Subscribe' }).click();
    await expect(page.getByText("Thanks! You're on the list.")).toBeVisible();
    expect(sent).toEqual(expect.objectContaining({ email: 'Reader@Example.com', full_name: 'Newsletter subscriber' }));
    expect(String(sent!.message)).toMatch(/newsletter/i);
    // Nothing is parked in the browser pretending to be a mailing list.
    expect(await page.evaluate(() => localStorage.getItem('hs_newsletter_subscribers'))).toBeNull();
  });

  test('when the store cannot be reached the shopper is told, not thanked', async ({ page }) => {
    await page.route('**/api/method/hira.api.contact.submit_contact', r => r.fulfill({ status: 500, json: { exc_type: 'ValidationError', _server_messages: '[]' } }));
    await page.goto('/about');
    const box = page.getByRole('textbox', { name: 'Email address' });
    await box.scrollIntoViewIfNeeded();
    await box.fill('reader@example.com');
    await page.getByRole('button', { name: 'Subscribe' }).click();
    await expect(page.getByText(/Could not subscribe|could not send/i)).toBeVisible();
    await expect(page.getByText("Thanks! You're on the list.")).toHaveCount(0);
  });
});

test.describe('a dead product link', () => {
  test('says what happened, offers a way on, and does not trip the console', async ({ page }) => {
    const bad: string[] = [];
    page.on('response', r => { if (r.status() === 403) bad.push(r.url()); });
    await page.goto('/product/THSZ-NO-SUCH-PIECE');
    await expect(page.getByRole('heading', { level: 1, name: 'Product not found' })).toBeVisible();
    await expect(page.getByRole('link', { name: /Back to Shop/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /something similar/ })).toHaveAttribute('href', /\/contact\?topic=/);
    expect(bad).toEqual([]);
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

  test('the quantity stepper on a shop card is big enough to tap', async ({ page }) => {
    await page.goto('/shop');
    await page.locator('.product-card').first().getByRole('button', { name: /Add to Cart/i }).click();
    const minus = page.locator('.product-card').first().getByRole('button', { name: 'Remove one' });
    await expect(minus).toBeVisible();
    const box = (await minus.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(32);
    expect(box.width).toBeGreaterThanOrEqual(30);
  });

  test('the menu can be closed by name, and its close button is a real target', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /menu/i }).first().click();
    const close = page.getByRole('button', { name: 'Close menu' });
    await expect(close).toBeVisible();
    const box = (await close.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(40);
    await close.click();
    await expect(close).toBeHidden();
  });

  test('product card text is never smaller than 10.5px', async ({ page }) => {
    await page.goto('/shop');
    await expect(page.locator('.product-card').first()).toBeVisible();
    const smallest = await page.evaluate(() => Math.min(...[...document.querySelectorAll('.product-card *')]
      .filter(e => e.childElementCount === 0 && (e.textContent || '').trim() && (e as HTMLElement).offsetParent !== null)
      .map(e => parseFloat(getComputedStyle(e).fontSize))));
    expect(smallest).toBeGreaterThanOrEqual(10.5);
  });
});

test.describe('shop search', () => {
  const ids = (page: import('@playwright/test').Page) =>
    page.getByRole('list', { name: 'Products' }).getByRole('listitem').evaluateAll(cards => cards.map(c => c.getAttribute('data-id')));
  const search = async (page: import('@playwright/test').Page, q: string) => {
    const box = page.getByRole('searchbox', { name: 'Search products' });
    await box.fill(q);
    await page.waitForTimeout(500);                      // the box waits 300 ms for the typing to stop
  };

  test('a product code finds its piece, however it is typed', async ({ page }) => {
    await page.goto('/shop');
    await expect(page.getByRole('list', { name: 'Products' })).toBeVisible();
    for (const q of ['THSE001', 'thse001', '  thse001  ', 'thse 001', 'THSE-001']) {
      await search(page, q);
      expect(await ids(page), `searching "${q}"`).toEqual(['THSE001']);
    }
  });

  test('every word has to match, in any order, ignoring case, punctuation and plurals', async ({ page }) => {
    await page.goto('/shop');
    await expect(page.getByRole('list', { name: 'Products' })).toBeVisible();
    for (const q of ['meenakari pink', 'PINK  Meenakari-earring', 'pure silver earrings pink']) {
      await search(page, q);
      expect(await ids(page), `searching "${q}"`).toContain('THSE001');
    }
    await search(page, 'necklaces');
    expect((await ids(page)).length).toBeGreaterThan(5);
    await search(page, 'pink meenakari rubbish');
    expect(await ids(page)).toEqual([]);
    await expect(page.getByText(/Try a different search term/)).toBeVisible();
  });

  test('markup typed into the box is just text', async ({ page }) => {
    await page.goto('/shop');
    await search(page, '<img src=x onerror=alert(1)>');
    expect(await ids(page)).toEqual([]);
    await expect(page.locator('img[src="x"]')).toHaveCount(0);
  });
});
