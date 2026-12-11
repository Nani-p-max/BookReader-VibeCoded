# Deploying BookReader

BookReader is a **static, local-first PWA**: no login, no cookies, no analytics,
no backend database. User data (books, highlights, notes) lives in each
visitor's browser IndexedDB on your domain. That makes deployment a static
hosting problem — plus the optional serverless download proxy later.

## Recommended: Cloudflare Pages (free subdomain included)

1. Push this repo to GitHub.
2. Cloudflare dashboard → Workers & Pages → Create → Pages → Connect to Git.
3. Build settings: framework preset **Vite**, build command `npm run build`,
   output directory `dist`. (Do **not** put `npx wrangler deploy` in the
   Pages build command — Pages builds and deploys for you.)

Alternatively, deploy from your machine with Wrangler (Workers Static Assets):

```bash
npx wrangler login   # once, opens your browser
npm run deploy       # builds, then `wrangler deploy` using wrangler.jsonc
```
4. You get a free `https://<your-choice>.pages.dev` URL with HTTPS. Pick an
   education-flavoured name, e.g. `openbookreader.pages.dev`,
   `bookreader-edu.pages.dev`, or `myshelfreader.pages.dev` (first come,
   first served).
5. Optional later: attach a custom domain (Custom domains tab) — DNS is
   handled by Cloudflare with automatic TLS. A cheap `.org` (nonprofit vibe)
   from Cloudflare Registrar at cost is a good fit; not required.

`public/_headers` in this repo provides the security headers and immutable
asset caching on Cloudflare Pages (and Netlify). SPA fallback is handled by
`not_found_handling` in `wrangler.jsonc` — do **not** add a `/* /index.html 200`
rule to a `_redirects` file: Workers Static Assets rejects it as an infinite
loop (error 100324).

## Alternative free static hosts

- **Netlify** drop/`dist` deploy (same `_headers` apply; add your own SPA rewrite there).
- **GitHub Pages**: requires a Vite `base` path config for project pages —
  prefer a user/organization Pages site or Pages custom domain instead.
- Any static host + nginx: serve `dist/`, `try_files $uri /index.html`, and
  copy the rules from `public/_headers`.

## Environment variables

None required. The app has **no accounts and no server secrets**:
AI providers are bring-your-own-key (stored only in the visitor's browser),
and the default dictionary needs no key. Do not add `VITE_*` secrets — anything
with that prefix is public by design.

## Browser support

Chrome, Edge, and Firefox (current versions). The PWA install flow works in
Chrome/Edge; Firefox loads the app and all reading features.

## Post-deploy checklist

- [ ] Open the site in Chrome **and** Firefox; import a PDF + an EPUB
- [ ] Install the PWA (Chrome/Edge) and relaunch offline
- [ ] My Shelf → Export library → clear site data → Import backup (restore drill)
- [ ] Discover → download a classic EPUB onto the shelf
- [ ] Settings shows storage usage; no cookies are set (DevTools → Application)
- [ ] View-source confirms CSP/security headers from `public/_headers`

## Rollback

Cloudflare Pages keeps previous deployments: Deployments tab → promote the
previous build. Because user data is in the browser (not on the server), a
rollback never touches library data. Keep the service-worker cache name
versioned (`bookreader-shell-vN` in `public/sw.js`) when changing caching.
