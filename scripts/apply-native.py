#!/usr/bin/env python3
"""Menambahkan izin, receiver, service, dan jembatan native ke proyek Capacitor 6.

Dijalankan sesudah `npx cap add android` / `npx cap sync android`:
    python3 scripts/apply-native.py

Idempoten: aman dijalankan berulang.
"""
from __future__ import annotations

import pathlib
import re
import shutil
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
NATIVE = ROOT / "native"
APP = ROOT / "android" / "app"
MAIN = APP / "src" / "main"
PKG_DIR = MAIN / "java" / "com" / "syarif" / "workspace"
MANIFEST = MAIN / "AndroidManifest.xml"

PERMISSIONS = [
    "android.permission.POST_NOTIFICATIONS",
    "android.permission.SCHEDULE_EXACT_ALARM",
    "android.permission.USE_EXACT_ALARM",
    "android.permission.RECEIVE_BOOT_COMPLETED",
    "android.permission.FOREGROUND_SERVICE",
    "android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK",
    "android.permission.WAKE_LOCK",
    "android.permission.VIBRATE",
    "android.permission.USE_FULL_SCREEN_INTENT",
    "android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS",
    "android.permission.CAMERA",  # scan barcode produk (opsional)
    # Lokasi tidak lagi dipakai (fitur GPS dihapus) — izin lokasi tidak diminta.
    "android.permission.INTERNET",
    # Server lokal Tim (HTTP + WebSocket) di Wi-Fi/hotspot yang sama
    "android.permission.ACCESS_NETWORK_STATE",
    "android.permission.ACCESS_WIFI_STATE",
]

RECEIVERS = """
        <!-- Alarm native: AlarmManager -> AlarmReceiver -> AlarmService (foreground mediaPlayback) -->
        <receiver
            android:name=".AlarmReceiver"
            android:exported="false" />

        <!-- Jadwal ulang setelah reboot, update app, ganti jam, atau ganti zona waktu -->
        <receiver
            android:name=".BootReceiver"
            android:exported="true"
            android:directBootAware="true">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED" />
                <action android:name="android.intent.action.LOCKED_BOOT_COMPLETED" />
                <action android:name="android.intent.action.QUICKBOOT_POWERON" />
                <action android:name="com.htc.intent.action.QUICKBOOT_POWERON" />
                <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />
                <action android:name="android.intent.action.TIME_SET" />
                <action android:name="android.intent.action.TIMEZONE_CHANGED" />
            </intent-filter>
        </receiver>

        <!-- Pemutar suara alarm/adzan sebagai foreground service bertipe mediaPlayback -->
        <service
            android:name=".AlarmService"
            android:exported="false"
            android:foregroundServiceType="mediaPlayback"
            android:stopWithTask="false" />
"""


def copy_native() -> None:
    src_java = NATIVE / "java" / "com" / "syarif" / "workspace"
    PKG_DIR.mkdir(parents=True, exist_ok=True)
    for f in sorted(src_java.glob("*.java")):
        shutil.copy2(f, PKG_DIR / f.name)
        print("  java:", f.name)
    for sub in ("res/raw", "res/values", "res/drawable", "res/xml",
                "res/mipmap-mdpi", "res/mipmap-hdpi", "res/mipmap-xhdpi",
                "res/mipmap-xxhdpi", "res/mipmap-xxxhdpi",
                "res/mipmap-anydpi-v26", "res/mipmap-anydpi-v33"):
        src = NATIVE / sub
        if not src.is_dir():
            continue
        dst = MAIN / sub
        dst.mkdir(parents=True, exist_ok=True)
        for f in sorted(src.iterdir()):
            if not f.is_file():
                continue
            # Nama resource Android wajib huruf kecil/angka/underscore; berkas .txt dilewati.
            if sub == "res/raw" and f.suffix.lower() not in (".mp3", ".ogg", ".wav", ".m4a"):
                continue
            if "mipmap-anydpi" in sub and f.suffix.lower() != ".xml":
                continue
            shutil.copy2(f, dst / f.name)
            print("  res:", f"{sub}/{f.name}")


