pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "ivaldi-mobile"

include(":core")

val localPropsFile = file("local.properties")
val hasLocalSdkDir = localPropsFile.exists() &&
    localPropsFile.readLines().any { line ->
        line.trim().startsWith("sdk.dir=") && line.substringAfter("sdk.dir=").isNotBlank()
    }
val hasAndroidSdk = !System.getenv("ANDROID_HOME").isNullOrBlank() ||
    !System.getenv("ANDROID_SDK_ROOT").isNullOrBlank() ||
    hasLocalSdkDir

if (hasAndroidSdk) {
    include(":app")
} else {
    println("[ivaldi-mobile] Android SDK not detected (ANDROID_HOME/ANDROID_SDK_ROOT/local.properties missing). Skipping :app; running pure JVM :core only.")
}
