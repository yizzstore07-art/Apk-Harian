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
    # Lokasi tidak lagi dipakai (fitur GPS dihapus) — izin lokasi tidak diminta.
    "android.permission.INTERNET",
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
    for sub in ("res/raw", "res/values", "res/drawable", "res/xml"):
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
            shutil.copy2(f, dst / f.name)
            print("  res:", f"{sub}/{f.name}")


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
    MANIFEST.write_text(x)
    print("  AndroidManifest.xml dipatch")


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


def main() -> int:
    if not MANIFEST.exists():
        print("AndroidManifest.xml tidak ditemukan — jalankan `npx cap add android` dulu.", file=sys.stderr)
        return 1
    print("Menyalin kode native...")
    copy_native()
    copy_unit_tests()
    patch_gradle()
    merge_strings()
    merge_manifest()
    patch_config()
    print("Selesai. Kode native siap dikompilasi.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