ICON_SIZES = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}


def verify_icons() -> None:
    """Pastikan ikon launcher yang akan dipaket benar-benar ikon AmanahKu (bukan template).

    Capacitor membuat ikon bawaan saat `cap add android`; kalau kode native tidak
    menimpanya, APK akan memakai ikon template. Pemeriksaan ini menolak build bila
    ukuran kanvas tidak sesuai atau berkas ikon tidak ada.
    """
    import struct

    problems = []
    for d, base in ICON_SIZES.items():
        targets = {
            "ic_launcher.png": base,
            "ic_launcher_round.png": base,
            "ic_launcher_foreground.png": round(base * 2.25),
            "ic_launcher_monochrome.png": round(base * 2.25),
        }
        for name, expected in targets.items():
            f = MAIN / "res" / ("mipmap-" + d) / name
            if not f.exists():
                problems.append(f"hilang: mipmap-{d}/{name}")
                continue
            head = f.read_bytes()[:33]
            if not head.startswith(b"\x89PNG"):
                problems.append(f"bukan PNG: mipmap-{d}/{name}")
                continue
            w = struct.unpack(">I", head[16:20])[0]
            if w != expected:
                problems.append(f"ukuran salah: mipmap-{d}/{name} = {w}px (harus {expected}px)")
    if problems:
        raise SystemExit("Ikon launcher tidak valid:\n  " + "\n  ".join(problems))
    print("  ikon launcher terverifikasi (20 PNG, ukuran sesuai density)")


def copy_proguard() -> None:
    """Aturan ProGuard untuk build release (APK rilis, bukan APK debug)."""
    src = NATIVE / "proguard-rules.pro"
    if not src.exists():
        return
    shutil.copy2(src, APP / "proguard-rules.pro")
    print("  proguard-rules.pro disalin")


def copy_unit_tests() -> None:
    src = NATIVE / "test" / "com" / "syarif" / "workspace"
    if not src.is_dir():
        return
    dst = APP / "src" / "test" / "java" / "com" / "syarif" / "workspace"
    dst.mkdir(parents=True, exist_ok=True)
    for f in sorted(src.glob("*.java")):
        shutil.copy2(f, dst / f.name)
        print("  test:", f.name)


def patch_gradle() -> None:
    """Tambahkan dependensi unit test (Robolectric/JUnit) & opsi test yang dibutuhkan."""
    bg = APP / "build.gradle"
    x = bg.read_text()
    if "robolectric" not in x:
        x = x.replace(
            "    implementation project(':capacitor-android')",
            "    implementation project(':capacitor-android')\n"
            "    // Unit test lapisan native alarm (AlarmManager, notifikasi, MediaPlayer) di JVM\n"
            "    testImplementation 'junit:junit:4.13.2'\n"
            "    testImplementation 'org.robolectric:robolectric:4.12.2'\n"
            "    testImplementation 'androidx.test:core:1.5.0'\n"
            "    testImplementation 'androidx.test.ext:junit:1.1.5'",
            1,
        )
    if "unitTests.includeAndroidResources" not in x:
        x = x.replace(
            "    buildTypes {",
            "    testOptions {\n"
            "        unitTests {\n"
            "            includeAndroidResources = true\n"
            "            all {\n"
            "                testLogging {\n"
            "                    events 'passed', 'failed', 'skipped'\n"
            "                    showStandardStreams = true\n"
            "                    exceptionFormat = 'full'\n"
            "                }\n"
            "            }\n"
            "        }\n"
            "    }\n"
            "    buildTypes {",
            1,
        )
    # satu blok testOptions saja (patch sebelumnya bisa menumpuk blok ini)
    x = _strip_blocks(x, "    testOptions {")
    x = x.replace("    buildTypes {\n", TEST_OPTIONS + "\n    buildTypes {\n", 1)
    bg.write_text(x)
    print("  app/build.gradle: dependensi unit test ditambahkan")


