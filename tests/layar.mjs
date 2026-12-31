/*
 * Uji dashboard di browser sungguhan (Edge atau Chrome tanpa jendela). Jalan di laptop, butuh Node 22 ke atas:
 *
 *   node tests/layar.mjs                  semua bagian (±2,5 menit)
 *   node tests/layar.mjs muat kontras     bagian tertentu
 *   node tests/layar.mjs muat --foto=DIR  sekalian simpan gambar tiap menu
 *   node tests/layar.mjs luar --kabel     tunggu sampai kabel LAN dicabut atau Wi-Fi dimatikan, baru uji (tanpa blokir)
 *
 *   luar        halaman dan peta jalan tanpa internet: semua alamat di luar lab diblokir sejak browser dibuka
 *   muat        tiap menu muat satu layar tanpa scroll: 7 ukuran, mode Sederhana/Detail, tema gelap/terang
 *   kontras     semua tulisan terbaca (perbandingan terang tulisan dan latarnya minimal 4,5 banding 1), kecuali hiasan
 *               dan tombol yang sedang tidak bisa dipakai
 *   peringatan  baterai, sinyal, hilang kontak, tombol Mengerti, dan layanan yang sedang bermasalah
 *   sembunyi    tab yang tersembunyi berhenti bertanya; dengan suara menyala tetap bertanya tiap 10 detik dan tetap berbunyi,
 *               juga setelah browser memperlambat tab itu
 *   banyak      100 drone sekaligus (batas dari server), 30 di antaranya hilang kontak
 *   jejak       unduhan GPX dan CSV dari kartu drone
 *
 * Hanya membaca: keadaan drone dibuat dengan mengubah jawaban status.php di dalam browser, bukan di database.
 * CA lab harus sudah dipercaya Windows (README, bagian Keamanan). Browser lain: PERAMBAN="C:/.../chrome.exe".
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const VIP = 'https://192.168.10.10/';
const LAB = ['192.168.10.10', '192.168.10.40'];   // VIP, dan ctrl untuk tombol uji failover
const UKURAN = [[1920, 940], [1536, 730], [1366, 625], [1024, 700], [768, 960], [390, 720], [360, 620]];
const PERAMBAN = [process.env.PERAMBAN, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe'].find(p => p && fs.existsSync(p));

const argumen = process.argv.slice(2);
const foto = argumen.find(a => a.startsWith('--foto='))?.slice(7);
const kabel = argumen.includes('--kabel');
const diminta = argumen.filter(a => !a.startsWith('--'));
const tunggu = ms => new Promise(r => setTimeout(r, ms));

let gagal = 0;
function hasil(lulus, teks) {
  if (!lulus) { gagal++; }
  console.log(`${lulus ? '[OK]   ' : '[GAGAL]'} ${teks}`);
}

// ---------------------------------------------------------------- internet laptop, untuk --kabel
const jam = () => new Date().toLocaleTimeString('id-ID', { hour12: false });

function adaInternet() {
  return new Promise(jawab => {
    const s = net.connect({ host: '1.1.1.1', port: 443, timeout: 2000 });
    s.on('connect', () => { s.destroy(); jawab(true); });
    s.on('error', () => jawab(false));
    s.on('timeout', () => { s.destroy(); jawab(false); });
  });
}

/** Kabel yang dicabut membuat alamat IP kartunya hilang. Baru setelah itu diperiksa apakah internetnya memang putus. */
async function tungguPutus(menit) {
  const kartu = () => Object.values(os.networkInterfaces()).flat().filter(a => a.family === 'IPv4').map(a => a.address);
  const awal = kartu();
  console.log(`${jam()} menunggu internet laptop diputus, paling lama ${menit} menit`);
  for (let i = 0; i < menit * 60; i++) {
    await tunggu(1000);
    if (awal.some(a => !kartu().includes(a)) && !await adaInternet()) { console.log(`${jam()} internet putus, mulai uji`); return; }
  }
  throw new Error('internet laptop tidak pernah putus');
}

// ---------------------------------------------------------------- browser, lewat Chrome DevTools Protocol
let browser;
let profil;
const alamat = [];        // semua URL yang diminta halaman
const galat = [];         // galat JavaScript dan konsol
let ubah = null;          // pengubah jawaban status.php untuk bagian "peringatan"
let tanya = 0;            // berapa kali status.php diminta
let ws;
let nomor = 0;
const janji = new Map();

