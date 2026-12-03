#!/usr/bin/env python3
"""Branding AmanahKu by Riff — hasilkan aset dari satu gambar sumber.

Sumber resmi: `native/res/branding/amanahku-logo-source.png` (logo utuh, 1254x1254).
Skrip ini TIDAK menggambar ulang logo: hanya memotong margin hitam di luar kartu logo,
lalu mengecilkan/memberi mask supaya pas sebagai ikon Android dan tampilan di aplikasi.

Aturan yang dijaga:
* rasio aspek asli (tidak diregangkan),
* tidak ada bagian logo/tulisan yang dipotong (mask hanya membulatkan sudut latar),
* adaptive icon: logo utuh di dalam safe zone (56% kanvas), latar hijau gelap.

Jalankan: python3 scripts/branding.py
"""

from pathlib import Path

from PIL import Image, ImageChops, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "native" / "res" / "branding" / "amanahku-logo-source.png"
RES = ROOT / "native" / "res"
WEB_ASSETS = ROOT / "www-src" / "assets"

# Warna latar diambil dari kartu logo (hijau sangat gelap) agar tidak ada sambungan.
BG_DARK = (4, 23, 13, 255)

DENSITIES = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}


def load_cropped() -> Image.Image:
    """Logo utuh tanpa margin hitam di luar kartu (tidak memotong isi logo)."""
    im = Image.open(SRC).convert("RGB")
    diff = ImageChops.difference(im, Image.new("RGB", im.size, (0, 0, 0))).convert("L")
    box = diff.point(lambda v: 255 if v > 12 else 0).getbbox()
    if box:
        im = im.crop(box)
    # jadikan persegi tanpa meregangkan: tambah latar transparan
    side = max(im.size)
    canvas = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    canvas.paste(im.convert("RGBA"), ((side - im.width) // 2, (side - im.height) // 2))
    return canvas


def rounded_mask(size: int, radius_ratio: float) -> Image.Image:
    mask = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(mask)
    radius = int(size * radius_ratio)
    draw.rounded_rectangle([0, 0, size - 1, size - 1], radius=radius, fill=255)
    return mask


def circle_mask(size: int) -> Image.Image:
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).ellipse([0, 0, size - 1, size - 1], fill=255)
    return mask


def paste_scaled(base: Image.Image, logo: Image.Image, target: int, mask: Image.Image = None) -> None:
    """Tempel logo (tetap proporsional) dengan ukuran `target`, opsional diberi mask."""
    scaled = logo.resize((target, target), Image.LANCZOS)
    if mask is not None:
        scaled.putalpha(mask)
    base.alpha_composite(scaled, ((base.width - target) // 2, (base.height - target) // 2))


def silhouette(logo: Image.Image) -> Image.Image:
    """Siluet putih untuk ikon monokrom (Android 13): ambil bagian terang logo."""
    gray = logo.convert("L")
    alpha = logo.split()[3]
    mask = gray.point(lambda v: 255 if v > 120 else 0)
    out = Image.new("RGBA", logo.size, (255, 255, 255, 0))
    out.putalpha(ImageChops.multiply(mask, alpha))
    return out


def main() -> int:
    logo = load_cropped()
    print(f"logo sumber: {logo.size[0]}x{logo.size[1]} (setelah margin hitam dibuang)")

    # 1) ikon launcher legacy (sudut membulat, latar transparan di luar sudut)
    for density, size in DENSITIES.items():
        out_dir = RES / f"mipmap-{density}"
        out_dir.mkdir(parents=True, exist_ok=True)

        square = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        paste_scaled(square, logo, size, rounded_mask(size, 0.20))
        square.save(out_dir / "ic_launcher.png", optimize=True)

        circle = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        paste_scaled(circle, logo, size, circle_mask(size))
        circle.save(out_dir / "ic_launcher_round.png", optimize=True)

        # 2) adaptive icon: kanvas 108dp (2,25x), logo utuh 56% di tengah
        canvas_size = round(size * 2.25)
        fg = Image.new("RGBA", (canvas_size, canvas_size), (0, 0, 0, 0))
        paste_scaled(fg, logo, round(canvas_size * 0.56))
        fg.save(out_dir / "ic_launcher_foreground.png", optimize=True)

        # 3) monokrom (Android 13+ themed icon)
        mono = Image.new("RGBA", (canvas_size, canvas_size), (0, 0, 0, 0))
        scaled = silhouette(logo).resize((round(canvas_size * 0.56), round(canvas_size * 0.56)), Image.LANCZOS)
        mono.alpha_composite(scaled, ((canvas_size - scaled.width) // 2, (canvas_size - scaled.height) // 2))
        mono.save(out_dir / "ic_launcher_monochrome.png", optimize=True)
        print(f"  mipmap-{density}: launcher {size}px, adaptive {canvas_size}px")

    # 4) aset untuk tampilan aplikasi (login, splash, tentang, profil)
    WEB_ASSETS.mkdir(parents=True, exist_ok=True)
    for px in (512, 256):
        web_logo = logo.resize((px, px), Image.LANCZOS)
        web_logo.save(WEB_ASSETS / f"logo-amanahku-{px}.png", optimize=True)
    print("  www-src/assets/logo-amanahku-{512,256}.png")

    # 5) latar adaptive icon + warna splash (hijau sangat gelap, senada kartu logo)
    (RES / "values").mkdir(parents=True, exist_ok=True)
    (RES / "values" / "colors.xml").write_text(
        "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<resources>\n"
        "    <!-- Diambil dari latar kartu logo AmanahKu by Riff -->\n"
        "    <color name=\"ic_launcher_background\">#04170D</color>\n"
        "    <color name=\"ak_splash_bg\">#04170D</color>\n"
        "</resources>\n",
        encoding="utf-8",
    )
    (RES / "drawable").mkdir(parents=True, exist_ok=True)
    (RES / "drawable" / "ic_launcher_background.xml").write_text(
        "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n"
        "<!-- Latar adaptive icon: hijau sangat gelap, senada kartu logo. -->\n"
        "<shape xmlns:android=\"http://schemas.android.com/apk/res/android\" android:shape=\"rectangle\">\n"
        "    <gradient\n"
        "        android:type=\"linear\"\n"
        "        android:angle=\"315\"\n"
        "        android:startColor=\"#082B17\"\n"
        "        android:centerColor=\"#04170D\"\n"
        "        android:endColor=\"#02100A\" />\n"
        "</shape>\n",
        encoding="utf-8",
    )
    print("  values/colors.xml + drawable/ic_launcher_background.xml")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