def merge_strings() -> None:
    src = NATIVE / "res" / "values" / "strings.xml"
    dst = MAIN / "res" / "values" / "strings.xml"
    src_text = src.read_text()
    dst_text = dst.read_text() if dst.exists() else "<resources>\n</resources>\n"
    # ganti app_name & title_activity_main lama dengan versi native, tambahkan string channel/aksi
    for name in re.findall(r'<string name="([^"]+)"', src_text):
        block = re.search(r'<string name="%s">.*?</string>' % re.escape(name), src_text, re.S).group(0)
        if f'<string name="{name}">' in dst_text:
            dst_text = re.sub(r'<string name="%s">.*?</string>' % re.escape(name), block, dst_text, flags=re.S)
        else:
            dst_text = dst_text.replace("</resources>", "    " + block + "\n</resources>")
    dst.write_text(dst_text)
    print("  values/strings.xml diperbarui")

    # warna latar adaptive icon: ubah nilai di values/colors.xml yang sudah ada
    # (jangan buat berkas resource baru dengan nama sama -> "Duplicate resources").
    colors_src = NATIVE / "res" / "values" / "colors.xml"
    colors_dst = MAIN / "res" / "values" / "colors.xml"
    stale = MAIN / "res" / "values" / "ic_launcher_background.xml"
    if stale.exists():
        stale.unlink()
        print("  values/ic_launcher_background.xml lama dihapus")
    if colors_src.exists():
        src_text = colors_src.read_text()
        hex_match = re.search(r'<color name="ic_launcher_background">([^<]+)</color>', src_text)
        hex_value = hex_match.group(1) if hex_match else "#0EA394"
        dst_text = colors_dst.read_text() if colors_dst.exists() else "<resources>\n</resources>\n"
        if 'name="ic_launcher_background"' in dst_text:
            dst_text = re.sub(r'<color name="ic_launcher_background">[^<]*</color>',
                              f'<color name="ic_launcher_background">{hex_value}</color>', dst_text)
        else:
            dst_text = dst_text.replace("</resources>",
                                        f'    <color name="ic_launcher_background">{hex_value}</color>\n</resources>')
        splash_match = re.search(r'<color name="ak_splash_bg">([^<]+)</color>', src_text)
        splash_value = splash_match.group(1) if splash_match else "#04170D"
        if 'name="ak_splash_bg"' in dst_text:
            dst_text = re.sub(r'<color name="ak_splash_bg">[^<]*</color>',
                              f'<color name="ak_splash_bg">{splash_value}</color>', dst_text)
        else:
            dst_text = dst_text.replace("</resources>",
                                        f'    <color name="ak_splash_bg">{splash_value}</color>\n</resources>')
        colors_dst.write_text(dst_text)
        print("  values/colors.xml: warna ikon =", hex_value, "· splash =", splash_value)


