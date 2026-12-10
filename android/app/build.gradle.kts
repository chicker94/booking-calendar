import groovy.json.JsonSlurper
import java.util.Properties

plugins {
    id("com.android.application")
}

// 서버 주소와 공개용 키. 시험할 때는 -PsupabaseConfig=../private/local.json 을 쓴다.
val configFile = rootProject.file(providers.gradleProperty("supabaseConfig").getOrElse("../supabase-public.json"))
val supabase = JsonSlurper().parse(configFile) as Map<*, *>

val signingFile = rootProject.file("../private/keystore.properties")
val signing = Properties().apply { if (signingFile.exists()) signingFile.inputStream().use(::load) }

android {
    namespace = "app.bookingcalendar"
    compileSdk = 36

    defaultConfig {
        applicationId = "app.bookingcalendar"
        minSdk = 33
        targetSdk = 36
        versionCode = 1
        versionName = "1.0"
        buildConfigField("String", "SUPABASE_URL", "\"${supabase["supabaseUrl"]}\"")
        buildConfigField("String", "PUBLISHABLE_KEY", "\"${supabase["publishableKey"]}\"")
    }
    buildFeatures { buildConfig = true }

    signingConfigs {
        if (signing.isNotEmpty()) create("release") {
            storeFile = rootProject.file("../private/${signing["storeFile"]}")
            storePassword = signing["password"] as String
            keyAlias = signing["keyAlias"] as String
            keyPassword = signing["password"] as String
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
            signingConfig = signingConfigs.findByName("release")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    lint { abortOnError = true }
}

dependencies {
    implementation("androidx.webkit:webkit:1.18.0")
    testImplementation("junit:junit:4.13.2")
}