function cdp(method, params = {}) {
  return new Promise((ok, no) => {
    const id = ++nomor;
    janji.set(id, d => (d.error ? no(new Error(`${method}: ${d.error.message}`)) : ok(d.result)));
    ws.send(JSON.stringify({ id, method, params }));
  });
}

async function nilai(kode) {
  const r = await cdp('Runtime.evaluate', { expression: kode, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) { throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); }
  return r.result.value;
}

async function sampai(kode, ms = 8000) {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if (await nilai(kode)) { return true; }
    await tunggu(100);
  }
  return false;
}

/** Klik sungguhan dengan mouse di tengah elemen, supaya ketahuan kalau ada yang menutupinya. */
async function klik(kode) {
  const [x, y] = await nilai(`(() => { const r = (${kode}).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  for (const type of ['mousePressed', 'mouseReleased']) { await cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); }
}

async function jawabanStatus(p) {
  tanya++;
  if (!ubah || p.responseStatusCode !== 200) { return cdp('Fetch.continueRequest', { requestId: p.requestId }); }
  const isi = await cdp('Fetch.getResponseBody', { requestId: p.requestId });
  const data = JSON.parse(Buffer.from(isi.body, isi.base64Encoded ? 'base64' : 'utf8').toString('utf8'));
  ubah(data);
  return cdp('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 200, responseHeaders: p.responseHeaders,
    body: Buffer.from(JSON.stringify(data)).toString('base64') });
}

async function sambung() {
  profil = fs.mkdtempSync(path.join(os.tmpdir(), 'layar-'));
  const blokir = `--host-resolver-rules=MAP * ~NOTFOUND, ${LAB.map(h => `EXCLUDE ${h}`).join(', ')}`;
  browser = spawn(PERAMBAN, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profil}`, '--no-first-run',
    // Tab yang lama tersembunyi diperlambat browser: bawaannya setelah 5 menit, di sini setelah 10 detik (bagian sembunyi).
    '--enable-features=IntensiveWakeUpThrottling:grace_period_seconds/10',
    ...(kabel ? [] : [blokir]), 'about:blank'], { stdio: 'ignore' });
  const berkas = path.join(profil, 'DevToolsActivePort');
  for (let i = 0; i < 60 && !fs.existsSync(berkas); i++) { await tunggu(250); }
  const port = fs.readFileSync(berkas, 'utf8').split('\n')[0];
  const hal = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page');
  ws = new WebSocket(hal.webSocketDebuggerUrl);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
  ws.onmessage = m => {
    const d = JSON.parse(m.data);
    if (d.id) { janji.get(d.id)(d); janji.delete(d.id); }
    if (d.method === 'Network.requestWillBeSent') { alamat.push(d.params.request.url); }
    if (d.method === 'Runtime.exceptionThrown') { galat.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text); }
    if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') { galat.push(d.params.args.map(a => a.description || a.value).join(' ')); }
    if (d.method === 'Fetch.requestPaused') { jawabanStatus(d.params).catch(() => { /* halaman sudah pindah */ }); }
  };
  for (const d of ['Page', 'Runtime', 'Network']) { await cdp(`${d}.enable`); }
  await cdp('Fetch.enable', { patterns: [{ urlPattern: '*api/status.php*', requestStage: 'Response' }] });
}

async function ukuran(l, t) {
  await cdp('Emulation.setDeviceMetricsOverride', { width: l, height: t, deviceScaleFactor: 1, mobile: l < 800 });
}

async function buka() {
  const r = await cdp('Page.navigate', { url: VIP });
  if (r.errorText) { throw new Error(`${VIP} tidak bisa dibuka: ${r.errorText}`); }
  if (!await sampai(`document.readyState === 'complete' && /\\d/.test(document.getElementById('kpi-total')?.textContent)`, 15000)) {
    throw new Error('dashboard tidak menampilkan data dalam 15 detik');
  }
}

const TEMA = `document.documentElement.getAttribute('data-tema')`;
const MODE = `document.documentElement.getAttribute('data-mode')`;
async function atur(mode, tema) {
  await nilai(`(() => {
    if (${TEMA} !== '${tema}') { document.getElementById('btn-theme').click(); }
    if (${MODE} !== '${mode}') { document.querySelector('[data-set-mode="${mode}"]').click(); }
  })()`);
}

