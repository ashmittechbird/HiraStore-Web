# The Hira Store

A luxury demi-fine jewelry storefront built with React + Vite, backed by
Frappe/ERPNext for inventory, orders and customers.

---

## What is where

The whole project is in this repository, on three branches. Each one is a root,
because the tool that installs it expects to find its entry point at the top: a
Frappe app in a subdirectory is invisible to `bench get-app`, and Vercel builds
from the repo root.

| Branch | Holds | Deployed by |
|---|---|---|
| **`master`** | this React storefront | Vercel |
| **`frappe-app`** | the `hira` Frappe app — catalogue, coupons, checkout, video call bookings | `bench get-app` |
| **`square-pay`** | the `square_payment` Frappe app — Square card payments | `bench get-app` |

[BACKEND.md](BACKEND.md) has the install order and the Square setup. The app
branches carry their own READMEs.

```
master
├── src/
│   ├── app/          one folder per route — page.tsx + its styles
│   ├── components/   Navbar, Footer, FloatingActions, ScrollToTop, DemoBadge
│   ├── lib/          backend.ts (the router), frappe.tsx (hooks), config, contact
│   ├── store/        Zustand cart + wishlist
│   └── data/         catalog.json, generated from the inventory sheet
├── api/              Vercel serverless proxy to the Frappe host
├── scripts/          sheet import, catalogue build, end-to-end suite
├── public/           product photos, site imagery
└── catalog_images/   the source sheet and its exports
```

---

## Two modes, one build

The storefront detects at runtime whether a Frappe backend is answering and
adapts. There is no separate "demo build" — the same bundle does both.

| | **Frappe mode** | **Demo mode** |
|---|---|---|
| Trigger | `/api/method/ping` answers | it doesn't (404, timeout, no backend configured) |
| Products | live ERPNext `Item` records | 286 pieces bundled from the product catalogue |
| Accounts | Frappe users + session cookie | accounts kept in the browser |
| Orders | ERPNext Sales Orders | stored in the browser |
| Card payment | Square Web Payments SDK, real charge | no card asked for, clearly labelled |
| Admin panel | full ERPNext CRUD | full CRUD against the local store |

Demo mode exists so the site is never a dead page — a Vercel preview with no
backend, a laptop off the VPN, or a client walkthrough all still show a
complete, working store. A quiet **Demo mode** chip appears bottom-left when
it's active, because orders placed in that state never reach the merchant.

Force a mode with `VITE_BACKEND_MODE=demo` or `=frappe`.

---

## Getting started

```bash
npm install
npm run dev
```

Opens at **http://localhost:8001/store/**.

No backend needed. To point at a bench, set `VITE_FRAPPE_URL` in `.env.local`
(see [.env.example](.env.example)) — the dev server proxies `/api` and `/files`
there.

**Demo sign-in:** `admin@hira.store` / `admin123` (the login page offers a
one-tap fill). Shoppers can register their own account from Sign Up.

### Scripts

