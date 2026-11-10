import java.util.Properties
import java.io.FileInputStream

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// ── Version single-source-of-truth ──────────────────────────────────────────
// Keep versionName aligned with the shipped Flix_Win web bundle. versionCode is
// a monotonically increasing integer derived from it (major*10000+minor*100+patch).
val appVersionName = "1.0.46"
val appVersionCode = appVersionName.split(".").let {
    it[0].toInt() * 10000 + it[1].toInt() * 100 + it[2].toInt()
}

// Optional signing config loaded from keystore.properties (never commit it).
// Falls back to the debug key so `assembleRelease` always works for local testing.
val keystorePropsFile = rootProject.file("keystore.properties")
val hasReleaseKeystore = keystorePropsFile.exists()
val keystoreProps = Properties().apply {
    if (hasReleaseKeystore) load(FileInputStream(keystorePropsFile))
}

android {
    namespace = "app.fantasyflix.tv"
    compileSdk = 34

    defaultConfig {
        applicationId = "app.fantasyflix.tv"
        minSdk = 23          // Android TV (Lollipop MR1+) — most Google TV boxes
        targetSdk = 34
        versionCode = appVersionCode
        versionName = appVersionName
    }

    signingConfigs {
        if (hasReleaseKeystore) {
            create("release") {
                storeFile = file(keystoreProps.getProperty("storeFile"))
                storePassword = keystoreProps.getProperty("storePassword")
                keyAlias = keystoreProps.getProperty("keyAlias")
                keyPassword = keystoreProps.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false   // WebView bridge relies on reflected @JavascriptInterface names
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            // Use the real release key when present, else the debug key so the
            // update flow (same-signature replace) still works end-to-end locally.
            signingConfig = if (hasReleaseKeystore) signingConfigs.getByName("release")
                            else signingConfigs.getByName("debug")
        }
        debug {
            applicationIdSuffix = ".debug"
            versionNameSuffix = "-debug"
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    buildFeatures {
        buildConfig = true
    }

    // Build one universal APK + per-ABI splits so the GitHub release can host
    // the smaller per-arch files (armeabi-v7a / arm64-v8a / x86_64) like the
    // mobile app already does.
    splits {
        abi {
            isEnable = true
            reset()
            include("armeabi-v7a", "arm64-v8a", "x86_64")
            isUniversalApk = true
        }
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.webkit:webkit:1.11.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    // JSON for GitHub release updater + bridge payloads uses android's built-in
    // org.json (no extra dependency / plugin required).
}
