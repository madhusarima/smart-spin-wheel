# Smart Spin Wheel — working notes

Live site: https://www.kagitham.com/wheelz (Hostinger, PHP 8 + SQLite). Deploys from `main` via Git into `public_html/wheelz`.

## Standing instruction: "add this animation / prize on the wheel"
When the principal shares an animated image (Google Drive link, GIF/animated WebP) and says to add a prize to the wheel,
do ALL of this without asking again:

1. **Download** the file (Drive: `https://drive.usercontent.google.com/download?id=<ID>&export=download&confirm=t`;
   host must be allowed). Check frames/size with Pillow. If > ~700 KB, shrink (ffmpeg scale to ~360px, 64-colour palette,
   keep transparency + loop). Note: images pasted into chat are flattened to a still — use the Drive link.
2. Save to `assets/chars/<name>.(gif|webp)` (chmod 644).
3. **Add the prize**: one-time migration in `api.php` `initSchema` (next `PRAGMA user_version` number, `INSERT OR IGNORE`
   with id `prize_<name>`, kind `special`, weight 30, stock 25, 1 segment, next sort_order, a colour not already used).
   Never overwrite existing weights/stock in a migration unless asked.
4. **Add the celebration**: one line in the `CELEBRATIONS` array in `assets/wheel.js`
   (`match` regex on prize id+name, `gif`/`src` path, `caption`). Character stays `CELEBRATE_MS` (5 s) with light funny music.
   Order matters in `CELEBRATIONS`: put more specific names (e.g. "ring puppet") BEFORE general ones ("puppet").
5. **Test locally** (php -S, Playwright; force the prize by setting its weight huge in a scratch DB), view screenshots.
6. Commit to a branch, merge to `main`, push, **deploy** with the Hostinger `hosting_git_deploy-website-repository`
   (user u705956055, domain kagitham.com, directory `wheelz`, branch `main`), then verify live (`?action=wheel`, asset 200).
7. Tell the user: weight/stock defaults, that Admin → Prizes & Stock changes them, hard-refresh, and clear test spins.

## Other facts
- Odds: every prize (incl. Sticker fallback) is drawn together by weight; specials also need stock. Mask is highest (50).
- `NEXT TURN` button on the result card frees the wheel immediately (`api.php?action=next_turn`).
- Public Base URL setting must start with https:// (invalid values are ignored). Leave blank to auto-detect.
- Never commit `data/*.db`. Default PINs 1234 / 2026 must be changed by the organiser.
- Admin → Prizes & Stock: each prize card has − / + (wheel slices, 1–8), Hide/Show (take off the wheel without deleting), Edit, ✕ (delete).
- Layout: wheel left 3/4, name + spin + QR card right 1/4 on landscape screens ≥ 900px (TV/monitor); stacked on phones/portrait.
- Header: the gradient "Vijayawada Book Festival 2026" banner above the wheel is ALSO the hidden Admin trigger (tap 5x or Ctrl+Shift+A). Right column above the QR card: "Organized by / Abhyasa Vidyalayam / Where Learning is a Joyful Experience". The 3-step explanation was removed on request.
