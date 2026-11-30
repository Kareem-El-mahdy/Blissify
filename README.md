# blissify website

One page site: `index.html` (all HTML, CSS and scripts are inside it). Upload the whole folder.

## Dashboard

On Windows double-click **start-dashboard.bat** and keep its window open (closing it stops the dashboard).
Or from a terminal:

```bash
npm run admin
```

Then open http://localhost:5400/admin/ . No packages to install, plain Node (20 or newer).
The **Games** tab manages the products on `games.html` (pictures, description, prices, discount),
the delivery fee and the InstaPay details. The available quantity is set per game and goes down with
each order. The **Orders** tab lists orders and changes their status. **Insights** shows, per game,
visitors, people who started the form, people who sent their details and buyers, with daily sales and
units charts and a share-of-sales donut (filter by period and games). **Customers** lists
everyone who bought. Visitors are counted with a random id kept in their browser (no names or IPs).
**Customers** separates buyers, people stuck at payment, and people who typed a mobile number but did
not order (saved in `data/leads.json` for 90 days; the checkout page tells the visitor).

It also edits: the moving numbers, partner logos (with background removal), academy courses,
testimonials (text, photos, videos) and services. A new course or service also appears in the footer,
and a service in the contact form.

- **Save** writes `content/site.json` and rebuilds `index.html`. **Undo last save** undoes it (last 30 saves).
- **Publish to GitHub** commits `index.html`, `content/` and `assets/` and pushes.
- New files go to `assets/uploads/`. Deleting an item removes it from the page; its file stays on disk.
- By default only this computer can open it.

### Accounts (username and password)

The dashboard is locked. On Windows double-click **add-user.bat** (or `npm run users`) and type a username
and a password of 10 characters or more; each team member can have their own. Running it again with the
same username changes the password. `npm run users -- --list` shows the usernames,
`npm run users -- --remove NAME` deletes one. Accounts are in `data/users.json` as password hashes.

Running it online (needs a host that runs Node and keeps files on disk, behind HTTPS): create an account
on the server first, then

```bash
HOST=0.0.0.0 PORT=5400 node admin/server.js
```

### Preview on Vercel

Vercel shows the website and, at `/admin`, a view-only demo of the dashboard filled with made-up sample
data (`admin/public/demo.js` answers instead of a server; it only runs on `*.vercel.app`). Nothing there is
saved and no real orders are shown. `node admin/demo-data.js` rebuilds the sample data.

### The Games page

Each game added in the dashboard shows on a full-page showcase: a coloured half circle with the price, the
details beside it, and all games lined up underneath. A game can use an animation (`Double Game` cards or
`The Last 7` box); without one it shows its photos. Animation artwork is in `assets/games/`, the page style
and behaviour in `assets/css/games.css` and `assets/js/games.js`, the drawing code in `admin/lib/scenes.js`.

**Do not edit by hand** anything between `<!-- cms:... -->` and `<!-- /cms:... -->` in `index.html`:
the next save replaces it. Change `content/site.json` and run `npm run build`. Everything outside the
markers is edited as before. Tests: `npm test`.

## Shop and payment

Checkout (`checkout.html`) offers cash on delivery, InstaPay (after you write the address in the
dashboard) and Paymob. Ordering needs the Node server: on static hosting the pages show, but nobody can order.
Orders and quantities are kept in `data/` (private, never uploaded to GitHub: **back this folder up**).

Paymob: copy `.env.example` to `.env` and fill it in yourself (`SITE_URL`, secret key, public key,
HMAC secret, integration IDs). Paymob is offered only when all of them are set and the site has an
https address, because Paymob must be able to call `/api/shop/paymob`. Test with the test keys first.
Never put keys in the code, in chat or in GitHub.

Not connected yet: Bosta shipping, order emails.

The word "blissify" is shown as the logo on the public pages by `assets/js/brand.js`.

## Folders

```
index.html                  the live site
games.html                  the Games shop page (cards are added from the dashboard)
checkout.html               the order form
data/                       orders and quantities (private)
admin/                      the dashboard (server.js, lib/, public/, test/)
content/site.json           the text and file list the dashboard edits
old/index.html              the previous version (open /old/) to compare old and new photos
assets/
  fonts/                    Binter Display font
  logos/                    logos, favicon, the cube
  socialmedia/              footer icons
  uploads/                  files added from the dashboard
  partners/                 partner logos (marquee)
  photos/
    hero/                   9 hero tiles, numbered in grid order
    services/               HR, engagement, recruitment, training
    vision/                 Amany's photo and signature
    testimonials/           Nestle certificate photo
    footer/                 photo behind the footer
  videos/
    services/               loops in the service cards (+ poster image each)
    testimonials/           5 client feedback videos (+ poster image each)
old-assets/                 NOT used by the new site. Kept for /old/ and for later choices
  images/ selected-photos/  the previous photos
  new-unused/               new photos and videos that were not picked
  originals/                full-size original photos
_previews/                  layout mock-ups (ignored by git, not uploaded)
```

## To change a photo

Replace the file in `assets/photos/...` with a new one of the same name and shape
(hero: landscape 1280x853, service photos: portrait about 4:5, testimonial cards: 3:4).
Use `.webp` to keep the page light. Videos: `.mp4` (H.264), phone-shaped (9:16), with a `-poster.webp` next to each.
Videos need the `moov` box at the start of the file (faststart) or phones will not play them until fully downloaded.

## Phone layout

All phone-only rules are in one block at the end of `index.html`: `<style id="mobile-compact">`.
