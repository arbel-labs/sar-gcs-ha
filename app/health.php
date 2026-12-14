<?php
// Dipakai HAProxy (option httpchk GET /health.php). Sengaja TIDAK menyentuh database:
// kalau DB bermasalah, web server tetap dianggap sehat dan tidak dikeluarkan dari load balancer.
header('Content-Type: text/plain; charset=utf-8');
header('Cache-Control: no-store');
echo 'OK ' . gethostname() . "\n";
