<?php
declare(strict_types=1);

/**
 * Hasil yang mahal dihitung sekali, lalu dipakai bersama oleh semua permintaan di web server ini.
 *
 * Tempatnya APCu: memori milik Apache yang bisa dibaca semua proses PHP-nya, dan kosong lagi setelah Apache di-restart.
 * Ibarat papan pengumuman: satu orang bertanya ke dalam lalu menuliskan jawabannya, yang lain cukup membaca papan.
 * Tiap web server punya papannya sendiri. Tanpa APCu semuanya tetap benar, hanya tidak dihemat.
 */
function cache_ready(): bool
{
    return function_exists('apcu_enabled') && apcu_enabled();
}

/**
 * Kembalikan [hasil, umurnya dalam detik]. Hasil yang umurnya belum lewat $maxAge langsung dipakai.
 *
 * Kalau sudah lewat dan banyak permintaan datang bersamaan, hanya satu yang menghitung ulang. Yang lain memakai hasil lama
 * selama umurnya belum lewat $maxStale, atau menunggu yang sedang menghitung.
 */
function shared_result(string $key, float $maxAge, float $maxStale, callable $compute): array
{
    if (!cache_ready()) {
        return [$compute(), 0.0];
    }
    $giveUp = microtime(true) + 2.5;
    while (true) {
        $saved = apcu_fetch($key);
        // Umur negatif = jam VM baru saja dimundurkan (setelah resume): anggap kedaluwarsa.
        $age = is_array($saved) ? microtime(true) - $saved['at'] : INF;
        $age = $age < 0 ? INF : $age;
        if ($age <= $maxAge) {
            return [$saved['value'], $age];
        }
        // apcu_add hanya berhasil untuk satu proses. Kunci lepas sendiri setelah 10 detik kalau proses itu mati di tengah.
        if (apcu_add($key . '.lock', 1, 10)) {
            try {
                $value = $compute();
                apcu_store($key, ['at' => microtime(true), 'value' => $value]);
                return [$value, 0.0];
            } finally {
                apcu_delete($key . '.lock');
            }
        }
        if ($age <= $maxStale) {
            return [$saved['value'], $age];
        }
        if (microtime(true) > $giveUp) {
            return [$compute(), 0.0];
        }
        usleep(20000);
    }
}
