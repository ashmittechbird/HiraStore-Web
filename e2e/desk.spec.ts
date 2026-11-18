import { test, expect } from '@playwright/test';
import { ADMIN, freshStorage, shopper } from './helpers';

/**
 * Getting from the storefront to the ERPNext desk.
 *
 * On this domain /login is the storefront's page, so when the desk sends a
 * signed-out user there (`/login?redirect-to=/app`, or /desk on Frappe v16)
 * signing in has to finish in the desk, not in My Account.
 */

test.beforeEach(async ({ page }) => { await freshStorage(page); });

async function signInAt(page: import('@playwright/test').Page, url: string, who: { email: string; password: string }) {
  await page.goto(url);
  await page.getByRole('textbox', { name: 'Email or Username' }).fill(who.email);
  await page.getByRole('textbox', { name: /^Password/ }).fill(who.password);
  await page.getByRole('button', { name: 'Sign In' }).click();
}

test('opening the desk signed out, then signing in, lands in the desk', async ({ page }) => {
  await page.goto('/app');
  await expect(page).toHaveURL(/\/login\?redirect-to=%2Fapp/);
  await signInAt(page, page.url(), { email: ADMIN.usr, password: ADMIN.pwd });
  await expect(page).toHaveURL(/\/app(\/|$)/);
  // The real desk booted, not the storefront's 404 page.
  await expect.poll(() => page.evaluate(() => Boolean((window as any).frappe?.boot?.user))).toBe(true);
  await expect(page.getByRole('heading', { name: 'Page Not Found' })).toHaveCount(0);
});

test('/desk is the desk too', async ({ page }) => {
  const res = await page.request.get('/desk', { maxRedirects: 0 });
  // Frappe answers it (v15 redirects to /app, v16 serves it); the storefront would answer 200 with its own page.
  expect([200, 301, 302]).toContain(res.status());
  if (res.status() === 200) expect(await res.text()).not.toContain('id="root"');
});

test('redirect-to cannot send anyone off the site', async ({ page }) => {
  await signInAt(page, '/login?redirect-to=' + encodeURIComponent('https://evil.example/app'), shopper());
  await expect(page).toHaveURL(/\/account$/);
});

test('the admin panel links to the desk', async ({ page }) => {
  await signInAt(page, '/login?return=%2Fadmin', { email: ADMIN.usr, password: ADMIN.pwd });
  await expect(page.getByText('Total Revenue')).toBeVisible();
  await expect(page.getByRole('link', { name: 'ERPNext Desk' })).toHaveAttribute('href', '/app');
});