def merge_manifest() -> None:
    x = MANIFEST.read_text()
    # bersihkan izin lokasi versi lama
    for perm in ("android.permission.ACCESS_COARSE_LOCATION", "android.permission.ACCESS_FINE_LOCATION"):
        x = re.sub(r'\s*<uses-permission android:name="%s" />' % re.escape(perm), "", x)
    # 1. izin
    for perm in PERMISSIONS:
        if f'android:name="{perm}"' not in x:
            x = x.replace("<application", f'    <uses-permission android:name="{perm}" />\n\n    <application', 1)
    # 2. komponen native (idempoten: hapus blok lama dulu)
    x = re.sub(r"\n\s*<!-- Alarm native.*?android:stopWithTask=\"false\" />\n", "\n", x, flags=re.S)
    x = re.sub(r"\n\s*<receiver android:name=\"\.AlarmReceiver\".*?/>\n", "\n", x, flags=re.S)
    x = re.sub(r"\n\s*<receiver android:name=\"\.BootReceiver\".*?</receiver>\n", "\n", x, flags=re.S)
    x = re.sub(r"\n\s*<service android:name=\"\.AlarmService\".*?/>\n", "\n", x, flags=re.S)
    x = x.replace("</application>", RECEIVERS + "    </application>", 1)
    # 3. MainActivity: tampil di atas lockscreen untuk alarm, dan singleTop agar notifikasi
    #    yang diketuk memakai instance yang sama (switchTab dijalankan di WebView yang hidup).
    def fix_activity(match: re.Match) -> str:
        block = match.group(0)
        for attr, value in (
            ("android:showWhenLocked", "true"),
            ("android:turnScreenOn", "true"),
            ("android:launchMode", "singleTask"),
        ):
            key = attr + "="
            if key not in block:
                block = block.replace("<activity", f'<activity {attr}="{value}"', 1)
        return block

    x = re.sub(r"<activity\b[^>]*android:name=\"\.MainActivity\"[^>]*>", fix_activity, x, count=1)
    # 4. APK debug Gradle diberi tanda testOnly="true"; sebagian HP menolak
    #    "Test-only APK" saat dipasang manual. Matikan agar bisa dipasang biasa.
    x = re.sub(r'\s*android:testOnly="true"', "", x)
    # 5. Server lokal memakai HTTP biasa di LAN (bukan HTTPS, tanpa sertifikat).
    #    Android 9+ memblokir cleartext secara bawaan; izinkan khusus aplikasi ini.
    if 'android:usesCleartextTraffic' not in x:
        x = re.sub(r"<application\b", '<application android:usesCleartextTraffic="true"', x, count=1)
    if "<manifest" in x and 'android:testOnly="false"' not in x:
        x = re.sub(r"<manifest\b", '<manifest android:testOnly="false"', x, count=1)
    MANIFEST.write_text(x)
    print("  AndroidManifest.xml dipatch")


def patch_splash_theme() -> None:
    """Jendela pembuka: latar hijau gelap senada logo (bukan gambar template Capacitor).

    Logo ditampilkan oleh splash HTML di dalam WebView (object-contain, utuh), jadi
    jendela native cukup berwarna tanpa memuat gambar apa pun.
    """
    for name in ("styles.xml",):
        f = MAIN / "res" / "values" / name
        if not f.exists():
            continue
        x = f.read_text()
        if "@drawable/splash" in x:
            x = x.replace("@drawable/splash", "@color/ak_splash_bg")
            f.write_text(x)
            print("  values/styles.xml: splash memakai @color/ak_splash_bg")


def patch_status_bar_theme() -> None:
    """Bilah status Android: terang saat tema terang, gelap saat tema gelap.

    Warna awal (sebelum HTML memanggil setStatusBarTheme) disetel di styles.xml;
    sisanya diatur langsung oleh jembatan native setiap tema berubah.
    """
    colors = MAIN / "res" / "values" / "colors.xml"
    if colors.exists():
        x = colors.read_text()
        if "ak_header_light" not in x:
            x = x.replace("</resources>",
                          '    <color name="ak_header_light">#FFFFFF</color>\n'
                          '    <color name="ak_header_dark">#0F1714</color>\n'
                          "</resources>")
            colors.write_text(x)
    styles = MAIN / "res" / "values" / "styles.xml"
    if not styles.exists():
        return
    x = styles.read_text()
    if "ak_header_light" in x:
        return
    items = ('        <item name="android:statusBarColor">@color/ak_header_light</item>\n'
             '        <item name="android:navigationBarColor">@color/ak_header_light</item>\n'
             '        <item name="android:windowLightStatusBar">true</item>\n')
    x = x.replace('<item name="android:background">@null</item>',
                  '<item name="android:background">@null</item>\n' + items.rstrip("\n"), 1)
    styles.write_text(x)
    print("  values/styles.xml: bilah status mengikuti tema (putih/terang bawaan)")


