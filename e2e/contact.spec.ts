import { test, expect, type APIRequestContext } from '@playwright/test';
import { ADMIN, PREFIX, apiSession, call, freshStorage, shopper, signIn } from './helpers';

/** The Contact page, and the ERPNext Lead each message becomes. */

const SITE = 'https://hirastore.techbirdit.in';
const ENDPOINT = '/api/method/hira.api.contact.submit_contact';

test.beforeEach(async ({ page }) => { await freshStorage(page); });

async function leadsFor(admin: APIRequestContext, email: string) {
  const r = await call(admin, 'frappe.client.get_list', {
    doctype: 'Lead', filters: [['email_id', '=', email]], fields: ['name'], limit_page_length: 0,
  });
  return Promise.all((r.body.message as Array<{ name: string }>).map(async l =>
    (await call(admin, 'frappe.client.get', { doctype: 'Lead', name: l.name })).body.message));
}

test('the footer’s Contact Us opens the contact form', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('contentinfo').getByRole('link', { name: 'Contact Us' }).click();
  await expect(page).toHaveURL(/\/contact$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Contact Us' })).toBeVisible();
  await expect(page).toHaveTitle('Contact Us | The Hira Store');
  await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', `${SITE}/contact`);
});

test('a message becomes a Lead in ERPNext; writing again adds to the same Lead', async ({ page, baseURL }) => {
  const email = `${PREFIX}-contact-${Date.now().toString(36)}@example.com`;
  const main = page.getByRole('main');
  await page.goto('/contact');

  // Checked before anything is sent.
  await main.getByRole('button', { name: 'Send Message' }).click();
  await expect(main.getByRole('alert')).toHaveText('Please tell us your name');

  await main.getByRole('textbox', { name: /^Name/ }).fill(`${PREFIX} Contact Tester`);
  await main.getByRole('textbox', { name: /^Email/ }).fill(email);
  await main.getByRole('textbox', { name: /^Phone/ }).fill('+1 408 555 0142');
  await main.getByRole('combobox', { name: 'What’s it about?' }).selectOption('Custom or bespoke piece');
  await main.getByRole('textbox', { name: /^Message/ }).fill('Could you make the lotus earrings in rose gold?');
  await main.getByRole('button', { name: 'Send Message' }).click();

  await expect(main.getByRole('status')).toContainText('your message is with us');
  await expect(main.getByRole('status')).toContainText(email);

  const admin = await apiSession(baseURL!, ADMIN);
  let leads = await leadsFor(admin, email);
  expect(leads).toHaveLength(1);
  expect(leads[0]).toMatchObject({
    first_name: PREFIX, last_name: 'Contact Tester', mobile_no: '+14085550142',
    request_type: 'Product Enquiry', status: 'Lead',
  });
  // ERPNext v15 calls it `source`; v16 replaced that with `utm_source`.
  expect(leads[0].utm_source ?? leads[0].source).toBe('Website');
  expect(leads[0].notes[0].note).toContain('Could you make the lotus earrings in rose gold?');

  await main.getByRole('button', { name: 'Send another message' }).click();
  await main.getByRole('combobox', { name: 'What’s it about?' }).selectOption('My order');
  await main.getByRole('textbox', { name: /^Message/ }).fill('And a question about my order, please.');
  await main.getByRole('button', { name: 'Send Message' }).click();
  await expect(main.getByRole('status')).toBeVisible();

  leads = await leadsFor(admin, email);
  expect(leads, 'still one Lead').toHaveLength(1);
  expect(leads[0].notes.map((n: { note: string }) => n.note).join(' ')).toContain('a question about my order');
  expect(leads[0].notes).toHaveLength(2);
  await admin.dispose();
});

test('a signed-in shopper finds their email already filled in', async ({ page }) => {
  const who = shopper();
  await signIn(page, who);
  await page.goto('/contact');
  await expect(page.getByRole('main').getByRole('textbox', { name: /^Email/ })).toHaveValue(who.email);
});

test('a bot that fills the hidden field is told it worked, and nothing is saved', async ({ page, baseURL }) => {
  const email = `${PREFIX}-bot-${Date.now().toString(36)}@example.com`;
  const res = await page.request.post(ENDPOINT, {
    form: { full_name: 'Bot', email, message: 'Cheap watches, best prices here', website: 'http://spam.example' },
  });
  expect(res.status()).toBe(200);
  expect((await res.json()).message).toEqual({ ok: true });

  const admin = await apiSession(baseURL!, ADMIN);
  expect(await leadsFor(admin, email)).toHaveLength(0);
  await admin.dispose();
});

test('one sender is limited to a few messages an hour', async ({ page }) => {
  // Honeypot submissions: counted by the limit, but they save nothing.
  const email = `${PREFIX}-flood-${Date.now().toString(36)}@example.com`;
  const statuses: number[] = [];
  for (let i = 0; i < 6; i++) {
    const res = await page.request.post(ENDPOINT, { form: { full_name: 'Flood', email, message: 'Hello hello hello', website: 'x' } });
    statuses.push(res.status());
  }
  expect(statuses.slice(0, 5)).toEqual([200, 200, 200, 200, 200]);
  expect(statuses[5]).toBe(429);

  // Someone else is unaffected.
  const other = await page.request.post(ENDPOINT, {
    form: { full_name: 'Other', email: `${PREFIX}-other-${Date.now().toString(36)}@example.com`, message: 'Hello hello hello', website: 'x' },
  });
  expect(other.status()).toBe(200);
});
