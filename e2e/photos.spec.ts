import { test, expect, type APIRequestContext } from '@playwright/test';
import sharp from 'sharp';
import { ADMIN, apiSession, call, signIn } from './helpers';

/**
 * Product photos kept in ERPNext (hira/photos.py): an upload keeps the quality
 * of the photo the store took, and the shop serves it at the size each screen
 * needs.
 */

/** A phone-style JPEG: a detailed picture, with location data in its EXIF. */
async function phonePhoto(orientation = 1) {
  const w = 1200, h = 900;
  const raw = Buffer.alloc(w * h * 3);
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 7 + Math.floor(i / 3600) * 13) % 256;
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } })
    .withExif({ IFD0: { Make: 'TestPhone' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '12/1 58/1 0/1' } })
    .withMetadata({ orientation })
    .jpeg({ quality: 92 })
    .toBuffer();
}

async function upload(ctx: APIRequestContext, method: string, photo: Buffer, extra: Record<string, string> = {}) {
  const t = await ctx.get('/api/method/hira.api.session.get_csrf_token');
  const csrf = (await t.json()).message?.csrf_token || '';
  const r = await ctx.post(`/api/method/${method}`, {
    headers: { 'X-Frappe-CSRF-Token': csrf },
    multipart: { file: { name: 'IMG_TEST.JPG', mimeType: 'image/jpeg', buffer: photo }, ...extra },
  });
  expect(r.ok(), await r.text()).toBe(true);
  const body = await r.json();
  return (body.message?.file_url || body.message?.message?.file_url) as string;
}

async function pixels(buf: Buffer) {
  return sharp(buf).rotate().raw().toBuffer();
}

test.describe('uploading a product photo', () => {
  const made: string[] = [];
  let admin: APIRequestContext;

  test.beforeAll(async ({ baseURL }) => { admin = await apiSession(baseURL!, ADMIN); });
  test.afterAll(async () => {
    for (const url of made) {
      const r = await call(admin, 'frappe.client.get_list', { doctype: 'File', filters: { file_url: url }, fields: ['name'] }, 'GET');
      for (const f of r.body.message || []) await call(admin, 'frappe.client.delete', { doctype: 'File', name: f.name });
    }
  });

  test('keeps every pixel of an upright photo and drops its location', async () => {
    const photo = await phonePhoto();
    const url = await upload(admin, 'hira.api.photos.upload_photo', photo);
    made.push(url);
    const stored = Buffer.from(await (await admin.get(url)).body());
    expect((await sharp(stored).metadata()).exif, 'EXIF (with GPS) still on the public file').toBeUndefined();
    expect((await pixels(stored)).equals(await pixels(photo)), 'pixels changed: the photo was re-encoded').toBe(true);
  });

  test('turns a sideways phone photo upright', async () => {
    const url = await upload(admin, 'hira.api.photos.upload_photo', await phonePhoto(6));
    made.push(url);
    const meta = await sharp(Buffer.from(await (await admin.get(url)).body())).metadata();
    expect([meta.width, meta.height]).toEqual([900, 1200]);
    expect(meta.exif).toBeUndefined();
  });

  test('only staff can upload', async ({ playwright, baseURL }) => {
    const guest = await playwright.request.newContext({ baseURL });
    const r = await guest.post('/api/method/hira.api.photos.upload_photo', {
      multipart: { file: { name: 'x.jpg', mimeType: 'image/jpeg', buffer: await phonePhoto() } },
    });
    expect(r.ok()).toBe(false);
  });
});

test('Settings shows how many product photos are in ERPNext', async ({ page }) => {
  await signIn(page, { email: ADMIN.usr, password: ADMIN.pwd });
  await page.goto('/admin');
  await page.locator('.sb-nav').getByRole('button', { name: /^Settings/ }).click();
  const panel = page.locator('[aria-label="Product photos"]');
  await expect(panel).toContainText(/\d+ of \d+/);
});

test('a product page offers its ERPNext photo at several sizes, full size included', async ({ page, baseURL }) => {
  const admin = await apiSession(baseURL!, ADMIN);
  const r = await call(admin, 'hira.api.products.get_public_item', { name: 'THSE110' }, 'GET');
  test.skip(!String(r.body.message?.image || '').startsWith('/files/'), 'THSE110 is still a bundled photo on this bench');
  const sizes = JSON.parse(r.body.message.custom_image_sizes);
  const entry = sizes[r.body.message.image];

  await page.goto('/product/THSE110');
  const img = page.locator('img.main-img');
  await expect(img).toHaveAttribute('srcset', new RegExp(`${entry.src.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} ${entry.w}w`));
  await expect.poll(() => img.evaluate(i => (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth > 0)).toBe(true);
});