def verify_branding() -> None:
    """Pastikan logo resmi ikut terpaket dengan ukuran & kanvas benar."""
    problems = []
    logo = MAIN / "assets" / "public" / "assets" / "logo-amanahku-512.png"
    if not logo.exists():
        problems.append("assets/public/assets/logo-amanahku-512.png tidak ada")
    html = MAIN / "assets" / "public" / "index.html"
    if html.exists():
        text = html.read_text()
        for marker in ("ak-splash", "ak-about", "logo-amanahku-512.png", "logo-amanahku-256.png"):
            if marker not in text:
                problems.append("index.html tidak memuat " + marker)
        if re.search(r'logo-amanahku-[^"]*"[^>]*object-cover', text):
            problems.append("logo memakai object-cover (bisa terpotong)")
    styles = MAIN / "res" / "values" / "styles.xml"
    if styles.exists() and "@drawable/splash" in styles.read_text():
        problems.append("splash masih memakai gambar template Capacitor")
    if problems:
        raise SystemExit("Branding belum siap:\n  " + "\n  ".join(problems))
    print("  branding terverifikasi (logo utuh, splash, ikon adaptive)")


def patch_config() -> None:
    """Izinkan mixed content & debugging WebView untuk build debug (uji coba di HP)."""
    dst = MAIN / "assets" / "capacitor.config.json"
    if not dst.exists():
        return
    import json

    cfg = json.loads(dst.read_text())
    cfg.setdefault("android", {})
    cfg["android"].setdefault("allowMixedContent", False)
    cfg.setdefault("server", {})
    cfg["server"]["androidScheme"] = "https"
    dst.write_text(json.dumps(cfg, indent=2))


KEYSTORE_P12 = ROOT / "keystore" / "release.p12"
KEYSTORE_PASS = "syarif-workspace"


def _strip_blocks(text: str, header: str) -> str:
    """Hapus semua blok Gradle `header { ... }` (pencocokan kurung kurawal)."""
    out = []
    i = 0
    while True:
        j = text.find(header, i)
        if j == -1:
            out.append(text[i:])
            return "".join(out)
        out.append(text[i:j])
        k = j + len(header) - 1  # posisi '{'
        depth = 0
        while k < len(text):
            if text[k] == "{":
                depth += 1
            elif text[k] == "}":
                depth -= 1
                if depth == 0:
                    k += 1
                    break
            k += 1
        while k < len(text) and text[k] == "\n":
            k += 1
        i = k


TEST_OPTIONS = (
    "    testOptions {\n"
    "        unitTests {\n"
    "            includeAndroidResources = true\n"
    "            all {\n"
    "                testLogging {\n"
    "                    events 'passed', 'failed', 'skipped'\n"
    "                    showStandardStreams = true\n"
    "                    exceptionFormat = 'full'\n"
    "                }\n"
    "            }\n"
    "        }\n"
    "    }\n"
)


