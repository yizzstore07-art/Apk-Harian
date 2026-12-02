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
  ['triggerReminderAlert native', /isNativeAlarmEngine\(\) && !String\(key\)\.startsWith\('test-'\)\) return;/],
];
for (const [name, re] of checks) {
  if (!re.test(html)) throw new Error('www-src/index.html belum siap: ' + name);
}
if (/cdn\.tailwindcss\.com|fonts\.googleapis\.com/.test(html)) {
  throw new Error('Masih ada aset CDN di www-src/index.html (harus offline)');
}

fs.writeFileSync(path.join(www, 'index.html'), html);
fs.copyFileSync(path.join(root, 'www-src', 'fonts', 'PlusJakartaSans.ttf'),
                path.join(www, 'fonts', 'PlusJakartaSans.ttf'));

fs.writeFileSync(path.join(root, 'tw-input.css'), '@tailwind base;\n@tailwind components;\n@tailwind utilities;\n');
cp.execSync('npx tailwindcss -c tailwind.config.js -i tw-input.css -o www/tailwind.css --minify',
  { cwd: root, stdio: 'inherit' });

const css = fs.readFileSync(path.join(www, 'tailwind.css'), 'utf8');
if (css.length < 5000) throw new Error('tailwind.css terlalu kecil, compile gagal?');
console.log('www/ siap:', html.length, 'byte HTML,', css.length, 'byte CSS');