/** Menu yang punya tombol di ukuran ini, ditambah tab kedua di Panduan. */
const MENU = `[...document.querySelectorAll('.rail__btn[data-view]')].filter(b => b.offsetParent).map(b => b.dataset.view).concat('uji')`;
async function pilih(menu) {
  await nilai(`(() => {
    document.querySelector('.rail__btn[data-view="${menu === 'uji' ? 'guide' : menu}"]').click();
    if ('${menu}' === 'uji' || '${menu}' === 'guide') { document.querySelector('[role="tab"][data-guide="${menu === 'uji' ? 'test' : 'how'}"]').click(); }
    return new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  })()`);
}

async function potret(nama) {
  if (!foto) { return; }
  fs.mkdirSync(foto, { recursive: true });
  const g = await cdp('Page.captureScreenshot');
  fs.writeFileSync(path.join(foto, `${nama}.png`), Buffer.from(g.data, 'base64'));
}

/** Yang membuat sebuah menu tidak muat satu layar; semuanya 0 kalau muat. "rapat" hanya keterangan. */
const MUAT = `(() => {
  const h = document.documentElement;
  const tampak = e => e.getClientRects().length > 0;
  return {
    tinggi: Math.max(0, h.scrollHeight - innerHeight), lebar: Math.max(0, h.scrollWidth - innerWidth),
    scroll: [...document.querySelectorAll('.is-scroll')].filter(tampak).length,
    keluar: [...document.querySelectorAll('.topline *, .rail *')].filter(tampak)
      .filter(e => { const b = e.getBoundingClientRect(); return b.right > innerWidth + 1 || b.left < -1; }).length,
    rapat: [...document.querySelectorAll('.is-tight')].filter(tampak).length
  }; })()`;

