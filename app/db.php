<?php
declare(strict_types=1);

/**
 * Helper koneksi database lewat MySQL Router lokal (dipasang di setiap web server).
 *   mode 'rw' → port 6446 → Router meneruskan ke PRIMARY (boleh tulis)
 *   mode 'ro' → port 6447 → Router meneruskan ke SECONDARY (baca; kalau tidak ada, ke PRIMARY)
 * config.php dibuat Ansible (role app) dari variabel di inventory/group_vars.
 */
function app_config(): array
{
    static $cfg = null;
    if ($cfg === null) {
        $file = __DIR__ . '/config.php';
        $cfg = is_file($file) ? (array) require $file : [];
    }
    return $cfg;
}

function db_connect(string $mode = 'rw'): mysqli
{
    $cfg = app_config();
    if ($cfg === []) {
        throw new RuntimeException('config.php belum ada — jalankan role app lewat Ansible');
    }

    mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);
    $db = mysqli_init();
    if ($db === false) {
        throw new RuntimeException('mysqli_init gagal');
    }

    // Gagal cepat saat failover supaya request tidak menggantung lama.
    $db->options(MYSQLI_OPT_CONNECT_TIMEOUT, 3);
    $db->options(MYSQLI_OPT_READ_TIMEOUT, 5);

    // Akun MySQL 8.4 memakai caching_sha2_password: login penuh lewat TCP butuh koneksi aman.
    // Router punya sertifikat self-signed, jadi pakai TLS tanpa verifikasi sertifikat (cukup untuk lab).
    $db->ssl_set(null, null, null, null, null);

    $port = $mode === 'ro' ? (int) $cfg['db_port_ro'] : (int) $cfg['db_port_rw'];
    $db->real_connect(
        (string) $cfg['db_host'],
        (string) $cfg['db_user'],
        (string) $cfg['db_password'],
        (string) $cfg['db_name'],
        $port,
        null,
        MYSQLI_CLIENT_SSL | MYSQLI_CLIENT_SSL_DONT_VERIFY_SERVER_CERT
    );
    $db->set_charset('utf8mb4');
    return $db;
}

function h(?string $s): string
{
    return htmlspecialchars((string) $s, ENT_QUOTES, 'UTF-8');
}
