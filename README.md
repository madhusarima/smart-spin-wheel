# Smart Spin Wheel — Abhyasa Vidyalayam Book Exhibition

Zero-config PHP 8 + SQLite prize wheel web app built for **Hostinger** (supports automatic Git deployment).

## Features
- **Server-authoritative prize wheel:** Prize selection, stock limits, and shared special-prize gap timer run strictly on the server (`api.php`).
- **Scan → Auto-Open Counter WhatsApp:** Visitors scan their winning QR code and are redirected straight to Counter WhatsApp with a pre-filled coupon message — no manual phone number typing.
- **Anti-abuse controls:** Used QR codes show *Gift Already Collected*, expired tokens return special-prize stock without resetting the gap timer, and concurrent Counter staff taps award each gift once only.
- **Live Counter Queue (`/counter.html`):** Real-time queue, search by token/name/phone, and one-tap **Given ✓** confirmation (PIN protected).
- **Hidden Organiser Admin Panel:** Tap the **Abhyasa Vidyalayam** header badge 5 times rapidly (default PIN: `2026`) to edit prizes, odds, stock, gap minutes, spin lock, WhatsApp number, Telugu captions, and PINs.

## Hostinger Git Auto-Deploy
1. In Hostinger **hPanel → Websites → Manage → Advanced → Git**:
   - **Repository:** `https://github.com/madhusarima/smart-spin-wheel.git`
   - **Branch:** `main`
   - **Install Path:** `wheelz` *(points to `public_html/wheelz` — folder must be empty on first connect)*
2. Click **Create** → click **Auto Deployment** → copy the Hostinger **Webhook URL** into GitHub repo **Settings → Webhooks** (`application/json`, push event).
3. Every `git push` automatically deploys the latest changes without touching `data/spin-wheel.db`!
