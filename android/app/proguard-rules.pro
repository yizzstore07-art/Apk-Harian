# Aturan ProGuard untuk AmanahKu (build release).
# Tujuan: mengecilkan APK & membuatnya TIDAK memiliki berkas debug (penyebab tersering
# antivirus/Play Protect "mendeteksi virus" pada APK debug).

# Jembatan JavaScript -> Java (window.Android) wajib utuh, kalau tidak alarm mati.
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class com.syarif.workspace.** { *; }
-keep class com.getcapacitor.** { *; }

# Komponen yang dipanggil lewat AndroidManifest (receiver/service/activity).
-keep class * extends android.app.Service
-keep class * extends android.content.BroadcastReceiver
-keep class * extends androidx.appcompat.app.AppCompatActivity
-keep class * extends com.getcapacitor.BridgeActivity

# Pertahankan nama berkas sumber agar laporan error tetap bisa dibaca (bukan debug info).
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

# Buang log verbose pada build release.
-assumenosideeffects class android.util.Log {
    public static *** d(...);
    public static *** v(...);
}
