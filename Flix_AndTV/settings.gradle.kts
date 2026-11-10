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
        // ffmpeg-kit / extra artifacts
        maven { url = uri("https://jitpack.io") }
    }
}

rootProject.name = "FantasyFlixTV"
include(":app")