def patch_signing() -> None:
    """Pakai kunci tanda tangan tetap agar update APK tidak bentrok.

    Build runner membuat debug.keystore baru tiap kali, sehingga APK antar-build punya
    sertifikat berbeda dan Android menolak memasangnya sebagai update
    ("Aplikasi tidak terpasang" / signature mismatch). Kunci di keystore/release.p12
    dibaca Gradle (format PKCS#12) sehingga sidik jarinya tidak pernah berubah.
    """
    bg = APP / "build.gradle"
    x = bg.read_text()
    if "SYARIF_KEYSTORE" not in x:
        block = (
            "    // --- Tanda tangan tetap (jangan diubah) ---------------------------\n"
            "    // Kunci di keystore/release.p12 dipakai untuk build debug maupun release,\n"
            "    // supaya APK baru bisa dipasang sebagai pembaruan (tanda tangan sama).\n"
            "    signingConfigs {\n"
            "        syarif {\n"
            '            storeFile rootProject.file("../keystore/release.p12")\n'
            '            storePassword "' + KEYSTORE_PASS + '"\n'
            '            keyAlias "syarif"\n'
            '            keyPassword "' + KEYSTORE_PASS + '"\n'
            '            storeType "pkcs12"\n'
            "        }\n"
            "    }\n"
            "    // SYARIF_KEYSTORE: penanda sudah dipatch\n\n"
        )
        x = x.replace("    buildTypes {\n", block + "    buildTypes {\n", 1)
    # Build debug WAJIB diberi signingConfig tetap (default-nya memakai debug.keystore
    # yang dibuat ulang tiap runner -> tanda tangan berubah -> update APK ditolak).
    if "        debug {\n" in x:
        if "signingConfig signingConfigs.syarif" not in x.split("        debug {\n", 1)[1][:200]:
            x = x.replace("        debug {\n",
                          "        debug {\n            signingConfig signingConfigs.syarif\n", 1)
    else:
        x = x.replace("    buildTypes {\n",
                      "    buildTypes {\n        debug {\n            signingConfig signingConfigs.syarif\n        }\n", 1)
    if "        release {\n" in x and "signingConfig signingConfigs.syarif" not in x.split("        release {\n", 1)[1][:200]:
        x = x.replace("        release {\n",
                      "        release {\n            signingConfig signingConfigs.syarif\n", 1)
    # Build RELEASE: APK untuk dipasang pengguna. Tanpa flag debug, tanpa simbol debug,
    # sudah di-shrink — ini yang membuat APK tidak lagi ditandai "aplikasi debug" oleh
    # Play Protect/antivirus dan ukurannya jauh lebih kecil.
    # pastikan release: minify + shrink resource + tanpa debug symbol
    def fix_release(match: re.Match) -> str:
        block = match.group(0)
        block = re.sub(r"\n\s*minifyEnabled (true|false)", "", block)
        block = re.sub(r"\n\s*shrinkResources (true|false)", "", block)
        block = block.replace("        release {\n",
                              "        release {\n            minifyEnabled true\n            shrinkResources true\n")
        return block

    x = re.sub(r"        release \{[^}]*\}", fix_release, x, count=1)
    x = re.sub(r"\n\s*debuggable true", "", x)
    # versionCode/versionName naik agar Android mau menimpa versi lama
    x = re.sub(r"versionCode \d+", "versionCode 14", x, count=1)
    x = re.sub(r'versionName "[^"]*"', 'versionName "1.10.1"', x, count=1)
    bg.write_text(x)
    print("  app/build.gradle: signing tetap + release minify + versionCode 14 / versionName 1.10.1")


LOCAL_SERVER_FILES = [
    "AkServer.java", "AkLocalServerPlugin.java", "AkCoreHost.java", "AkFrames.java",
    "AkNet.java", "AkDb.java", "AkStoreBridge.java", "AkLog.java", "AkDiscovery.java",
]


def verify_local_server() -> None:
    """Pastikan komponen server lokal benar-benar ikut terpaket sebelum build."""
    problems = []
    for name in LOCAL_SERVER_FILES:
        if not (PKG_DIR / name).exists():
            problems.append("java hilang: " + name)
    manifest = MANIFEST.read_text()
    if "android.permission.INTERNET" not in manifest:
        problems.append("izin INTERNET tidak ada")
    if "android:usesCleartextTraffic=\"true\"" not in manifest:
        problems.append("usesCleartextTraffic belum diaktifkan (HTTP LAN akan diblokir)")
    assets_html = MAIN / "assets" / "public" / "index.html"
    if assets_html.exists():
        html = assets_html.read_text()
        for marker in ("AKServerHost", "AKCore", "AKNativeStore"):
            if marker not in html:
                problems.append("assets/public/index.html tidak memuat " + marker)
    main_java = (PKG_DIR / "MainActivity.java").read_text()
    for marker in ("AkLocalServerPlugin", "AkStoreBridge"):
        if marker not in main_java:
            problems.append("MainActivity tidak mendaftarkan " + marker)
    if problems:
        raise SystemExit("Server lokal belum siap:\n  " + "\n  ".join(problems))
    print("  server lokal terverifikasi (8 berkas Java, izin LAN, jembatan SQL)")


def main() -> int:
    if not MANIFEST.exists():
        print("AndroidManifest.xml tidak ditemukan — jalankan `npx cap add android` dulu.", file=sys.stderr)
        return 1
    print("Menyalin kode native...")
    copy_native()
    copy_proguard()
    verify_icons()
    copy_unit_tests()
    patch_gradle()
    merge_strings()
    merge_manifest()
    patch_signing()
    patch_config()
    patch_splash_theme()
    patch_status_bar_theme()
    verify_branding()
    verify_local_server()
    print("Selesai. Kode native siap dikompilasi.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
