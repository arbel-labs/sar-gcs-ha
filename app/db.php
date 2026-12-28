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

/**
 * Sambung ke Router. Batas waktu dalam detik (mysqli hanya menerima bilangan bulat): menyambung, dan menunggu tiap
 * balasan server.
 */
function db_connect(string $mode = 'rw', int $connectTimeout = 3, int $readTimeout = 5): mysqli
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
    $db->options(MYSQLI_OPT_CONNECT_TIMEOUT, $connectTimeout);
    $db->options(MYSQLI_OPT_READ_TIMEOUT, $readTimeout);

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

/**
 * Catat error lengkap di log web server (/var/log/apache2/error.log) dan kembalikan kalimat umum untuk client.
 * Pesan asli MySQL bisa memuat nama user, alamat host, atau potongan query, jadi tidak dikirim keluar.
 */
function public_error(string $where, Throwable $e): string
{
    error_log(sprintf('gcs %s: [%d] %s', $where, $e->getCode(), $e->getMessage()));
    return 'database sedang tidak bisa dipakai (detail di log web server)';
}

function h(?string $s): string
{
    return htmlspecialchars((string) $s, ENT_QUOTES, 'UTF-8');
}