// ---------------------------------------------------------------- bagian uji
const bagian = {
  async luar() {
    await ukuran(1366, 768);
    await buka();
    await pilih('map');
    const petak = `[...document.querySelectorAll('#map canvas.leaflet-tile')]`;
    const terisi = `${petak}.filter(c => {
      const p = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      const w = new Set();
      for (let i = 0; i < p.length; i += 4 * 97) { w.add(p[i] << 16 | p[i + 1] << 8 | p[i + 2]); }
      return w.size > 5; }).length`;
    const jadi = await sampai(`${terisi} >= 6`, 10000);
    hasil(jadi, `peta tergambar tanpa internet: ${await nilai(terisi)} dari ${await nilai(`${petak}.length`)} petak berisi jalan dan bangunan`);
    await potret('luar-peta');
    if (kabel) {
      const awal = tanya;
      await tunggu(10000);
      hasil(tanya - awal >= 8 && await nilai(`document.getElementById('conn').title`) !== '' && !await adaInternet(),
        `internet masih putus, dan dashboard terus mendapat data: ${tanya - awal} jawaban dalam 10 detik (${await nilai(`document.getElementById('conn-text').textContent`)})`);
    }
    const luar = [...new Set(alamat.filter(u => /^https?:/.test(u)).map(u => new URL(u).hostname))].filter(h => !LAB.includes(h));
    hasil(!luar.length, `${alamat.length} permintaan, semuanya ke lab${luar.length ? `, KECUALI ${luar.join(', ')}` : ''}`);
  },

  async muat() {
    await buka();
    let jumlah = 0;
    let rapat = 0;
    const lebih = [];
    // Dua keadaan: seperti adanya, dan dengan beberapa peringatan (tombol di bilah atas dan kalimat ringkasan lebih panjang).
    for (const keadaan of ['biasa', 'peringatan']) {
      ubah = keadaan === 'biasa' ? null : d => { d.telemetry.drones = contohDrone(); };
      await sampai(`document.getElementById('alert-n').textContent === '${keadaan === 'biasa' ? '' : 3}'`);
      for (const tema of ['gelap', 'terang']) {
        for (const [l, t] of UKURAN) {
          await ukuran(l, t);
          for (const mode of ['simple', 'detail']) {
            await atur(mode, tema);
            for (const menu of await nilai(MENU)) {
              await pilih(menu);
              jumlah++;
              const r = await nilai(MUAT);
              rapat += r.rapat ? 1 : 0;
              if (r.tinggi || r.lebar || r.scroll || r.keluar) { lebih.push(`${l}x${t} ${menu} ${mode} ${tema} ${keadaan} ${JSON.stringify(r)}`); }
              if (foto && [1536, 390].includes(l)) { await potret(`${l}-${menu}-${mode}-${tema}-${keadaan}`); }
            }
          }
        }
      }
    }
    hasil(!lebih.length, `${jumlah} tampilan muat satu layar (${rapat} di antaranya merapat dengan menyembunyikan keterangan)`);
    lebih.slice(0, 12).forEach(x => console.log(`          ${x}`));
  },

  async kontras() {
    ubah = d => { d.telemetry.drones = contohDrone(); };
    await buka();
    for (const tema of ['terang', 'gelap']) {
      const semua = [];
      let lewat = 0;
      for (const [l, t] of [[1536, 730], [390, 720]]) {
        await ukuran(l, t);
        await atur('detail', tema);
        for (const menu of await nilai(MENU)) {
          await pilih(menu);
          await tunggu(350);   // perubahan warna punya transisi
          const r = await nilai(`(${ukurKontras})()`);
          semua.push(...r.isi.map(x => ({ ...x, di: `${menu} ${l}` })));
          lewat += r.lewat;
        }
      }
      semua.sort((a, b) => a.k - b.k);
      const kurang = semua.filter(x => x.k < 4.5);
      hasil(!kurang.length, `tema ${tema}: ${semua.length} tulisan, kontras terendah ${semua[0].k.toFixed(1)}, ` +
        `${semua.filter(x => x.k >= 7).length} di atas 7${lewat ? ` (${lewat} di atas latar bergradasi tidak dihitung)` : ''}`);
      new Map(kurang.reverse().map(x => [x.kelas, x])).forEach(x => console.log(`          ${x.k.toFixed(1)} ${x.di} ${x.kelas} "${x.teks}"`));
    }
  },

  async peringatan() {
    let drone;
    ubah = d => { d.telemetry.drones = [drone].flat(); };
    const satu = (x = {}) => ({ ...contohDrone()[0], ...x });
    const jumlah = `document.getElementById('alert-n').textContent`;
    const isi = `document.getElementById('alert').title`;
    drone = satu();
    await ukuran(1366, 768);
    await buka();
    await pilih('map');
    await nilai(`localStorage.removeItem('gcs.selesai')`);
    hasil(await nilai(jumlah) === '', 'drone sehat: tidak ada peringatan');

    const langkah = [
      ['baterai 19% menyala', { battery: 19 }, '1'], ['baterai 22% belum padam', { battery: 22 }, '1'], ['baterai 23% padam', { battery: 23 }, ''],
      ['sinyal -86 dBm menyala', { rssi: -86 }, '1'], ['sinyal -81 dBm belum padam', { rssi: -81 }, '1'], ['sinyal -80 dBm padam', { rssi: -80 }, ''],
      ['tidak melapor 9 detik: belum hilang', { contact_s: 9 }, ''], ['tidak melapor 11 detik: hilang kontak', { contact_s: 11, battery: 15 }, '2']];
    for (const [nama, x, harap] of langkah) {
      drone = satu(x);
      const sejak = tanya;
      while (tanya < sejak + 2) { await tunggu(50); }
      await tunggu(150);
      hasil(await nilai(jumlah) === harap, `${nama}${harap ? ` (${await nilai(isi)})` : ''}`);
    }
    hasil(await nilai(`document.title.startsWith('(2)') && document.querySelector('.drone').classList.contains('is-bad') &&
      document.querySelector('.drone-pin').classList.contains('is-bad') && document.getElementById('hero-title').textContent === 'Drone perlu perhatian'`),
    'judul tab, kartu, peta, dan ringkasan ikut menandai');

    await klik(`document.getElementById('alert')`);
    await potret('peringatan');
    await klik(`document.querySelector('#pop-list button')`);   // yang paling gawat di atas: hilang kontak
    hasil(await nilai(jumlah) === '1' && await nilai(`document.querySelectorAll('#pop-list li').length`) === 1, 'tombol Mengerti menyembunyikan satu peringatan');
    drone = satu({ contact_s: 13 });
    await buka();
    await tunggu(1300);
    hasil(await nilai(jumlah) === '', 'setelah halaman dimuat ulang, hilang kontak yang sudah dimengerti tidak muncul lagi');
    drone = satu();
    await tunggu(2200);
    drone = satu({ contact_s: 10.5 });
    hasil(await sampai(`${jumlah} === '1'`, 4000), 'drone yang sempat melapor lalu hilang lagi: peringatan baru');
    drone = satu({ drone_id: 'B2' });
    await tunggu(2200);
    hasil(await nilai(jumlah) === '1', 'drone hilang yang tidak ada lagi di daftar server: peringatannya tetap');

    const dua = x => [satu(x), satu({ drone_id: 'B2', ...x })];
    for (const [nama, rusak] of [['database utama sedang berpindah', d => { d.db.primary = null; }],
      ['mayoritas database hilang', d => { d.db.quorum = { online: 1, total: 3, need: 2 }; }]]) {
      let sedang = true;
      ubah = d => { d.telemetry.drones = [drone].flat(); if (sedang) { rusak(d); } };
      drone = dua();
      await tunggu(2200);
      drone = dua({ contact_s: 11 });
      await tunggu(2500);
      const saatRusak = await nilai(jumlah);
      sedang = false;
      drone = dua();
      await tunggu(2200);
      hasil(saatRusak === '' && await nilai(jumlah) === '', `laporan tertahan karena ${nama}: drone tidak dianggap hilang`);
    }

    drone = satu({ drone_id: `<img src=x onerror=ada=1>"'`, battery: 5 });
    await pilih('map');
    await tunggu(2200);
    await klik(`document.querySelector('.drone')`);
    const nama = await nilai(`({ jalan: typeof ada, gambar: document.querySelectorAll('#drone-list img, #pop img, #map .drone-pin img').length,
      kartu: document.querySelector('.drone__name').textContent, judul: document.getElementById('pop-title').textContent })`);
    hasil(nama.jalan === 'undefined' && !nama.gambar && nama.judul.startsWith(nama.kartu) && nama.kartu.startsWith('<img'),
      `nama drone berisi kode HTML tampil sebagai tulisan biasa: ${JSON.stringify(nama)}`);
    await nilai(`localStorage.removeItem('gcs.selesai')`);
  },

  async sembunyi() {
    await ukuran(1366, 768);
    await buka();
    const { targetInfo } = await cdp('Target.getTargetInfo');
    const lain = async () => (await cdp('Target.createTarget', { url: 'about:blank' })).targetId;
    const kembali = async id => { await cdp('Target.activateTarget', { targetId: targetInfo.targetId }); await cdp('Target.closeTarget', { targetId: id }); };
    let id = await lain();
    if (!await sampai('document.hidden', 3000)) { hasil(false, 'browser ini tidak bisa menyembunyikan tab'); return; }
    await tunggu(1200);
    let awal = tanya;
    await tunggu(5000);
    hasil(tanya === awal, `tab tersembunyi 5 detik: ${tanya - awal} pertanyaan ke server`);
    awal = tanya;
    await kembali(id);
    hasil(await sampai('!document.hidden', 3000) && (await tunggu(3000), tanya - awal >= 3), `dibuka lagi: ${tanya - awal} pertanyaan dalam 3 detik`);

    await klik(`document.getElementById('alert')`);
    await klik(`document.querySelector('#pop-acts button')`);
    hasil(await nilai(`document.querySelector('#pop-acts button').textContent`) === 'Matikan suara', 'suara peringatan bisa dinyalakan');

    // Timer berantai di bawah ini pembanding: ia ikut diperlambat browser jadi sekali per menit. Bunyi dicatat saat diputar.
    await nilai(`(() => {
      window.detak = []; const f = () => { detak.push(Date.now()); setTimeout(f, 2000); }; f();
      window.bunyi = []; const s = OscillatorNode.prototype.start;
      OscillatorNode.prototype.start = function (t) { bunyi.push(Date.now()); return s.call(this, t); }; })()`);
    let diam = Infinity;   // sejak kapan drone berhenti melapor
    ubah = d => { d.telemetry.drones = [{ ...contohDrone()[0], contact_s: 0.4 + Math.max(0, Date.now() - diam) / 1000 }]; };
    id = await lain();
    await sampai('document.hidden', 3000);
    const tersembunyi = Date.now();
    const melambat = async () => Date.now() - await nilai('detak.at(-1)') > 6000;
    while (!await melambat() && Date.now() - tersembunyi < 90000) { await tunggu(2000); }
    hasil(await melambat(), `browser memperlambat tab setelah ±${Math.round((Date.now() - tersembunyi) / 1000)} detik tersembunyi`);
    awal = tanya;
    diam = Date.now();
    await sampai('bunyi.length', 25000);
    const lama = Math.round((Date.now() - diam) / 1000);
    const detak = await nilai(`detak.filter(t => t > ${diam}).length`);
    hasil(await nilai('bunyi.length') && lama < 23, `sesudah itu drone berhenti melapor: ${lama < 25 ? `berbunyi ${lama} detik kemudian` : 'TIDAK berbunyi'}, ` +
      `setelah ${tanya - awal} pertanyaan ke server (timer biasa: ${detak} detak, seharusnya ${Math.floor(lama / 2)})`);
    await kembali(id);
  },

  async banyak() {
    const N = 100;
    let hilang = 0;
    ubah = d => { d.telemetry.drones = Array.from({ length: N }, (_, i) => ({ ...contohDrone()[0], drone_id: `UJI-${i + 1}`,
      lat: -6.2085 + (i % 10) * 0.0008, lon: 106.8462 + Math.floor(i / 10) * 0.0008, contact_s: i < hilang ? 30 : 0.4 })); };
    await ukuran(1366, 625);
    await buka();
    await pilih('map');
    await sampai(`document.querySelectorAll('.drone').length === ${N}`);
    const r = await nilai(`(() => {
      const kartu = document.querySelectorAll('.drone');
      kartu[kartu.length - 1].scrollIntoView();
      const b = kartu[kartu.length - 1].getBoundingClientRect();
      return { kartu: kartu.length, peta: document.querySelectorAll('#map .drone-pin').length, terjangkau: b.top >= 0 && b.bottom <= innerHeight }; })()`);
    hasil(r.kartu === N && r.peta === N && r.terjangkau, `${r.kartu} drone di daftar dan ${r.peta} di peta, yang terakhir ${r.terjangkau ? 'bisa' : 'TIDAK bisa'} dicapai`);
    await potret('banyak-peta');

    await cdp('Performance.enable');
    const kerja = async () => (await cdp('Performance.getMetrics')).metrics.find(m => m.name === 'TaskDuration').value;
    let [sibuk, awal] = [await kerja(), tanya];
    await tunggu(8000);
    sibuk = (await kerja() - sibuk) * 1000 / (tanya - awal);
    hasil(sibuk < 300, `browser sibuk ${sibuk.toFixed(0)} ms untuk tiap pembaruan (satu pembaruan per detik)`);

    const lebih = [];
    for (hilang of [0, 30]) {
      await sampai(`document.getElementById('alert-n').textContent === '${hilang || ''}'`);
      for (const [l, t] of [[1366, 625], [360, 620]]) {
        await ukuran(l, t);
        for (const mode of ['simple', 'detail']) {
          await atur(mode, 'gelap');
          for (const menu of await nilai(MENU)) {
            await pilih(menu);
            const m = await nilai(MUAT);
            if (m.tinggi || m.lebar || m.scroll || m.keluar) { lebih.push(`${l}x${t} ${menu} ${mode} ${hilang} hilang ${JSON.stringify(m)}`); }
          }
        }
      }
    }
    hasil(!lebih.length, `semua menu tetap muat satu layar${lebih.length ? `, KECUALI:\n          ${lebih.join('\n          ')}` : ''}`);
    await pilih('map');
    await klik(`document.getElementById('alert')`);
    const p = await nilai(`(() => { const b = document.getElementById('pop').getBoundingClientRect();
      return { baris: document.querySelectorAll('#pop-list li').length, muat: b.top >= 0 && b.left >= 0 && b.bottom <= innerHeight && b.right <= innerWidth }; })()`);
    hasil(p.baris === 30 && p.muat, `30 drone hilang kontak: ${p.baris} peringatan di daftar, ${p.muat ? 'muat' : 'TIDAK muat'} di layar HP`);
    await potret('banyak-peringatan');
  },

  async jejak() {
    await ukuran(1366, 768);
    await buka();
    await pilih('map');
    await sampai(`document.querySelector('.drone')`);
    await klik(`document.querySelector('.drone')`);
    const r = await nilai(`(async () => {
      const [gpx, csv] = [...document.querySelectorAll('#pop-acts a')].map(a => a.href);
      const g = await fetch(gpx);
      const x = new DOMParser().parseFromString(await g.text(), 'application/xml');
      const c = await fetch(csv);
      const b = (await c.text()).trim().split('\\n');
      return { nama: document.getElementById('pop-title').textContent, rusak: !!x.querySelector('parsererror'), titik: x.querySelectorAll('trkpt').length,
        baris: b.length - 1, kepala: b[0], berkas: g.headers.get('content-disposition') }; })()`);
    hasil(!r.rusak && r.titik > 0 && r.titik === r.baris, `${r.nama}: GPX ${r.titik} titik, CSV ${r.baris} baris (${r.berkas})`);
  }
};

