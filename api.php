<?php
declare(strict_types=1);

/**
 * Smart Spin Wheel — Abhyasa Vidyalayam Book Exhibition
 * Self-contained PHP 8 + PDO SQLite Backend for Hostinger Shared Hosting
 *
 * Default Counter PIN: 1234 | Default Admin PIN: 2026 (change in Admin panel!)
 */

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate');

const ADMIN_COOKIE = 'ssw_admin_session';
const COUNTER_COOKIE = 'ssw_counter_session';

function respond(array $data, int $status = 200): never {
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function getJsonBody(): array {
    $raw = file_get_contents('php://input');
    if (!$raw) return [];
    $decoded = json_decode($raw, true);
    return is_array($decoded) ? $decoded : [];
}

function isHttpsRequest(): bool {
    if (!empty($_SERVER['HTTP_X_FORWARDED_PROTO'])) {
        $proto = strtolower(trim(explode(',', (string)$_SERVER['HTTP_X_FORWARDED_PROTO'])[0]));
        return $proto === 'https';
    }
    return (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || ((int)($_SERVER['SERVER_PORT'] ?? 80) === 443);
}

function resolveBaseUrl(?string $configuredBase): string {
    $cfg = trim((string)($configuredBase ?? ''));
    // Only trust a configured base that is a real http(s) URL. A wrong value (e.g. a phone number typed
    // into the wrong field) would otherwise produce QR links that open nothing — fall back to auto-detect.
    if ($cfg !== '' && preg_match('#^https?://[^\s/]+#i', $cfg)) {
        return rtrim($cfg, '/');
    }
    $scheme = isHttpsRequest() ? 'https' : 'http';
    $host = $_SERVER['HTTP_X_FORWARDED_HOST'] ?? $_SERVER['HTTP_HOST'] ?? 'localhost';
    $host = trim(explode(',', (string)$host)[0]);
    $scriptDir = dirname((string)($_SERVER['SCRIPT_NAME'] ?? '/api.php'));
    $scriptDir = str_replace('\\', '/', $scriptDir);
    if ($scriptDir === '/' || $scriptDir === '.') {
        $scriptDir = '';
    } else {
        $scriptDir = rtrim($scriptDir, '/');
    }
    return $scheme . '://' . $host . $scriptDir;
}

function getHeaderValue(string $name): string {
    $key = 'HTTP_' . strtoupper(str_replace('-', '_', $name));
    return isset($_SERVER[$key]) ? trim((string)$_SERVER[$key]) : '';
}

function nowIso(): string {
    return gmdate('Y-m-d\TH:i:s\Z');
}

function normalizePhone(string $raw): ?string {
    $digits = preg_replace('/\D+/', '', $raw) ?? '';
    if (strlen($digits) === 12 && str_starts_with($digits, '91')) {
        return substr($digits, 2);
    }
    if (strlen($digits) === 11 && str_starts_with($digits, '0')) {
        return substr($digits, 1);
    }
    if (strlen($digits) === 10) {
        return $digits;
    }
    return null;
}

function maskPhone(string $phone): string {
    if (strlen($phone) === 10) {
        return '••••• ' . substr($phone, 6);
    }
    return '••••';
}

function cleanWhatsappNumber(string $raw): string {
    $digits = preg_replace('/\D+/', '', $raw) ?? '';
    if (strlen($digits) === 10) {
        return '91' . $digits;
    }
    return $digits;
}

function buildWhatsappUrl(
    string $counterWa,
    string $tokenNumber,
    string $prizeName,
    ?string $phone,
    string $counterTokenUrl,
    string $eventTitle,
    ?string $visitorName = null
): string {
    $wa = cleanWhatsappNumber($counterWa);
    $article = preg_match('/^[aeiou]/i', trim($prizeName)) ? 'an' : 'a';
    $greeting = ($visitorName !== null && trim($visitorName) !== '')
        ? "Hi, I am {$visitorName}! I won {$article} {$prizeName} with coupon number {$tokenNumber}."
        : "Hi! I won {$article} {$prizeName} with coupon number {$tokenNumber}.";
    $lines = [
        "{$eventTitle} — Gift Claim",
        $greeting,
    ];
    if ($visitorName !== null && trim($visitorName) !== '') {
        $lines[] = "Name: {$visitorName}";
    }
    $lines[] = "Coupon / Token: {$tokenNumber}";
    $lines[] = "Prize: {$prizeName}";
    if ($phone !== null && trim($phone) !== '') {
        $lines[] = "Phone: {$phone}";
    }
    $lines[] = "Counter link: {$counterTokenUrl}";
    return 'https://wa.me/' . $wa . '?text=' . rawurlencode(implode("\n", $lines));
}

function sanitizeVisitorName(?string $raw): ?string {
    if ($raw === null) return null;
    $clean = trim(preg_replace('/\s+/', ' ', preg_replace('/[\x00-\x1F\x7F]/', '', $raw) ?? '') ?? '');
    if ($clean === '') return null;
    return mb_substr($clean, 0, 60);
}

function base64UrlEncode(string $bytes): string {
    return rtrim(strtr(base64_encode($bytes), '+/', '-_'), '=');
}

function generateClaimKey(): string {
    return base64UrlEncode(random_bytes(24));
}

function generateId(string $prefix): string {
    return $prefix . '_' . bin2hex(random_bytes(8));
}

function getSessionSecret(string $dataDir): string {
    $secretFile = $dataDir . DIRECTORY_SEPARATOR . '.session_secret';
    if (is_file($secretFile)) {
        $existing = trim((string)file_get_contents($secretFile));
        if (strlen($existing) >= 32) {
            return $existing;
        }
    }
    $secret = bin2hex(random_bytes(32));
    @file_put_contents($secretFile, $secret, LOCK_EX);
    return $secret;
}

function pinFingerprint(string $pinHash): string {
    return substr(hash('sha256', $pinHash), 0, 12);
}

function signSession(string $role, string $pinHash, string $secret): string {
    $fp = pinFingerprint($pinHash);
    $exp = time() + 86400; // 24 hours
    $payload = "{$role}.{$fp}.{$exp}";
    $sig = base64UrlEncode(hash_hmac('sha256', $payload, $secret, true));
    return "{$payload}.{$sig}";
}

function verifySession(?string $cookieVal, string $expectedRole, string $currentPinHash, string $secret): bool {
    if (!$cookieVal) return false;
    $parts = explode('.', $cookieVal);
    if (count($parts) !== 4) return false;
    [$role, $fp, $expStr, $sig] = $parts;
    if ($role !== $expectedRole) return false;
    if (!hash_equals(pinFingerprint($currentPinHash), $fp)) return false;
    if (!ctype_digit($expStr) || time() > (int)$expStr) return false;
    $payload = "{$role}.{$fp}.{$expStr}";
    $expectedSig = base64UrlEncode(hash_hmac('sha256', $payload, $secret, true));
    return hash_equals($expectedSig, $sig);
}

function setRoleCookie(string $role, string $pinHash, string $secret): void {
    $name = $role === 'admin' ? ADMIN_COOKIE : COUNTER_COOKIE;
    $val = signSession($role, $pinHash, $secret);
    setcookie($name, $val, [
        'expires' => time() + 86400,
        'path' => '/',
        'secure' => isHttpsRequest(),
        'httponly' => true,
        'samesite' => 'Lax',
    ]);
}

function clearRoleCookie(string $role): void {
    $name = $role === 'admin' ? ADMIN_COOKIE : COUNTER_COOKIE;
    setcookie($name, '', [
        'expires' => time() - 3600,
        'path' => '/',
        'secure' => isHttpsRequest(),
        'httponly' => true,
        'samesite' => 'Lax',
    ]);
}

function spreadByPrizeId(array $items): array {
    if (count($items) <= 2) return $items;
    $groups = [];
    foreach ($items as $item) {
        $groups[$item['prizeId']][] = $item;
    }
    $buckets = array_values($groups);
    usort($buckets, fn($a, $b) => count($b) <=> count($a));
    $result = [];
    $remaining = count($items);
    while ($remaining > 0) {
        foreach ($buckets as &$bucket) {
            if (!empty($bucket)) {
                $result[] = array_shift($bucket);
                $remaining--;
            }
        }
        unset($bucket);
    }
    return $result;
}

function buildWheelSegments(array $prizes): array {
    usort($prizes, function ($a, $b) {
        $cmp = ((int)$a['sort_order']) <=> ((int)$b['sort_order']);
        return $cmp !== 0 ? $cmp : strcmp((string)$a['name'], (string)$b['name']);
    });

    $specials = [];
    $fallbacks = [];

    foreach ($prizes as $p) {
        $count = max(1, min(12, (int)($p['segments'] ?? 1)));
        for ($i = 0; $i < $count; $i++) {
            $entry = [
                'prizeId' => (string)$p['id'],
                'name' => (string)$p['name'],
                'label' => (string)$p['label'],
                'colour' => (string)$p['colour'],
                'kind' => (string)$p['kind'],
            ];
            if ($p['kind'] === 'special') {
                $specials[] = $entry;
            } else {
                $fallbacks[] = $entry;
            }
        }
    }

    $spreadSpecials = spreadByPrizeId($specials);
    $spreadFallbacks = spreadByPrizeId($fallbacks);

    $combined = [];
    $sCount = count($spreadSpecials);
    $fCount = count($spreadFallbacks);
    $total = $sCount + $fCount;

    if ($sCount === 0) {
        $combined = $spreadFallbacks;
    } elseif ($fCount === 0) {
        $combined = $spreadSpecials;
    } else {
        $sIdx = 0;
        $fIdx = 0;
        for ($i = 0; $i < $total; $i++) {
            $wantSpecial = $sIdx < $sCount && (
                $fIdx >= $fCount ||
                (($sIdx + 0.5) / $sCount) <= (($fIdx + 0.5) / $fCount)
            );
            if ($wantSpecial) {
                $combined[] = $spreadSpecials[$sIdx++];
            } else {
                $combined[] = $spreadFallbacks[$fIdx++];
            }
        }
    }

    $segments = [];
    foreach ($combined as $idx => $seg) {
        $seg['segmentIndex'] = $idx;
        $segments[] = $seg;
    }
    return $segments;
}

// ============================================================================
// Database Initialization (SQLite in ./data/spin-wheel.db)
// ============================================================================

$dataDir = __DIR__ . DIRECTORY_SEPARATOR . 'data';
if (!is_dir($dataDir)) {
    @mkdir($dataDir, 0755, true);
}

$action = (string)($_GET['action'] ?? '');

if ($action === 'health') {
    respond([
        'ok' => extension_loaded('pdo_sqlite') && is_writable($dataDir),
        'php' => PHP_VERSION,
        'pdo_sqlite' => extension_loaded('pdo_sqlite'),
        'dataWritable' => is_writable($dataDir),
    ]);
}

if (!extension_loaded('pdo_sqlite')) {
    respond(['error' => 'Server requires PHP pdo_sqlite extension. Please enable pdo_sqlite in Hostinger PHP Extensions.'], 500);
}

$dbPath = $dataDir . DIRECTORY_SEPARATOR . 'spin-wheel.db';
$sessionSecret = getSessionSecret($dataDir);

try {
    $pdo = new PDO('sqlite:' . $dbPath, null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);
    $pdo->exec('PRAGMA journal_mode = WAL;');
    $pdo->exec('PRAGMA busy_timeout = 5000;');
    $pdo->exec('PRAGMA foreign_keys = ON;');
} catch (Throwable $e) {
    respond(['error' => 'Database connection failed: ' . $e->getMessage()], 500);
}

function initSchema(PDO $pdo): void {
    $pdo->exec("
        CREATE TABLE IF NOT EXISTS prizes (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            label TEXT NOT NULL,
            colour TEXT NOT NULL,
            weight INTEGER NOT NULL DEFAULT 10,
            stock INTEGER,
            kind TEXT NOT NULL CHECK (kind IN ('special', 'fallback')),
            segments INTEGER NOT NULL DEFAULT 1,
            sort_order INTEGER NOT NULL DEFAULT 0,
            active INTEGER NOT NULL DEFAULT 1
        );

        CREATE TABLE IF NOT EXISTS settings (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            event_title TEXT NOT NULL,
            gap_minutes INTEGER NOT NULL DEFAULT 5,
            spin_lock_seconds INTEGER NOT NULL DEFAULT 25,
            token_expiry_minutes INTEGER NOT NULL DEFAULT 15,
            last_special_prize_at TEXT,
            last_spin_at TEXT,
            counter_whatsapp_number TEXT NOT NULL,
            counter_pin_hash TEXT NOT NULL,
            admin_pin_hash TEXT NOT NULL,
            public_base_url TEXT NOT NULL DEFAULT '',
            bilingual_telugu INTEGER NOT NULL DEFAULT 0,
            sound_enabled INTEGER NOT NULL DEFAULT 1
        );

        CREATE TABLE IF NOT EXISTS tokens (
            seq INTEGER PRIMARY KEY AUTOINCREMENT,
            id TEXT NOT NULL UNIQUE,
            token_number TEXT NOT NULL UNIQUE,
            claim_key TEXT NOT NULL UNIQUE,
            prize_id TEXT NOT NULL,
            prize_name TEXT NOT NULL,
            prize_label TEXT NOT NULL,
            prize_kind TEXT NOT NULL CHECK (prize_kind IN ('special', 'fallback')),
            prize_colour TEXT NOT NULL,
            segment_index INTEGER NOT NULL DEFAULT 0,
            status TEXT NOT NULL CHECK (status IN ('issued', 'claimed', 'given', 'expired')),
            issued_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            claimed_at TEXT,
            given_at TEXT,
            phone_number TEXT,
            visitor_name TEXT,
            stock_restored INTEGER NOT NULL DEFAULT 0
        );

        CREATE INDEX IF NOT EXISTS idx_tokens_claim_key ON tokens(claim_key);
        CREATE INDEX IF NOT EXISTS idx_tokens_status_claimed ON tokens(status, claimed_at);
        CREATE INDEX IF NOT EXISTS idx_tokens_phone_status ON tokens(phone_number, status);
        CREATE INDEX IF NOT EXISTS idx_tokens_status_expires ON tokens(status, expires_at);
    ");

    // Safe migration for existing SQLite databases created before visitor_name was added
    $cols = array_column($pdo->query('PRAGMA table_info(tokens)')->fetchAll(), 'name');
    if (!in_array('visitor_name', $cols, true)) {
        $pdo->exec('ALTER TABLE tokens ADD COLUMN visitor_name TEXT;');
    }

    $settingsCount = (int)$pdo->query('SELECT COUNT(*) FROM settings')->fetchColumn();
    if ($settingsCount === 0) {
        $stmt = $pdo->prepare("
            INSERT INTO settings (
                id, event_title, gap_minutes, spin_lock_seconds, token_expiry_minutes,
                last_special_prize_at, last_spin_at, counter_whatsapp_number,
                counter_pin_hash, admin_pin_hash, public_base_url, bilingual_telugu, sound_enabled
            ) VALUES (1, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, '', 0, 1)
        ");
        $stmt->execute([
            'Abhyasa Vidyalayam Book Exhibition',
            0,
            25,
            15,
            '919876543210',
            password_hash('1234', PASSWORD_DEFAULT),
            password_hash('2026', PASSWORD_DEFAULT),
        ]);
    }

    $prizeCount = (int)$pdo->query('SELECT COUNT(*) FROM prizes')->fetchColumn();
    if ($prizeCount === 0) {
        $ins = $pdo->prepare("
            INSERT INTO prizes (id, name, label, colour, weight, stock, kind, segments, sort_order, active)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
        ");
        $ins->execute(['prize_big_book', 'Big Story Book', 'Big Book', '#E63946', 20, 10, 'special', 1, 1]);
        $ins->execute(['prize_notebook', 'Illustrated Notebook', 'Notebook', '#F59E0B', 20, 30, 'special', 1, 2]);
        $ins->execute(['prize_bookmark', 'Magnetic Bookmark', 'Bookmark', '#2563EB', 20, 60, 'special', 2, 3]);
        $ins->execute(['prize_sticker', 'Book Lover Sticker', 'Sticker', '#10B981', 20, null, 'fallback', 4, 4]);
    }

    // One-time migration (v1): add the MASK prize to databases created earlier.
    // Uses PRAGMA user_version so a Mask prize deleted later by the organiser is NOT re-created.
    $ver = (int)$pdo->query('PRAGMA user_version')->fetchColumn();
    if ($ver < 1) {
        $pdo->prepare("
            INSERT OR IGNORE INTO prizes (id, name, label, colour, weight, stock, kind, segments, sort_order, active)
            VALUES ('prize_mask', 'Fun Mask', 'Mask', '#8B5CF6', 25, 25, 'special', 1, 5, 1)
        ")->execute();
        $pdo->exec('PRAGMA user_version = 1');
        $ver = 1;
    }

    // One-time migration (v2): reset odds so EVERY prize (incl. sticker) has an equal random chance,
    // and remove the gap that forced stickers between special prizes. Adjust freely later in Admin.
    if ($ver < 2) {
        $pdo->exec("UPDATE prizes SET weight = 20 WHERE active = 1");
        $pdo->exec("UPDATE settings SET gap_minutes = 0, last_special_prize_at = NULL, last_spin_at = NULL WHERE id = 1");
        $pdo->exec('PRAGMA user_version = 2');
        $ver = 2;
    }

    // One-time migration (v3): the MASK is the featured prize — highest chance of all (50 vs 20 each).
    if ($ver < 3) {
        $pdo->exec("UPDATE prizes SET weight = 50 WHERE id = 'prize_mask'");
        $pdo->exec('PRAGMA user_version = 3');
        $ver = 3;
    }

    // One-time migration (v4): add the CROWN prize (deleting it later in Admin will not bring it back).
    if ($ver < 4) {
        $pdo->prepare("
            INSERT OR IGNORE INTO prizes (id, name, label, colour, weight, stock, kind, segments, sort_order, active)
            VALUES ('prize_crown', 'Paper Crown', 'Crown', '#EC4899', 30, 25, 'special', 1, 6, 1)
        ")->execute();
        $pdo->exec('PRAGMA user_version = 4');
        $ver = 4;
    }

    // One-time migration (v5): add the PAPER CAP prize (deleting it later in Admin will not bring it back).
    if ($ver < 5) {
        $pdo->prepare("
            INSERT OR IGNORE INTO prizes (id, name, label, colour, weight, stock, kind, segments, sort_order, active)
            VALUES ('prize_cap', 'Paper Cap', 'Cap', '#EAB308', 30, 25, 'special', 1, 7, 1)
        ")->execute();
        $pdo->exec('PRAGMA user_version = 5');
        $ver = 5;
    }

    // One-time migration (v6): add the FINGER PUPPET prize (deleting it later in Admin will not bring it back).
    if ($ver < 6) {
        $pdo->prepare("
            INSERT OR IGNORE INTO prizes (id, name, label, colour, weight, stock, kind, segments, sort_order, active)
            VALUES ('prize_puppet', 'Finger Puppet', 'Puppet', '#14B8A6', 30, 25, 'special', 1, 8, 1)
        ")->execute();
        $pdo->exec('PRAGMA user_version = 6');
        $ver = 6;
    }

    // One-time migration (v7): add the RING PUPPET prize (deleting it later in Admin will not bring it back).
    if ($ver < 7) {
        $pdo->prepare("
            INSERT OR IGNORE INTO prizes (id, name, label, colour, weight, stock, kind, segments, sort_order, active)
            VALUES ('prize_ringpuppet', 'Ring Puppet', 'Ring Puppet', '#84CC16', 30, 25, 'special', 1, 9, 1)
        ")->execute();
        $pdo->exec('PRAGMA user_version = 7');
        $ver = 7;
    }

    // One-time migration (v8): the original "Fun Mask" is the RABBIT Mask; add the MONKEY Mask prize.
    // Renames only if the organiser has not already changed the names; deleting the Monkey Mask later will not bring it back.
    if ($ver < 8) {
        $pdo->exec("UPDATE prizes SET name = 'Rabbit Mask' WHERE id = 'prize_mask' AND name = 'Fun Mask'");
        $pdo->exec("UPDATE prizes SET label = 'Rabbit Mask' WHERE id = 'prize_mask' AND label = 'Mask'");
        $pdo->prepare("
            INSERT OR IGNORE INTO prizes (id, name, label, colour, weight, stock, kind, segments, sort_order, active)
            VALUES ('prize_monkeymask', 'Monkey Mask', 'Monkey Mask', '#A16207', 30, 25, 'special', 1, 10, 1)
        ")->execute();
        $pdo->exec('PRAGMA user_version = 8');
    }
}

initSchema($pdo);

function runTx(PDO $pdo, callable $fn): mixed {
    $pdo->exec('BEGIN IMMEDIATE;');
    try {
        $res = $fn();
        $pdo->exec('COMMIT;');
        return $res;
    } catch (Throwable $e) {
        try {
            $pdo->exec('ROLLBACK;');
        } catch (Throwable) {
        }
        throw $e;
    }
}

function getSettings(PDO $pdo): array {
    return $pdo->query('SELECT * FROM settings WHERE id = 1')->fetch();
}

function getActivePrizes(PDO $pdo): array {
    return $pdo->query('SELECT * FROM prizes WHERE active = 1 ORDER BY sort_order ASC, name ASC')->fetchAll();
}

/**
 * Auto-expires unclaimed ('issued') tokens past expires_at.
 * Restores +1 stock for special prizes WITHOUT resetting last_special_prize_at.
 */
function expireStaleTokensTx(PDO $pdo, string $nowIso): int {
    $stmt = $pdo->prepare("
        SELECT id, prize_id, prize_kind, stock_restored
        FROM tokens
        WHERE status = 'issued' AND expires_at <= ?
    ");
    $stmt->execute([$nowIso]);
    $stale = $stmt->fetchAll();
    if (empty($stale)) return 0;

    $updTok = $pdo->prepare("UPDATE tokens SET status = 'expired', stock_restored = 1 WHERE id = ? AND status = 'issued'");
    $updStock = $pdo->prepare("UPDATE prizes SET stock = COALESCE(stock, 0) + 1 WHERE id = ? AND kind = 'special'");

    $count = 0;
    foreach ($stale as $row) {
        $updTok->execute([$row['id']]);
        if ($updTok->rowCount() > 0) {
            $count++;
            if ($row['prize_kind'] === 'special' && !(int)$row['stock_restored']) {
                $updStock->execute([$row['prize_id']]);
            }
        }
    }
    return $count;
}

function isAuthorizedRole(PDO $pdo, string $role, string $secret): bool {
    $settings = getSettings($pdo);
    $hash = $role === 'admin' ? (string)$settings['admin_pin_hash'] : (string)$settings['counter_pin_hash'];
    $cookieName = $role === 'admin' ? ADMIN_COOKIE : COUNTER_COOKIE;
    $cookieVal = $_COOKIE[$cookieName] ?? null;
    if (verifySession(is_string($cookieVal) ? $cookieVal : null, $role, $hash, $secret)) {
        return true;
    }
    $headerPin = getHeaderValue($role === 'admin' ? 'X-Admin-Pin' : 'X-Counter-Pin');
    if ($headerPin !== '' && password_verify($headerPin, $hash)) {
        return true;
    }
    return false;
}

function requireRole(PDO $pdo, string $role, string $secret): void {
    if (!isAuthorizedRole($pdo, $role, $secret)) {
        respond(['error' => ucfirst($role) . ' PIN required.'], 401);
    }
}

// ============================================================================
// Route Dispatcher
// ============================================================================

$method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));

try {
    switch ($action) {
        // --------------------------------------------------------------------
        // Public Wheel Config (NEVER returns stock, odds, or gap!)
        // --------------------------------------------------------------------
        case 'wheel': {
            runTx($pdo, fn() => expireStaleTokensTx($pdo, nowIso()));
            $settings = getSettings($pdo);
            $prizes = getActivePrizes($pdo);
            respond([
                'eventTitle' => (string)$settings['event_title'],
                'spinLockSeconds' => (int)$settings['spin_lock_seconds'],
                'bilingualTelugu' => (bool)$settings['bilingual_telugu'],
                'soundEnabled' => (bool)$settings['sound_enabled'],
                'segments' => buildWheelSegments($prizes),
            ]);
        }

        // --------------------------------------------------------------------
        // Authoritative Server-Side Spin Decision
        // --------------------------------------------------------------------
        case 'spin': {
            if ($method !== 'POST') respond(['error' => 'Method not allowed'], 405);
            $body = getJsonBody();
            $visitorName = sanitizeVisitorName(isset($body['visitorName']) ? (string)$body['visitorName'] : null);
            $nowTs = time();
            $nowIsoStr = gmdate('Y-m-d\TH:i:s\Z', $nowTs);

            $outcome = runTx($pdo, function () use ($pdo, $nowTs, $nowIsoStr, $visitorName) {
                expireStaleTokensTx($pdo, $nowIsoStr);
                $settings = getSettings($pdo);
                $activePrizes = getActivePrizes($pdo);

                if (empty($activePrizes)) {
                    return ['ok' => false, 'code' => 'NO_PRIZES', 'message' => 'No prizes configured.'];
                }

                // Server-side spin lock guard (with 1s tolerance)
                $lockSec = (int)$settings['spin_lock_seconds'];
                if ($lockSec > 0 && !empty($settings['last_spin_at'])) {
                    $lastSpinTs = strtotime((string)$settings['last_spin_at']);
                    if ($lastSpinTs !== false) {
                        $elapsed = $nowTs - $lastSpinTs;
                        $minWait = max(0, $lockSec - 1);
                        if ($elapsed < $minWait) {
                            return [
                                'ok' => false,
                                'code' => 'LOCKED',
                                'message' => 'Please wait a moment before the next spin.',
                                'retryAfterSeconds' => max(1, $minWait - $elapsed),
                            ];
                        }
                    }
                }

                // Find fallback prize
                $fallback = null;
                foreach ($activePrizes as $p) {
                    if ($p['kind'] === 'fallback') {
                        $fallback = $p;
                        break;
                    }
                }
                if (!$fallback) {
                    $fallback = $activePrizes[count($activePrizes) - 1];
                }

                // Shared gap check
                $gapSec = max(0, (int)$settings['gap_minutes']) * 60;
                $gapPassed = true;
                if ($gapSec > 0 && !empty($settings['last_special_prize_at'])) {
                    $lastSpecialTs = strtotime((string)$settings['last_special_prize_at']);
                    if ($lastSpecialTs !== false && ($nowTs - $lastSpecialTs) < $gapSec) {
                        $gapPassed = false;
                    }
                }

                // Every prize with odds (weight > 0) takes part in ONE random draw.
                // Special prizes need stock and an open gap; fallback prizes (stickers) are unlimited.
                $chosen = $fallback;
                $eligible = array_values(array_filter(
                    $activePrizes,
                    function ($p) use ($gapPassed) {
                        if ((int)$p['weight'] <= 0) return false;
                        if ($p['kind'] === 'special') {
                            return $gapPassed && ((int)($p['stock'] ?? 0)) > 0;
                        }
                        return true;
                    }
                ));

                if (!empty($eligible)) {
                    $totalWeight = array_sum(array_map(fn($p) => (int)$p['weight'], $eligible));
                    $roll = random_int(0, $totalWeight - 1);
                    $picked = $eligible[0];
                    foreach ($eligible as $cand) {
                        $w = (int)$cand['weight'];
                        if ($roll < $w) {
                            $picked = $cand;
                            break;
                        }
                        $roll -= $w;
                    }

                    if ($picked['kind'] !== 'special') {
                        $chosen = $picked; // sticker: unlimited, no stock change, gap timer untouched
                    } else {
                        $dec = $pdo->prepare('UPDATE prizes SET stock = stock - 1 WHERE id = ? AND stock > 0');
                        $dec->execute([$picked['id']]);
                        if ($dec->rowCount() === 1) {
                            $chosen = $picked;
                            $pdo->prepare('UPDATE settings SET last_special_prize_at = ? WHERE id = 1')
                                ->execute([$nowIsoStr]);
                        }
                    }
                }

                // Choose random segment index belonging to chosen prize
                $segments = buildWheelSegments($activePrizes);
                $matching = array_values(array_filter($segments, fn($s) => $s['prizeId'] === $chosen['id']));
                $chosenSeg = !empty($matching)
                    ? $matching[random_int(0, count($matching) - 1)]
                    : $segments[0];

                $maxSeq = (int)$pdo->query('SELECT COALESCE(MAX(seq), 0) FROM tokens')->fetchColumn();
                $tokenNumber = 'AV-' . (100 + $maxSeq + 1);
                $tokenId = generateId('tok');
                $claimKey = generateClaimKey();
                $expiryMins = max(1, (int)$settings['token_expiry_minutes']);
                $expiresAt = gmdate('Y-m-d\TH:i:s\Z', $nowTs + $expiryMins * 60);

                $ins = $pdo->prepare("
                    INSERT INTO tokens (
                        id, token_number, claim_key, prize_id, prize_name, prize_label,
                        prize_kind, prize_colour, segment_index, status,
                        issued_at, expires_at, claimed_at, given_at, phone_number, visitor_name, stock_restored
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'issued', ?, ?, NULL, NULL, NULL, ?, 0)
                ");
                $ins->execute([
                    $tokenId,
                    $tokenNumber,
                    $claimKey,
                    $chosen['id'],
                    $chosen['name'],
                    $chosen['label'],
                    $chosen['kind'],
                    $chosen['colour'],
                    $chosenSeg['segmentIndex'],
                    $nowIsoStr,
                    $expiresAt,
                    $visitorName,
                ]);

                $pdo->prepare('UPDATE settings SET last_spin_at = ? WHERE id = 1')->execute([$nowIsoStr]);

                $baseUrl = resolveBaseUrl((string)$settings['public_base_url']);

                return [
                    'ok' => true,
                    'tokenNumber' => $tokenNumber,
                    'claimKey' => $claimKey,
                    'claimUrl' => $baseUrl . '/claim.html?key=' . rawurlencode($claimKey),
                    'visitorName' => $visitorName,
                    'prize' => [
                        'id' => (string)$chosen['id'],
                        'name' => (string)$chosen['name'],
                        'label' => (string)$chosen['label'],
                        'colour' => (string)$chosen['colour'],
                        'kind' => (string)$chosen['kind'],
                    ],
                    'segmentIndex' => (int)$chosenSeg['segmentIndex'],
                    'spinLockSeconds' => $lockSec,
                    'issuedAt' => $nowIsoStr,
                ];
            });

            if (!$outcome['ok']) {
                $status = ($outcome['code'] ?? '') === 'LOCKED' ? 429 : 500;
                respond([
                    'error' => $outcome['message'],
                    'code' => $outcome['code'],
                    'retryAfterSeconds' => $outcome['retryAfterSeconds'] ?? null,
                ], $status);
            }
            respond($outcome);
        }

        // --------------------------------------------------------------------
        // Visitor Claim Lookup
        // --------------------------------------------------------------------
        case 'claim': {
            $claimKey = trim((string)($_GET['key'] ?? ''));
            $result = runTx($pdo, function () use ($pdo, $claimKey) {
                expireStaleTokensTx($pdo, nowIso());
                $settings = getSettings($pdo);
                $baseInfo = [
                    'bilingualTelugu' => (bool)$settings['bilingual_telugu'],
                    'eventTitle' => (string)$settings['event_title'],
                ];

                if ($claimKey === '') {
                    return array_merge($baseInfo, ['state' => 'not_found']);
                }

                $stmt = $pdo->prepare('SELECT * FROM tokens WHERE claim_key = ?');
                $stmt->execute([$claimKey]);
                $tok = $stmt->fetch();
                if (!$tok) {
                    return array_merge($baseInfo, ['state' => 'not_found']);
                }

                $base = array_merge($baseInfo, [
                    'tokenNumber' => (string)$tok['token_number'],
                    'prizeName' => (string)$tok['prize_name'],
                    'prizeLabel' => (string)$tok['prize_label'],
                    'prizeColour' => (string)$tok['prize_colour'],
                    'prizeKind' => (string)$tok['prize_kind'],
                    'visitorName' => $tok['visitor_name'] ? (string)$tok['visitor_name'] : null,
                ]);

                if ($tok['status'] === 'given') {
                    return array_merge($base, ['state' => 'already_given']);
                }
                if ($tok['status'] === 'expired') {
                    return array_merge($base, ['state' => 'expired']);
                }

                // Auto-claim on scan so visitor goes straight to WhatsApp without typing a phone number
                if ($tok['status'] === 'issued') {
                    $nowIsoStr = nowIso();
                    $pdo->prepare("UPDATE tokens SET status = 'claimed', claimed_at = ? WHERE id = ? AND status = 'issued'")
                        ->execute([$nowIsoStr, $tok['id']]);
                    $tok['status'] = 'claimed';
                    $tok['claimed_at'] = $nowIsoStr;
                }

                $baseUrl = resolveBaseUrl((string)$settings['public_base_url']);
                $counterUrl = $baseUrl . '/counter.html?token=' . rawurlencode((string)$tok['token_number']);
                $phoneStr = !empty($tok['phone_number']) ? (string)$tok['phone_number'] : null;

                return array_merge($base, [
                    'state' => 'claimed',
                    'autoRedirect' => true,
                    'maskedPhone' => $phoneStr ? maskPhone($phoneStr) : null,
                    'whatsappUrl' => buildWhatsappUrl(
                        (string)$settings['counter_whatsapp_number'],
                        (string)$tok['token_number'],
                        (string)$tok['prize_name'],
                        $phoneStr,
                        $counterUrl,
                        (string)$settings['event_title'],
                        $tok['visitor_name'] ? (string)$tok['visitor_name'] : null
                    ),
                ]);
            });
            respond($result);
        }

        // --------------------------------------------------------------------
        // Live Phone Eligibility Check
        // --------------------------------------------------------------------
        case 'check_phone': {
            $phone = normalizePhone((string)($_GET['phone'] ?? ''));
            if (!$phone) {
                respond(['valid' => false, 'alreadyReceivedGift' => false]);
            }
            $stmt = $pdo->prepare("SELECT 1 FROM tokens WHERE phone_number = ? AND status = 'given' LIMIT 1");
            $stmt->execute([$phone]);
            respond([
                'valid' => true,
                'alreadyReceivedGift' => (bool)$stmt->fetchColumn(),
            ]);
        }

        // --------------------------------------------------------------------
        // Visitor Claim Submission
        // --------------------------------------------------------------------
        case 'submit_claim': {
            if ($method !== 'POST') respond(['error' => 'Method not allowed'], 405);
            $body = getJsonBody();
            $claimKey = trim((string)($body['claimKey'] ?? $_GET['key'] ?? ''));
            $phone = normalizePhone((string)($body['phoneNumber'] ?? ''));
            $submittedName = sanitizeVisitorName(isset($body['visitorName']) ? (string)$body['visitorName'] : null);

            if (!$phone) {
                respond([
                    'ok' => false,
                    'state' => 'invalid_phone',
                    'message' => 'Please enter a valid 10-digit mobile number.',
                ], 400);
            }

            $outcome = runTx($pdo, function () use ($pdo, $claimKey, $phone, $submittedName) {
                $nowIsoStr = nowIso();
                expireStaleTokensTx($pdo, $nowIsoStr);
                $settings = getSettings($pdo);

                $stmt = $pdo->prepare('SELECT * FROM tokens WHERE claim_key = ?');
                $stmt->execute([$claimKey]);
                $tok = $stmt->fetch();

                if (!$tok) {
                    return ['http' => 404, 'body' => ['ok' => false, 'state' => 'not_found', 'message' => 'This claim link is not valid.']];
                }
                if ($tok['status'] === 'given') {
                    return ['http' => 409, 'body' => ['ok' => false, 'state' => 'already_given', 'tokenNumber' => $tok['token_number'], 'prizeName' => $tok['prize_name'], 'message' => 'This gift has already been collected.']];
                }
                if ($tok['status'] === 'expired') {
                    return ['http' => 410, 'body' => ['ok' => false, 'state' => 'expired', 'tokenNumber' => $tok['token_number'], 'message' => 'This token has expired. Please spin again!']];
                }

                $givenStmt = $pdo->prepare("SELECT 1 FROM tokens WHERE phone_number = ? AND status = 'given' LIMIT 1");
                $givenStmt->execute([$phone]);
                if ($givenStmt->fetchColumn()) {
                    return ['http' => 409, 'body' => ['ok' => false, 'state' => 'phone_already_given', 'tokenNumber' => $tok['token_number'], 'prizeName' => $tok['prize_name'], 'message' => 'This number has already received a gift.']];
                }

                $finalName = $tok['visitor_name'] ? (string)$tok['visitor_name'] : $submittedName;

                $baseUrl = resolveBaseUrl((string)$settings['public_base_url']);
                $counterUrl = $baseUrl . '/counter.html?token=' . rawurlencode((string)$tok['token_number']);
                $waUrl = buildWhatsappUrl(
                    (string)$settings['counter_whatsapp_number'],
                    (string)$tok['token_number'],
                    (string)$tok['prize_name'],
                    $phone,
                    $counterUrl,
                    (string)$settings['event_title'],
                    $finalName
                );

                if ($tok['status'] === 'claimed') {
                    if (empty($tok['phone_number'])) {
                        $pdo->prepare("UPDATE tokens SET phone_number = ?, visitor_name = ? WHERE id = ? AND status = 'claimed'")
                            ->execute([$phone, $finalName, $tok['id']]);
                        return ['http' => 200, 'body' => [
                            'ok' => true,
                            'state' => 'claimed',
                            'tokenNumber' => $tok['token_number'],
                            'prizeName' => $tok['prize_name'],
                            'visitorName' => $finalName,
                            'whatsappUrl' => $waUrl,
                        ]];
                    }
                    if ($tok['phone_number'] === $phone) {
                        return ['http' => 200, 'body' => [
                            'ok' => true,
                            'state' => 'claimed',
                            'tokenNumber' => $tok['token_number'],
                            'prizeName' => $tok['prize_name'],
                            'visitorName' => $finalName,
                            'whatsappUrl' => $waUrl,
                        ]];
                    }
                    return ['http' => 409, 'body' => ['ok' => false, 'state' => 'already_claimed_other', 'tokenNumber' => $tok['token_number'], 'message' => 'This token was already claimed by another number.']];
                }

                $pdo->prepare("UPDATE tokens SET status = 'claimed', phone_number = ?, visitor_name = ?, claimed_at = ? WHERE id = ? AND status = 'issued'")
                    ->execute([$phone, $finalName, $nowIsoStr, $tok['id']]);

                return ['http' => 200, 'body' => [
                    'ok' => true,
                    'state' => 'claimed',
                    'tokenNumber' => $tok['token_number'],
                    'prizeName' => $tok['prize_name'],
                    'visitorName' => $finalName,
                    'whatsappUrl' => $waUrl,
                ]];
            });

            respond($outcome['body'], $outcome['http']);
        }

        // --------------------------------------------------------------------
        // Auth: Counter & Admin (PIN verified on server!)
        // --------------------------------------------------------------------
        case 'auth_counter':
        case 'auth_admin': {
            $role = $action === 'auth_admin' ? 'admin' : 'counter';
            if ($method === 'GET') {
                respond(['authorized' => isAuthorizedRole($pdo, $role, $sessionSecret)]);
            }
            if ($method === 'DELETE') {
                clearRoleCookie($role);
                respond(['ok' => true]);
            }
            if ($method === 'POST') {
                $body = getJsonBody();
                $pin = trim((string)($body['pin'] ?? ''));
                $settings = getSettings($pdo);
                $hash = $role === 'admin' ? (string)$settings['admin_pin_hash'] : (string)$settings['counter_pin_hash'];
                if ($pin === '' || !password_verify($pin, $hash)) {
                    respond(['ok' => false, 'error' => 'Incorrect ' . ucfirst($role) . ' PIN.'], 401);
                }
                setRoleCookie($role, $hash, $sessionSecret);
                respond(['ok' => true]);
            }
            respond(['error' => 'Method not allowed'], 405);
        }

        // --------------------------------------------------------------------
        // Counter Live Queue
        // --------------------------------------------------------------------
        case 'counter_claims': {
            requireRole($pdo, 'counter', $sessionSecret);
            $snapshot = runTx($pdo, function () use ($pdo) {
                $nowIsoStr = nowIso();
                expireStaleTokensTx($pdo, $nowIsoStr);

                $rows = $pdo->query("
                    SELECT t.*,
                      CASE WHEN t.phone_number IS NOT NULL AND t.phone_number != '' THEN
                        EXISTS(
                          SELECT 1 FROM tokens g
                          WHERE g.phone_number = t.phone_number AND g.status = 'given'
                        )
                      ELSE 0 END as phone_given
                    FROM tokens t
                    WHERE t.status = 'claimed'
                    ORDER BY t.claimed_at ASC, t.seq ASC
                ")->fetchAll();

                $claims = array_map(fn($r) => [
                    'id' => (string)$r['id'],
                    'tokenNumber' => (string)$r['token_number'],
                    'prizeId' => (string)$r['prize_id'],
                    'prizeName' => (string)$r['prize_name'],
                    'prizeLabel' => (string)$r['prize_label'],
                    'prizeKind' => (string)$r['prize_kind'],
                    'prizeColour' => (string)$r['prize_colour'],
                    'phoneNumber' => (string)($r['phone_number'] ?? ''),
                    'visitorName' => $r['visitor_name'] ? (string)$r['visitor_name'] : null,
                    'claimedAt' => (string)($r['claimed_at'] ?? $r['issued_at']),
                    'issuedAt' => (string)$r['issued_at'],
                    'status' => (string)$r['status'],
                    'phoneAlreadyReceivedGift' => (bool)$r['phone_given'],
                ], $rows);

                $stockRows = $pdo->query("
                    SELECT id, name, label, colour, stock, kind
                    FROM prizes
                    WHERE active = 1 AND kind = 'special'
                    ORDER BY sort_order ASC, name ASC
                ")->fetchAll();

                $stock = array_map(fn($p) => [
                    'id' => (string)$p['id'],
                    'name' => (string)$p['name'],
                    'label' => (string)$p['label'],
                    'colour' => (string)$p['colour'],
                    'stock' => (int)($p['stock'] ?? 0),
                    'kind' => (string)$p['kind'],
                ], $stockRows);

                $givenCount = (int)$pdo->query("SELECT COUNT(*) FROM tokens WHERE status = 'given'")->fetchColumn();

                return [
                    'claims' => $claims,
                    'stock' => $stock,
                    'givenTodayCount' => $givenCount,
                    'serverTime' => $nowIsoStr,
                ];
            });
            respond($snapshot);
        }

        // --------------------------------------------------------------------
        // Counter Search (by Token Number or Phone)
        // --------------------------------------------------------------------
        case 'counter_search': {
            requireRole($pdo, 'counter', $sessionSecret);
            $q = trim((string)($_GET['q'] ?? ''));
            if ($q === '') respond(['results' => []]);

            $results = runTx($pdo, function () use ($pdo, $q) {
                expireStaleTokensTx($pdo, nowIso());
                $upper = strtoupper($q);
                $digits = preg_replace('/\D+/', '', $q) ?? '';
                $avNum = $digits !== '' ? 'AV-' . $digits : '__NONE__';
                $likeUpper = '%' . $upper . '%';
                $likeDigits = $digits !== '' ? '%' . $digits . '%' : '__NONE__';

                $stmt = $pdo->prepare("
                    SELECT t.*,
                      CASE WHEN t.phone_number IS NOT NULL AND t.phone_number != '' THEN
                        EXISTS(
                          SELECT 1 FROM tokens g
                          WHERE g.phone_number = t.phone_number AND g.status = 'given'
                        )
                      ELSE 0 END as phone_given
                    FROM tokens t
                    WHERE UPPER(t.token_number) = ?
                       OR UPPER(t.token_number) = ?
                       OR UPPER(t.token_number) LIKE ?
                       OR (t.phone_number IS NOT NULL AND t.phone_number LIKE ?)
                       OR (t.visitor_name IS NOT NULL AND UPPER(t.visitor_name) LIKE ?)
                    ORDER BY t.seq DESC
                    LIMIT 20
                ");
                $stmt->execute([$upper, $avNum, $likeUpper, $likeDigits, $likeUpper]);
                $rows = $stmt->fetchAll();

                return array_map(fn($r) => [
                    'id' => (string)$r['id'],
                    'tokenNumber' => (string)$r['token_number'],
                    'prizeName' => (string)$r['prize_name'],
                    'prizeKind' => (string)$r['prize_kind'],
                    'prizeColour' => (string)$r['prize_colour'],
                    'status' => (string)$r['status'],
                    'phoneNumber' => $r['phone_number'],
                    'visitorName' => $r['visitor_name'] ? (string)$r['visitor_name'] : null,
                    'issuedAt' => (string)$r['issued_at'],
                    'claimedAt' => $r['claimed_at'],
                    'givenAt' => $r['given_at'],
                    'phoneAlreadyReceivedGift' => (bool)$r['phone_given'],
                ], $rows);
            });
            respond(['results' => $results]);
        }

        // --------------------------------------------------------------------
        // Counter Mark Given (Atomic First-Tap-Wins + Phone Uniqueness)
        // --------------------------------------------------------------------
        case 'counter_give': {
            if ($method !== 'POST') respond(['error' => 'Method not allowed'], 405);
            requireRole($pdo, 'counter', $sessionSecret);
            $body = getJsonBody();
            $ref = trim((string)($body['tokenId'] ?? $body['tokenNumber'] ?? ''));
            $staffPhoneRaw = isset($body['phoneNumber']) ? trim((string)$body['phoneNumber']) : '';
            $staffPhone = $staffPhoneRaw !== '' ? normalizePhone($staffPhoneRaw) : null;
            if ($staffPhoneRaw !== '' && !$staffPhone) {
                respond(['ok' => false, 'code' => 'INVALID_PHONE', 'message' => 'Enter a valid 10-digit WhatsApp number (or leave blank).'], 400);
            }
            if ($ref === '') {
                respond(['ok' => false, 'code' => 'NOT_FOUND', 'message' => 'Missing token reference.'], 400);
            }

            $outcome = runTx($pdo, function () use ($pdo, $ref, $staffPhone) {
                $nowIsoStr = nowIso();
                expireStaleTokensTx($pdo, $nowIsoStr);

                $stmt = $pdo->prepare('SELECT * FROM tokens WHERE id = ? OR UPPER(token_number) = UPPER(?)');
                $stmt->execute([$ref, $ref]);
                $tok = $stmt->fetch();

                if (!$tok) {
                    return ['http' => 404, 'body' => ['ok' => false, 'code' => 'NOT_FOUND', 'message' => 'Token not found.']];
                }
                if ($tok['status'] === 'given') {
                    return ['http' => 409, 'body' => ['ok' => false, 'code' => 'ALREADY_GIVEN', 'tokenNumber' => $tok['token_number'], 'givenAt' => $tok['given_at'], 'message' => "Gift for {$tok['token_number']} was already given."]];
                }
                if ($tok['status'] === 'expired') {
                    return ['http' => 410, 'body' => ['ok' => false, 'code' => 'EXPIRED', 'tokenNumber' => $tok['token_number'], 'message' => "Token {$tok['token_number']} has expired."]];
                }
                if ($tok['status'] !== 'claimed') {
                    return ['http' => 409, 'body' => ['ok' => false, 'code' => 'NOT_CLAIMED', 'tokenNumber' => $tok['token_number'], 'message' => "Token {$tok['token_number']} has not been scanned yet."]];
                }

                $finalPhone = $staffPhone ?? (!empty($tok['phone_number']) ? (string)$tok['phone_number'] : null);
                if ($finalPhone !== null) {
                    $dup = $pdo->prepare("SELECT token_number FROM tokens WHERE phone_number = ? AND status = 'given' AND id != ? LIMIT 1");
                    $dup->execute([$finalPhone, $tok['id']]);
                    $dupToken = $dup->fetchColumn();
                    if ($dupToken) {
                        return ['http' => 409, 'body' => ['ok' => false, 'code' => 'PHONE_ALREADY_GIVEN', 'tokenNumber' => $tok['token_number'], 'message' => "Refused: WhatsApp number {$finalPhone} already received a gift ({$dupToken})."]];
                    }
                }

                $upd = $pdo->prepare("UPDATE tokens SET status = 'given', given_at = ?, phone_number = COALESCE(?, phone_number) WHERE id = ? AND status = 'claimed'");
                $upd->execute([$nowIsoStr, $finalPhone, $tok['id']]);
                if ($upd->rowCount() !== 1) {
                    return ['http' => 409, 'body' => ['ok' => false, 'code' => 'ALREADY_GIVEN', 'tokenNumber' => $tok['token_number'], 'message' => "Gift for {$tok['token_number']} was already given."]];
                }

                return ['http' => 200, 'body' => [
                    'ok' => true,
                    'code' => 'GIVEN',
                    'tokenNumber' => $tok['token_number'],
                    'givenAt' => $nowIsoStr,
                    'message' => "Gift handed over for {$tok['token_number']}.",
                ]];
            });

            respond($outcome['body'], $outcome['http']);
        }

        // --------------------------------------------------------------------
        // Admin Summary
        // --------------------------------------------------------------------
        case 'admin_summary': {
            requireRole($pdo, 'admin', $sessionSecret);
            $summary = runTx($pdo, function () use ($pdo) {
                $nowTs = time();
                expireStaleTokensTx($pdo, gmdate('Y-m-d\TH:i:s\Z', $nowTs));
                $settings = getSettings($pdo);
                $allPrizes = $pdo->query('SELECT * FROM prizes ORDER BY sort_order ASC, name ASC')->fetchAll();

                $totals = $pdo->query("
                    SELECT
                      COUNT(*) as totalSpins,
                      SUM(CASE WHEN prize_kind = 'special' THEN 1 ELSE 0 END) as specialSpins,
                      SUM(CASE WHEN prize_kind = 'fallback' THEN 1 ELSE 0 END) as stickerSpins,
                      SUM(CASE WHEN status = 'given' THEN 1 ELSE 0 END) as totalGiven,
                      SUM(CASE WHEN status = 'claimed' THEN 1 ELSE 0 END) as pendingClaims,
                      SUM(CASE WHEN status = 'issued' THEN 1 ELSE 0 END) as unclaimedIssued,
                      SUM(CASE WHEN status = 'expired' THEN 1 ELSE 0 END) as expiredCount
                    FROM tokens
                ")->fetch();

                $perRows = $pdo->query("
                    SELECT prize_id,
                      COUNT(*) as totalSpins,
                      SUM(CASE WHEN status = 'given' THEN 1 ELSE 0 END) as givenCount,
                      SUM(CASE WHEN status IN ('issued', 'claimed') THEN 1 ELSE 0 END) as pendingCount
                    FROM tokens GROUP BY prize_id
                ")->fetchAll();
                $perMap = [];
                foreach ($perRows as $r) {
                    $perMap[$r['prize_id']] = $r;
                }

                $prizes = array_map(function ($p) use ($perMap) {
                    $st = $perMap[$p['id']] ?? null;
                    return [
                        'id' => (string)$p['id'],
                        'name' => (string)$p['name'],
                        'label' => (string)$p['label'],
                        'colour' => (string)$p['colour'],
                        'kind' => (string)$p['kind'],
                        'weight' => (int)$p['weight'],
                        'stock' => $p['kind'] === 'fallback' ? null : (int)($p['stock'] ?? 0),
                        'segments' => (int)$p['segments'],
                        'sortOrder' => (int)$p['sort_order'],
                        'active' => (bool)$p['active'],
                        'totalSpins' => (int)($st['totalSpins'] ?? 0),
                        'givenCount' => (int)($st['givenCount'] ?? 0),
                        'pendingCount' => (int)($st['pendingCount'] ?? 0),
                    ];
                }, $allPrizes);

                $recent = $pdo->query("
                    SELECT token_number, claim_key, prize_name, prize_kind, prize_colour,
                           status, phone_number, visitor_name, issued_at, claimed_at, given_at
                    FROM tokens ORDER BY seq DESC LIMIT 25
                ")->fetchAll();

                $gapSec = max(0, (int)$settings['gap_minutes']) * 60;
                $remainingSec = 0;
                if ($gapSec > 0 && !empty($settings['last_special_prize_at'])) {
                    $lastTs = strtotime((string)$settings['last_special_prize_at']);
                    if ($lastTs !== false) {
                        $remainingSec = max(0, $gapSec - ($nowTs - $lastTs));
                    }
                }

                return [
                    'totalSpins' => (int)($totals['totalSpins'] ?? 0),
                    'specialSpins' => (int)($totals['specialSpins'] ?? 0),
                    'stickerSpins' => (int)($totals['stickerSpins'] ?? 0),
                    'totalGiven' => (int)($totals['totalGiven'] ?? 0),
                    'pendingClaims' => (int)($totals['pendingClaims'] ?? 0),
                    'unclaimedIssued' => (int)($totals['unclaimedIssued'] ?? 0),
                    'expiredCount' => (int)($totals['expiredCount'] ?? 0),
                    'gapStatus' => [
                        'gapMinutes' => (int)$settings['gap_minutes'],
                        'lastSpecialPrizeAt' => $settings['last_special_prize_at'],
                        'isOpen' => $remainingSec === 0,
                        'secondsRemaining' => $remainingSec,
                    ],
                    'prizes' => $prizes,
                    'settings' => [
                        'eventTitle' => (string)$settings['event_title'],
                        'gapMinutes' => (int)$settings['gap_minutes'],
                        'spinLockSeconds' => (int)$settings['spin_lock_seconds'],
                        'tokenExpiryMinutes' => (int)$settings['token_expiry_minutes'],
                        'counterWhatsappNumber' => (string)$settings['counter_whatsapp_number'],
                        'publicBaseUrl' => (string)$settings['public_base_url'],
                        'bilingualTelugu' => (bool)$settings['bilingual_telugu'],
                        'soundEnabled' => (bool)$settings['sound_enabled'],
                    ],
                    'recentTokens' => array_map(fn($r) => [
                        'tokenNumber' => (string)$r['token_number'],
                        'claimKey' => (string)$r['claim_key'],
                        'prizeName' => (string)$r['prize_name'],
                        'prizeKind' => (string)$r['prize_kind'],
                        'prizeColour' => (string)$r['prize_colour'],
                        'status' => (string)$r['status'],
                        'phoneNumber' => $r['phone_number'],
                        'visitorName' => $r['visitor_name'] ? (string)$r['visitor_name'] : null,
                        'issuedAt' => (string)$r['issued_at'],
                        'claimedAt' => $r['claimed_at'],
                        'givenAt' => $r['given_at'],
                    ], $recent),
                    'detectedBaseUrl' => resolveBaseUrl((string)$settings['public_base_url']),
                ];
            });
            respond($summary);
        }

        // --------------------------------------------------------------------
        // Admin Update Settings
        // --------------------------------------------------------------------
        case 'admin_settings': {
            if ($method !== 'POST' && $method !== 'PATCH') respond(['error' => 'Method not allowed'], 405);
            requireRole($pdo, 'admin', $sessionSecret);
            $body = getJsonBody();

            $newCounterPin = isset($body['newCounterPin']) ? trim((string)$body['newCounterPin']) : '';
            $newAdminPin = isset($body['newAdminPin']) ? trim((string)$body['newAdminPin']) : '';

            if ($newCounterPin !== '' && strlen($newCounterPin) < 4) {
                respond(['error' => 'Counter PIN must be at least 4 characters.'], 400);
            }
            if ($newAdminPin !== '' && strlen($newAdminPin) < 4) {
                respond(['error' => 'Admin PIN must be at least 4 characters.'], 400);
            }

            $updated = runTx($pdo, function () use ($pdo, $body, $newCounterPin, $newAdminPin) {
                $cur = getSettings($pdo);
                $title = isset($body['eventTitle']) && trim((string)$body['eventTitle']) !== ''
                    ? substr(trim((string)$body['eventTitle']), 0, 120)
                    : (string)$cur['event_title'];
                $gap = isset($body['gapMinutes']) && is_numeric($body['gapMinutes'])
                    ? max(0, min(240, (int)$body['gapMinutes']))
                    : (int)$cur['gap_minutes'];
                $lock = isset($body['spinLockSeconds']) && is_numeric($body['spinLockSeconds'])
                    ? max(0, min(180, (int)$body['spinLockSeconds']))
                    : (int)$cur['spin_lock_seconds'];
                $exp = isset($body['tokenExpiryMinutes']) && is_numeric($body['tokenExpiryMinutes'])
                    ? max(1, min(240, (int)$body['tokenExpiryMinutes']))
                    : (int)$cur['token_expiry_minutes'];
                $wa = isset($body['counterWhatsappNumber']) && trim((string)$body['counterWhatsappNumber']) !== ''
                    ? trim((string)$body['counterWhatsappNumber'])
                    : (string)$cur['counter_whatsapp_number'];
                $pubUrl = array_key_exists('publicBaseUrl', $body)
                    ? rtrim(trim((string)$body['publicBaseUrl']), '/')
                    : (string)$cur['public_base_url'];
                if ($pubUrl !== '' && !preg_match('#^https?://[^\s/]+#i', $pubUrl)) {
                    respond(['error' => 'Public Base URL must start with https:// (or leave it blank). Phone numbers go in the WhatsApp Number field.'], 400);
                }
                $bilingual = array_key_exists('bilingualTelugu', $body)
                    ? ((bool)$body['bilingualTelugu'] ? 1 : 0)
                    : (int)$cur['bilingual_telugu'];
                $sound = array_key_exists('soundEnabled', $body)
                    ? ((bool)$body['soundEnabled'] ? 1 : 0)
                    : (int)$cur['sound_enabled'];
                $counterHash = $newCounterPin !== '' ? password_hash($newCounterPin, PASSWORD_DEFAULT) : (string)$cur['counter_pin_hash'];
                $adminHash = $newAdminPin !== '' ? password_hash($newAdminPin, PASSWORD_DEFAULT) : (string)$cur['admin_pin_hash'];
                $lastSpecial = !empty($body['resetGapTimer']) ? null : $cur['last_special_prize_at'];

                $pdo->prepare("
                    UPDATE settings SET
                      event_title = ?, gap_minutes = ?, spin_lock_seconds = ?, token_expiry_minutes = ?,
                      last_special_prize_at = ?, counter_whatsapp_number = ?, counter_pin_hash = ?,
                      admin_pin_hash = ?, public_base_url = ?, bilingual_telugu = ?, sound_enabled = ?
                    WHERE id = 1
                ")->execute([
                    $title, $gap, $lock, $exp, $lastSpecial, $wa,
                    $counterHash, $adminHash, $pubUrl, $bilingual, $sound,
                ]);

                return getSettings($pdo);
            });

            if ($newAdminPin !== '') {
                setRoleCookie('admin', (string)$updated['admin_pin_hash'], $sessionSecret);
            }

            respond(['ok' => true]);
        }

        // --------------------------------------------------------------------
        // Admin Upsert Prize
        // --------------------------------------------------------------------
        case 'admin_prize': {
            if ($method !== 'POST') respond(['error' => 'Method not allowed'], 405);
            requireRole($pdo, 'admin', $sessionSecret);
            $body = getJsonBody();

            $name = trim((string)($body['name'] ?? ''));
            $label = trim((string)($body['label'] ?? $name));
            $colour = trim((string)($body['colour'] ?? '#2563EB'));
            $kind = ($body['kind'] ?? 'special') === 'fallback' ? 'fallback' : 'special';
            $active = array_key_exists('active', $body) ? (bool)$body['active'] : true;
            $segments = max(1, min(8, (int)($body['segments'] ?? 1)));
            $sortOrder = (int)($body['sortOrder'] ?? 0);
            $weight = max(0, (int)($body['weight'] ?? 10));
            $stock = $kind === 'fallback' ? null : max(0, (int)($body['stock'] ?? 0));

            if ($name === '' || $label === '') {
                respond(['error' => 'Prize name and wheel label are required.'], 400);
            }

            $saved = runTx($pdo, function () use ($pdo, $body, $name, $label, $colour, $kind, $active, $segments, $sortOrder, $weight, $stock) {
                $id = trim((string)($body['id'] ?? ''));
                if ($id === '') $id = generateId('prize');

                $existingStmt = $pdo->prepare('SELECT * FROM prizes WHERE id = ?');
                $existingStmt->execute([$id]);
                $existing = $existingStmt->fetch();

                if ($existing && $existing['kind'] === 'fallback' && ($kind !== 'fallback' || !$active)) {
                    $chk = $pdo->prepare("SELECT COUNT(*) FROM prizes WHERE kind = 'fallback' AND active = 1 AND id != ?");
                    $chk->execute([$id]);
                    if ((int)$chk->fetchColumn() === 0) {
                        return ['error' => 'At least one active sticker (fallback) prize is required.'];
                    }
                }

                if ($existing) {
                    $pdo->prepare("
                        UPDATE prizes SET name = ?, label = ?, colour = ?, weight = ?, stock = ?,
                               kind = ?, segments = ?, sort_order = ?, active = ?
                        WHERE id = ?
                    ")->execute([$name, $label, $colour, $weight, $stock, $kind, $segments, $sortOrder, $active ? 1 : 0, $id]);
                } else {
                    $pdo->prepare("
                        INSERT INTO prizes (id, name, label, colour, weight, stock, kind, segments, sort_order, active)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ")->execute([$id, $name, $label, $colour, $weight, $stock, $kind, $segments, $sortOrder, $active ? 1 : 0]);
                }

                return ['ok' => true, 'id' => $id];
            });

            if (!empty($saved['error'])) {
                respond(['error' => $saved['error']], 400);
            }
            respond($saved);
        }

        // --------------------------------------------------------------------
        // Admin Delete Prize
        // --------------------------------------------------------------------
        case 'admin_delete_prize': {
            if ($method !== 'POST' && $method !== 'DELETE') respond(['error' => 'Method not allowed'], 405);
            requireRole($pdo, 'admin', $sessionSecret);
            $body = getJsonBody();
            $id = trim((string)($body['id'] ?? $_GET['id'] ?? ''));
            if ($id === '') respond(['error' => 'Missing prize id.'], 400);

            $res = runTx($pdo, function () use ($pdo, $id) {
                $stmt = $pdo->prepare('SELECT * FROM prizes WHERE id = ?');
                $stmt->execute([$id]);
                $target = $stmt->fetch();
                if (!$target) return ['error' => 'Prize not found.'];

                if ($target['kind'] === 'fallback') {
                    $chk = $pdo->prepare("SELECT COUNT(*) FROM prizes WHERE kind = 'fallback' AND active = 1 AND id != ?");
                    $chk->execute([$id]);
                    if ((int)$chk->fetchColumn() === 0) {
                        return ['error' => 'Cannot delete the last sticker (fallback) prize.'];
                    }
                }

                $pdo->prepare('DELETE FROM prizes WHERE id = ?')->execute([$id]);
                return ['ok' => true];
            });

            if (!empty($res['error'])) respond(['error' => $res['error']], 400);
            respond(['ok' => true]);
        }

        // --------------------------------------------------------------------
        // Admin Reset Test Tokens
        // --------------------------------------------------------------------
        // Kiosk "NEXT TURN" button: frees the wheel immediately instead of waiting for the spin lock.
        // Only clears the short spin lock — the special-prize gap timer is NOT touched.
        // --------------------------------------------------------------------
        case 'next_turn': {
            if ($method !== 'POST') respond(['error' => 'Method not allowed'], 405);
            runTx($pdo, function () use ($pdo) {
                $pdo->exec('UPDATE settings SET last_spin_at = NULL WHERE id = 1;');
            });
            respond(['ok' => true]);
        }

        // --------------------------------------------------------------------
        case 'admin_reset': {
            if ($method !== 'POST') respond(['error' => 'Method not allowed'], 405);
            requireRole($pdo, 'admin', $sessionSecret);
            runTx($pdo, function () use ($pdo) {
                $pdo->exec('DELETE FROM tokens;');
                $pdo->exec("DELETE FROM sqlite_sequence WHERE name = 'tokens';");
                $pdo->exec('UPDATE settings SET last_special_prize_at = NULL, last_spin_at = NULL WHERE id = 1;');
            });
            respond(['ok' => true]);
        }

        default:
            respond(['error' => 'Unknown API action.'], 404);
    }
} catch (Throwable $e) {
    respond(['error' => 'Server error: ' . $e->getMessage()], 500);
}
