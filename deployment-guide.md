# www.3dgeologylab.com — GitHub + Cloudflare Pages Architecture & 3DGLAcademy Integration

## 1. Repository & Naming Convention
- **Main website repository slug:** `3dgeologylab-website` (lowercase) → Cloudflare Pages custom domains: `www.3dgeologylab.com` (canonical) + `3dgeologylab.com` (301 redirect to `www`).
- **Simulator repository slug:** `3dgl-academy` (lowercase) → Cloudflare Pages custom domain: `academy.3dgeologylab.com` (or optional subpath `/academy`).
- **Branding rule:**
  - UI headers, page titles, body copy, and citations: **`3DGLAcademy`** (CamelCase).
  - Visual logo lockup (`./3dgl-academy-logo.svg`): **`3DGL Academy`** (visually parsed as `3D` + `GL` + `Academy`).
  - All URLs, folder paths, and filenames: **strictly lowercase** (`3dgl-academy`, `/academy`, `/api/telemetry`, `./config.js`).

## 2. Folder Layout
```text
3dgeologylab-website/
├── index.html                          # Bilingual RO/EN showcase + academic citation footer
├── config.js                           # Shared runtime config (RESEARCH_GATE_ENABLED, mount mode)
├── 3dgeologylab-logo.svg               # Main 3D Geology Lab emblem
├── 3dglacademy-logo.svg                # Square 3DGLAcademy icon
├── 3dgl-academy-logo.svg               # Horizontal visual logo lockup ("3DGL Academy")
├── _headers                            # Cloudflare Pages Cache-Control: no-cache on HTML/config
├── _redirects                          # 301 apex->www + /academy -> academy.3dgeologylab.com
├── robots.txt                          # Canonical sitemap pointer
├── sitemap.xml                         # Canonical URLs
├── functions/
│   └── api/
│       ├── telemetry.js                # Cloudflare Pages Function: POST /api/telemetry
│       └── schema.sql                  # Optional Cloudflare D1 table schema
├── integration/
│   └── study-mode-telemetry.js         # Drop-in relative-path client for 3dgl-academy repo
└── deployment-guide.md                 # This guide
```

## 3. GitHub + Cloudflare Pages Setup

### A. Deploy `www.3dgeologylab.com`
1. Push `c:\Users\3D\Desktop\3dgeologylab-website` to GitHub repository `3dgeologylab-website` (branch `main`).
2. In **Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git**, select `3dgeologylab-website`.
   - **Framework preset:** `None`
   - **Build command:** *(leave empty)*
   - **Build output directory:** `/`
3. Under **Custom domains**, add both `www.3dgeologylab.com` and `3dgeologylab.com`.
4. Add an edge-level **Single Redirect Rule** (Cloudflare Dashboard → `3dgeologylab.com` → **Rules → Redirect Rules**) as belt-and-suspenders alongside `_redirects`:
   - **When incoming requests match:** Hostname equals `3dgeologylab.com`
   - **URL redirect (Dynamic, Status 301):** `concat("https://www.3dgeologylab.com", http.request.uri.path)` with **Preserve query string** checked.

### B. Configure Serverless Telemetry (`/api/telemetry`) — Zero Frontend Secrets
Cloudflare Pages automatically deploys `functions/api/telemetry.js` at `https://www.3dgeologylab.com/api/telemetry`.
Verify it is live by visiting `GET https://www.3dgeologylab.com/api/telemetry`.

Choose one (or more) server-side storage backends in **Cloudflare Pages → Settings → Bindings / Environment Variables**:
1. **Cloudflare D1 (Recommended for SQL/CSV export):**
   - Create D1 database `geology_telemetry`, run `functions/api/schema.sql`, and bind it as `TELEMETRY_DB`.
2. **Cloudflare KV:**
   - Create KV namespace `TELEMETRY_KV` and bind it as `TELEMETRY_KV`.
3. **External Webhook (Google Apps Script / Supabase / University Server):**
   - Set encrypted environment variables `TELEMETRY_WEBHOOK_URL` and (optionally) `TELEMETRY_WEBHOOK_SECRET`.

> No secret, API key, or webhook URL is ever placed in frontend JavaScript. If no backend is bound yet (or a student is offline), `study-mode-telemetry.js` automatically recommends/triggers local JSON & CSV fallback downloads.

## 4. Integrating `3DGLAcademy` (`3dgl-academy` repo)
1. **Relative paths (`./`) everywhere:** Reference all scripts, CSS, textures, and JSON files with `./` so the simulator runs identically on `academy.3dgeologylab.com`, `www.3dgeologylab.com/academy`, or GitHub Pages.
2. **Copy `./config.js` and `./integration/study-mode-telemetry.js`** into the `3dgl-academy` repo and load them before app startup:
   ```html
   <script src="./config.js"></script>
   <script src="./integration/study-mode-telemetry.js"></script>
   ```
3. **Direct Study Mode entry URL for student labs:**
   - Share `https://www.3dgeologylab.com/academy/?mode=study` (or `https://academy.3dgeologylab.com/?mode=study`).
   - Check `StudyModeTelemetry.isStudyModeRoute()` on load to launch directly into Anonymous Student ID onboarding → 3-minute guided tour → Challenge Mode (2D → 3D section check) → SUS survey → telemetry submission.
4. **Switching from University Trials to Public Open Access:**
   - Flip `RESEARCH_GATE_ENABLED = false` in `config.js` and push to GitHub. Because `_headers` sets `Cache-Control: no-cache, must-revalidate` on HTML and `/config.js`, students receive the update immediately.
5. **Optional subpath mount (`/academy/`):**
   - To serve `3DGLAcademy` directly under `www.3dgeologylab.com/academy/` instead of the subdomain, place the simulator build in `/academy/`, set `ACADEMY_MOUNT_MODE = 'subpath'` in `config.js`, and remove the `/academy` redirect lines from `_redirects`.