function contohDrone() {
  const satu = { drone_id: 'A1', lat: -6.2085, lon: 106.8462, battery: 80, rssi: -60, served_by: 'web1', db_node: 'db1', time: '12:00:00',
    contact: '12:00:00', contact_s: 0.4 };
  return [satu, { ...satu, drone_id: 'B2', lat: -6.2102, battery: 15, rssi: -88 }, { ...satu, drone_id: 'C3', lon: 106.849, contact_s: 30 },
    { ...satu, drone_id: 'D4', lon: 106.843, contact_s: 4000 }];
}

/** Dijalankan di halaman: kontras tiap tulisan yang terlihat terhadap latar di belakangnya (rumus WCAG 2). */
function ukurKontras() {
  const angka = s => { const a = s.match(/[\d.]+/g).map(Number); return a.length > 3 ? a : [...a, 1]; };
  const campur = (a, b) => [0, 1, 2].map(i => a[i] * a[3] + b[i] * (1 - a[3])).concat(1);
  const terang = c => { const [r, g, b] = c.map(v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const isi = [];
  let lewat = 0;
  const jalan = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (jalan.nextNode()) {
    const e = jalan.currentNode.parentElement;
    const teks = jalan.currentNode.data.trim();
    const kotak = e.getBoundingClientRect();
    if (!teks || !kotak.width || e.closest('script, style, noscript, [aria-hidden="true"], :disabled') || getComputedStyle(e).visibility === 'hidden') { continue; }
    const pusat = document.elementFromPoint(kotak.left + kotak.width / 2, kotak.top + kotak.height / 2);
    if (!pusat || !(e === pusat || e.contains(pusat) || pusat.contains(e))) { continue; }   // terpotong atau tertutup
    const lapis = [];
    let gradasi = false;
    let pudar = 1;
    for (let n = e; n; n = n.parentElement) {
      const g = getComputedStyle(n);
      pudar *= Number(g.opacity);
      if (g.backgroundImage !== 'none' && !lapis.some(x => x[3] === 1)) { gradasi = true; }
      lapis.push(angka(g.backgroundColor));
    }
    if (gradasi) { lewat++; continue; }
    const latar = lapis.reverse().reduce((bawah, atas) => campur(atas, bawah), [255, 255, 255, 1]);
    const warna = angka(getComputedStyle(e)[e instanceof SVGElement ? 'fill' : 'color']);
    warna[3] *= pudar;
    const [a, b] = [terang(campur(warna, latar)), terang(latar)].sort((x, y) => y - x);
    isi.push({ k: (a + 0.05) / (b + 0.05), teks: teks.slice(0, 40), kelas: e.className.baseVal ?? (e.className || e.parentElement.className || e.tagName) });
  }
  return { isi, lewat };
}

// ---------------------------------------------------------------- mulai
try {
  if (!PERAMBAN) { throw new Error('Edge atau Chrome tidak ditemukan'); }
  const salah = diminta.filter(b => !bagian[b]);
  if (salah.length) { throw new Error(`bagian tidak dikenal: ${salah.join(', ')} (pilihan: ${Object.keys(bagian).join(', ')})`); }
  if (kabel) { await tungguPutus(45); }
  await sambung();
  for (const nama of diminta.length ? diminta : Object.keys(bagian)) {
    console.log(`== ${nama}`);
    ubah = null;
    await bagian[nama]();
  }
  hasil(!galat.length, `galat di konsol browser: ${galat.length ? `${galat.length}\n${[...new Set(galat)].slice(0, 5).join('\n')}` : 'tidak ada'}`);
} catch (e) {
  hasil(false, e.message);
} finally {
  if (ws) { await cdp('Browser.close').catch(() => { /* sudah tertutup */ }); }
  if (browser) {
    browser.kill();
    await tunggu(800);
    fs.rmSync(profil, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 });
  }
}
if (kabel && gagal === 0) {
  while (!await adaInternet()) { await tunggu(1000); }
  console.log(`${jam()} internet tersambung lagi`);
}
process.exit(gagal ? 1 : 0);
