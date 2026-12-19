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

rootProject.name = "VoiceToClipboardAndroid"

include(
    ":app",
    ":core:domain",
    ":core:data",
    ":core:network",
    ":core:speech",
    ":core:clipboard"
)
