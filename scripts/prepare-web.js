// Menyiapkan www/ dari HTML asli (www-src/index.html) tanpa mengubah desain.
// 1) Tailwind CDN -> CSS hasil compile lokal (tailwind.css) + font lokal, agar UI benar saat offline.
// 2) Alarm nyata ditangani native; JS hanya memproses key "test-" saat app di APK (cegah alarm ganda).
// 3) www/index.html tetap identik dengan HTML asli + 2 baris jembatan native, tanpa transformasi lain.
const fs = require('fs');
const path = require('path');
const cp = require('child_process');

const root = path.join(__dirname, '..');
const www = path.join(root, 'www');
fs.mkdirSync(www, { recursive: true });
fs.mkdirSync(path.join(www, 'fonts'), { recursive: true });

let html = fs.readFileSync(path.join(root, 'www-src', 'index.html'), 'utf8');

const checks = [
  ['tailwind.css', /<link rel="stylesheet" href="tailwind.css">/],
  ['bcrypt.js', /<script src="jsQR.js"><\/script>/],
  ['triggerReminderAlert native', /isNativeAlarmEngine\(\) && !String\(key\)\.startsWith\('test-'\)\) return;/],
  ['penanda modul tim', /\/\*__MARKET__\*\//],
  ['penanda tampilan tim', /<!--__TEAM_VIEWS__-->/],
  ['library pemindai barcode', /jsQR\.js/],
  ['decoder barcode 1D offline', /barcode1d\.js/],
];
const featureChecks = [
  ['foto profil', /function handleProfilePhoto\(/],
  ['laporan PKL', /function buildPklReportHtml\(/],
  ['ekspor PDF', /Android\.exportPdf/],
  ['catatan', /function renderNotes\(/],
  ['adzan mp3', /res\/raw\/adzan\.mp3/],
];

for (const [name, re] of checks) {
  if (!re.test(html)) throw new Error('www-src/index.html belum siap: ' + name);
}
for (const [name, re] of featureChecks) {
  if (!re.test(html)) throw new Error('www-src/index.html belum siap: ' + name);
}
if (/cdn\.tailwindcss\.com|fonts\.googleapis\.com/.test(html)) {
  throw new Error('Masih ada aset CDN di www-src/index.html (harus offline)');
}

// --- Sisipkan tampilan Tim (login/toko/scan/inbox/chat/anggota/keamanan) ---
const teamViews = fs.readFileSync(path.join(root, 'www-src', 'team-views.html'), 'utf8');
for (const id of ['view-login', 'view-team', 'view-market', 'view-scan', 'view-inbox', 'view-item',
                  'view-chat', 'view-members', 'view-security']) {
  if (!teamViews.includes('id="' + id + '"')) {
    throw new Error('www-src/team-views.html tidak memuat ' + id);
  }
}
html = html.replace('<!--__TEAM_VIEWS__-->', () => teamViews);

// --- Sisipkan modul Tim tepat di penanda /*__MARKET__*/, berurutan:
//     kripto → inti server → klien → QR → host server APK → UI.
// Semua berupa IIFE yang memasang global (AKCrypto, AKCore, AKClient, AKQR, AKServerHost),
// jadi harus berada di dalam <script> yang sama dengan index.html.
const bundleFiles = [
  ['shared/ak-crypto.js', ['hashPassword', 'verifyPassword']],
  ['shared/ak-core.js', ['createCore']],
  ['www-src/ak-client.js', ['AKClient']],
  ['www-src/qrgen.js', ['AKQR']],
  ['www-src/ak-host.js', ['AKServerHost']],
  ['www-src/market.js', ['function akScanSend', 'function akStartSync']]
];
let bundle = '';
for (const [rel, musts] of bundleFiles) {
  const code = fs.readFileSync(path.join(root, rel), 'utf8');
  for (const m of musts) {
    if (!code.includes(m)) throw new Error(rel + ' tidak memuat ' + m);
  }
  bundle += '\n/* ===== ' + rel + ' ===== */\n' + code + '\n';
}
bundle = bundle.replace(/<\/script>/gi, '<\\/script>');
html = html.replace('/*__MARKET__*/', () => bundle);  // fungsi: '$' di template literal tidak dianggap pola

fs.writeFileSync(path.join(www, 'index.html'), html);
fs.copyFileSync(path.join(root, 'www-src', 'fonts', 'PlusJakartaSans.ttf'),
                path.join(www, 'fonts', 'PlusJakartaSans.ttf'));

// Suara alarm ikut disalin ke www/res/raw supaya HTML bisa memutar adzan.mp3 yang sama
// (dipakai saat alarm berbunyi di WebView / tombol tes). Di APK, native tetap memakai
// android.resource://<paket>/res/raw/adzan.mp3 lewat AlarmService.
// Pemindai barcode/QR offline: jsQR (dipakai BarcodeDetector bila HP mendukung,
// atau sebagai cadangan agar scan produk tetap jalan di WebView lama).
const jsqrSrc = path.join(root, 'node_modules', 'jsqr', 'dist', 'jsQR.js');
if (!fs.existsSync(jsqrSrc)) {
  throw new Error('node_modules/jsqr hilang — jalankan npm ci dulu');
}
fs.copyFileSync(jsqrSrc, path.join(www, 'jsQR.js'));

// bcrypt untuk password (bcryptjs, cost 10). Dipakai WebView saat login/setup.
const bcryptSrc = [
  path.join(root, 'node_modules', 'bcryptjs', 'dist', 'bcrypt.js'),
  path.join(root, 'node_modules', 'bcryptjs', 'umd', 'index.js')
].find(f => fs.existsSync(f));
if (!fs.existsSync(bcryptSrc)) throw new Error('node_modules/bcryptjs hilang — jalankan npm ci dulu');
fs.copyFileSync(bcryptSrc, path.join(www, 'bcrypt.js'));

// Decoder barcode 1D (EAN-13/EAN-8/UPC/Code-128/Code-39) buatan sendiri: BarcodeDetector
// bawaan HP sering tidak tersedia, sedangkan jsQR hanya untuk QR.
fs.copyFileSync(path.join(root, 'www-src', 'barcode1d.js'), path.join(www, 'barcode1d.js'));

// Logo resmi AmanahKu by Riff (satu sumber: native/res/branding/amanahku-logo-source.png,
// diolah oleh scripts/branding.py). object-contain di UI → tidak pernah dipotong.
const assetsSrc = path.join(root, 'www-src', 'assets');
const assetsDst = path.join(www, 'assets');
fs.mkdirSync(assetsDst, { recursive: true });
for (const name of fs.readdirSync(assetsSrc)) {
  if (!/\.(png|jpg|jpeg|webp|svg)$/i.test(name)) continue;
  fs.copyFileSync(path.join(assetsSrc, name), path.join(assetsDst, name));
}
if (!fs.existsSync(path.join(assetsDst, 'logo-amanahku-512.png'))) {
  throw new Error('aset logo hilang — jalankan python3 scripts/branding.py');
}

fs.mkdirSync(path.join(www, 'res', 'raw'), { recursive: true });
for (const sound of ['adzan.mp3', 'alarm.mp3']) {
  const src = path.join(root, 'native', 'res', 'raw', sound);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(www, 'res', 'raw', sound));
}

fs.writeFileSync(path.join(root, 'tw-input.css'), '@tailwind base;\n@tailwind components;\n@tailwind utilities;\n');
cp.execSync('npx tailwindcss -c tailwind.config.js -i tw-input.css -o www/tailwind.css --minify',
  { cwd: root, stdio: 'inherit' });

// Sanity check decoder: barcode EAN-13 contoh harus terbaca (mencegah build dengan decoder rusak).
const decoderPath = path.join(www, 'barcode1d.js');
delete require.cache[require.resolve(decoderPath)];
const decoder = require(decoderPath);
const L = ['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011'];
const G = ['0100111','0110011','0011011','0100001','0011101','0111001','0000101','0010001','0001001','0010111'];
const R = ['1110010','1100110','1101100','1000010','1011100','1001110','1010000','1000100','1001000','1110100'];
const PARITY = ['LLLLLL','LLGLGG','LLGGLG','LLGGGL','LGLLGG','LGGLLG','LGGGLL','LGLGLG','LGLGGL','LGGLGL'];
function encodeEan13(code) {
  const parity = PARITY[Number(code[0])];
  let bits = '101';
  for (let i = 0; i < 6; i++) bits += (parity[i] === 'L' ? L : G)[Number(code[1 + i])];
  bits += '01010';
  for (let i = 0; i < 6; i++) bits += R[Number(code[7 + i])];
  return bits + '101';
}
const contoh = '8994324300583';   // barcode produk pada laporan pengguna
const hasil = decoder.decodeLine(encodeEan13(contoh));
if (hasil !== contoh) {
  throw new Error('decoder barcode 1D gagal membaca contoh EAN-13: ' + hasil);
}

const css = fs.readFileSync(path.join(www, 'tailwind.css'), 'utf8');
if (css.length < 5000) throw new Error('tailwind.css terlalu kecil, compile gagal?');
console.log('www/ siap:', html.length, 'byte HTML,', css.length, 'byte CSS');
