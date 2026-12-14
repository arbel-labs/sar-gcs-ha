<?php
// Mengembalikan nama web server yang melayani request.
// Dipakai tests/lb_distribution.sh dan tests/probe.py untuk melihat pembagian beban.
header('Content-Type: text/plain; charset=utf-8');
header('Cache-Control: no-store');
echo gethostname();