| Command | What it does |
|---|---|
| `npm run dev` | dev server at `/store/` |
| `npm run import-sheet` | read the master .xlsx into `catalog_images/catalog_sheet.json` |
| `npm run catalog` | regenerate `src/data/catalog.json` from that sheet data |
| `npm run build` | production build (base `/assets/hirastore/store/`) |
| `npm run build:vercel` | production build at the site root (base `/`), plus a static page per product — see [Search engines and link previews](#search-engines-and-link-previews) |
| `npm run build:frappe` | build for the Frappe asset pipeline |
| `npm run deploy` | copy `dist/` into a sibling `hirastore` Frappe app |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run test:e2e` | API checks against a running bench |
| `npm run test:ui` | browser tests of every shopper and owner journey — see [Testing](#testing) |

> `build` no longer runs `deploy` automatically — `deploy` deletes files in a
> sibling directory, which is not something a build should do silently (and it
> breaks any CI runner). Run it explicitly when you want it.

---

## Deploying to Vercel

Import the repo. [vercel.json](vercel.json) already sets the build command,
output directory, SPA rewrites and asset caching, so no dashboard configuration
is needed.

**With no environment variables**, the deploy is a fully working storefront on
the bundled catalogue — useful for sharing a link with a client.

**To connect the real backend**, add one project environment variable:

```
FRAPPE_URL = https://erp.yourdomain.com
```

[api/\[...path\].js](api/[...path].js) then serves the whole backend under this
domain, same-origin — which is what makes Frappe's session cookie work, since a
cross-origin call would have it dropped as third-party:

| Path | Serves |
|---|---|
| `/app` | the **ERPNext desk**, on your own domain |
| `/assets/*` | desk assets — the storefront's own bundles live at `/static/*` to avoid the clash |
| `/api/*` | REST and whitelisted methods |
| `/files/*`, `/private/*` | uploads and product images |
| `/logout` | ends the Frappe session |

`/login` deliberately stays with the storefront: it authenticates through
`/api/method/login`, so signing in there produces exactly the session cookie the
desk needs.

Add `FRAPPE_SITE_NAME` as well if the bench is multi-tenant and the site isn't
named after the host you point at.

Two limits worth knowing. The desk's realtime features (live notifications) need
websockets, which a serverless proxy can't carry, and every desk request pays one
extra network hop. Day-to-day desk work is fine; heavy bulk operations are better
run against the bench directly.

Your Frappe site must allow the Vercel domain in its CORS settings, and the
`hira` and `square_payment` apps must be installed for products and card
payments to come from the server.

---

## Deploying behind nginx (production)

hirastore.techbirdit.in serves the storefront and the Frappe backend from one
nginx server block: [deploy/nginx/hirastore.conf](deploy/nginx/hirastore.conf).
The header of that file lists the values to check before installing it.

| Path | Goes to |
|---|---|
| `/` | the storefront release (`/home/frappe/hira-store/current`); pages revalidate on every visit, `/static/*` is cached for a year |
| `/api`, `/private`, `/printview`, `/logout` | Frappe |
| `/files/*` | public uploads (product photos from the admin), read from the site's `public/files`; Frappe only serves these itself in development |
| `/desk`, `/app` | the **ERPNext desk**. Frappe v16 serves it at `/desk` and redirects `/app` there |
| `/assets/*` | the desk's CSS and JS, read straight from `frappe-bench/sites/assets` |
| `/socket.io` | the desk's realtime updates |

`/login` stays with the storefront. When the desk sends a signed-out user to
`/login?redirect-to=/desk`, the storefront's sign-in page finishes by loading
the desk. Desk users can also use **ERPNext Desk** in the admin panel's
sidebar.

nginx's worker user must be able to read the bench's assets. If the desk loads
unstyled and the nginx error log shows `Permission denied`, run
`chmod o+x /home/frappe`; `bench setup production` makes the same change.

---

## Project structure

```
HiraStore/
├── api/[...path].js          # Vercel → Frappe reverse proxy
├── scripts/build-catalog.mjs # spreadsheet export → src/data/catalog.json
├── src/
│   ├── lib/
│   │   ├── backend.ts        # backend router: Frappe first, demo fallback
│   │   ├── demoDb.ts         # the in-browser store
│   │   ├── frappe.tsx        # drop-in replacement for frappe-react-sdk hooks
│   │   ├── config.ts         # base paths, shipping rules, mode override
│   │   └── api.ts            # ERPNext Item field helpers
│   ├── data/catalog.json     # generated — do not edit by hand
│   ├── app/…                 # one folder per route
│   ├── components/           # Navbar, Footer, DemoBadge
│   └── store/                # Zustand cart + wishlist
├── public/catalog_images/    # 290 product photos, named by SKU
└── vercel.json
```

### How the data layer works

Every backend call goes through `backend.call()`. It probes once per page load,
then either talks to Frappe or answers from `demoDb`. If a live backend dies
mid-session the next call falls back rather than showing a broken screen.

`src/lib/frappe.tsx` exposes the same hook names as `frappe-react-sdk`
(`useFrappeGetDocList`, `useFrappeAuth`, …) so pages read the same as before,
but every one of them now has a fallback path. The upstream SDK was removed —
it talks over axios with no fallback, which is why the whole site went blank
whenever the bench was unreachable.

### The catalogue

`npm run catalog` reads `catalog_images/catalog_sheet.json` (written by
`npm run import-sheet` straight from the master .xlsx) and emits Frappe-shaped
`Item` records: SKU, name, category, price, weight, material and description.
Products without a photo or a price are skipped. Names come from the sheet's
description column where it has one, and are composed from the product's real
attributes where it doesn't. The same step regenerates `public/sitemap.xml`, so
the sitemap cannot drift from the catalogue.

Photographs come out of the workbook too. `npm run photos:extract` matches each
embedded image to the Product ID on its row and fills in any product whose
picture is missing or damaged. It validates itself against the photos already
known to be correct and refuses to write if fewer than 90% of them agree — a
photo on the wrong product is worse than no photo. Pass `--write` to apply.

#### Full-resolution photos

The workbook only holds cell-sized thumbnails — the median was 271px wide,
stretched 2–4× on a phone, which is why the shop looked soft. Real camera
originals replace them with `npm run photos:import`:

```bash
npm run photos:import -- <folder of originals>                  # match + contact sheets
npm run photos:import -- <folder> --approve <list.txt>          # write the approved ones
npm run photos:import -- <folder> --approve <list.txt> --aspect 3:4   # crop to card shape
```

Originals are matched to products by what they show, since camera files are
named `IMG_5103.JPG`, not by product code. Nothing is written on a guess: the
first run only scores matches and renders side-by-side sheets (original |
current photo) for review, and only the `CODE  filename` lines in the approval
file are written. Each is resized to 1600px, rotated per EXIF, and stripped of
metadata — phone photos carry GPS coordinates. Use `--aspect 3:4` for a
landscape original whose piece sits off-centre, or the portrait shop card will
crop it in half.

Extra angles go beside the main photo as `<CODE>.2.jpeg`, `<CODE>.3.jpeg`, …
and appear in that product's gallery after the next `npm run catalog`. A dot,
not a dash — the sheet has real codes like `THSC001-2`.

`npm run photos:audit` is the stronger check and the one to run after any
photo change. It hashes the bytes rather than comparing dimensions, so it can
say which product each picture actually is:

| | |
|---|---|
| `ok` | matches the workbook image for that code |
| `WRONG` | it is a **different product's** photograph |
| `stale` | matches nothing in the workbook (re-encoded, or supplied by hand) |
| `missing` | the workbook has a photo, nothing is on disk |

This is not hypothetical. The original extraction shifted six photos onto
neighbouring rows — `THSNC003`, a hair ornament, served `THSE064`'s fish
earrings, and `THSN102` served `THSE096`'s. Worse, the mix-up got mistaken for
a data error: `THSN102` was "corrected" to Earrings to match a photograph that
was never its own. **Run this before concluding that a row contradicts its
photo.** `--write` repairs the `WRONG` ones from the workbook.

The generated file carries a signature. When it changes, a returning visitor's
browser re-seeds automatically — while keeping any products the admin edited.

#### Keeping the backend in step

`catalog.json` only feeds the bundled catalogue. A live shop serves its products
from ERPNext, so **rebuilding the catalogue is not enough — the backend has to be
reseeded too**, or the site keeps showing the old names, categories and prices.

**On deploy this is automatic.** The Storefront workflow hands the catalogue the
build produced to the deploy job and runs the seeder on the bench, so ERPNext
and the deployed storefront can no longer drift apart. Nobody has to remember
anything.

It reads two optional repository variables (Settings → Secrets and variables →
Actions → Variables). Neither is normally needed:

| Variable | Default | Set it when |
|---|---|---|
| `BENCH_PATH` | `/home/frappe/frappe-bench` | the bench lives elsewhere |
| `BENCH_SITE` | read from `sites/currentsite.txt` | the bench serves several sites |

If either is wrong the deploy fails with a message naming the variable to set —
it never skips the sync quietly, because a silent skip is exactly what caused
the drift in the first place.

To run it by hand against a bench you have a shell on:

```bash
scp src/data/catalog.json <bench-host>:~/frappe-bench/sites/catalog.json
bench --site <site> execute hira.api.seed.seed_catalog
```

The seeder is idempotent: it updates existing Items and creates missing ones, so
it is safe to run as often as you like.

Skipping it is not a theoretical problem. A pair of earrings stayed listed as
"Nagas Necklace" under Necklaces on the live site long after the correction was
made here, because only the static catalogue had been rebuilt.

---

## Pages

| Path | Notes |
|---|---|
| `/` | hero slider, category grid, Most Loved, New Arrivals, testimonials |
| `/shop` | search, category tabs, sort, 24-per-page grid |
| `/product/:id` | gallery, quantity, Add to Cart, Buy Now |
| `/cart` | line items, coupon validation, totals |
| `/wishlist` | saved items, per account |
| `/checkout` | shipping address, coupon, Buy Now bypass |
| `/payment` | Square card form; refuses an order it can't charge for |
| `/order-success` | confirmation |
| `/login`, `/signup`, `/account` | auth, forgotten password, order history |
| `/update-password` | where Frappe's sign-up and password-reset emails land |
| `/about` | brand story |
| `/help` | shipping, returns, warranty and size guide |
| `/contact` | contact form; each message becomes a Lead in ERPNext CRM (source "Website") |
| `/admin` | products, orders, customers, coupons, homepage curation |

Shipping is free over **$100**, otherwise **$5** — in `src/lib/config.ts` for
the cart and checkout, and mirrored in `hira/api/orders.py` on the server, which
is the figure actually charged. If the two ever disagree, checkout refuses the
order rather than billing a total the shopper wasn't shown.

Seeded coupons: `HIRA30` (30%), `WELCOME10` (10%), `FESTIVE20` (20% over $100).

---

## Search engines and link previews

The store is a single-page app, which on its own shows every crawler the same
empty page. Three things make it readable:

- **Per-page tags.** [src/lib/seo.ts](src/lib/seo.ts) gives every route its own
  title, description, canonical, Open Graph tags and schema.org data (Product
  with price and stock, BreadcrumbList; Organization and WebSite site-wide).
  Cart, checkout, account, sign-in and search results are `noindex`.
- **Static pages.** [scripts/prerender.mjs](scripts/prerender.mjs) runs after
  `build:vercel` and writes `dist/<path>/index.html` for the home page, /shop,
  /about, /help and every product on sale, carrying those same tags plus a
  plain-HTML copy of the content. WhatsApp and Instagram previews and most AI
  crawlers never run JavaScript; this is what they read. A browser hides the
  copy and the app takes over. The values come from
  [src/lib/structuredData.mjs](src/lib/structuredData.mjs), shared by both.
- **Files for crawlers**, regenerated from the catalogue on every build:
  [public/sitemap.xml](public/sitemap.xml) (with product photos),
  [public/llms.txt](public/llms.txt) and
  [public/llms-full.txt](public/llms-full.txt) (the store and every piece on
  sale, for AI assistants), and the hand-written
  [public/robots.txt](public/robots.txt).

nginx serves the static pages through `try_files $uri $uri/ /index.html`, which
answers `/product/X` with a 301 to `/product/X/` — so canonical URLs and the
sitemap use the trailing slash for products, `/about/` and `/help/`.

`/shop` is the exception: it is not prerendered, and its canonical is `/shop`
with no slash. The production deploy checks that `/shop` answers 200 and rolls
back otherwise, and a `dist/shop/` directory would make nginx answer 301. Don't
add a prerendered shop page without changing that check (or nginx) first.

The production nginx used to send every path *beginning* with `/app` to
Frappe, not just `/app` and `/app/…`. That is why the touch icon is
`icon-180.png`. [deploy/nginx/hirastore.conf](deploy/nginx/hirastore.conf)
matches whole path segments, but don't name a storefront page or file "app…"
or "desk…" anyway.

---

## Testing

```bash
npm run build:vercel     # the browser tests drive the production build
npm run test:ui          # 60 browser tests, desktop and phone
npm run test:e2e         # 40 API checks
bench --site <site> execute hira.tests.checkout.run   # 20 checkout checks, server side
```

All three need the bench on `localhost:8001` serving the store's site
(`bench --site <site> serve --port 8001`). The browser suite refuses to run
against anything but localhost: it creates a test shopper with a random
password, bookings and a coupon, and deletes them all again when it finishes.
For sign-up to work locally, sign-up must be enabled (Website Settings) and
outgoing mail either configured or muted (`bench --site <site> set-config
mute_emails 1`).

Square needs live credentials no test should hold, so the browser tests stand
in for Square's card form and the charge endpoint — and check field by field
what the store sends — while `hira.tests.checkout.run` covers the same charge
on the server: pricing, coupons, a tampered total, a declined card, a double
click. Playwright drives the installed Chrome (`PW_CHANNEL=` for its own).

---

## Admin panel

`/admin`, gated on the System Manager role. Product CRUD with image upload,
order list with status updates, customers, coupon codes, and homepage curation
for the Most Loved / New Arrivals rails.

In demo mode Settings gains a **Reset demo data** action that restores the
original catalogue and clears test orders.

Homepage curation publishes to `/files/homepage_config.json` on a live backend
so every visitor sees the same rails; in demo mode it stays local.

---

## ERPNext custom fields

| DocType | Field | Purpose |
|---|---|---|
| Item | `custom_is_featured` | show in Most Loved |
| Item | `custom_item_images` | extra product images (JSON array) |
| Item | `custom_material` | shown on the product page and shop card |
| Item | `custom_short_description` | blurb on the product page |
