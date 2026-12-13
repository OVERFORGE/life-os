# LifeOS Android ProGuard / R8 release keep rules
-keep class com.overforge.lifeos.** { *; }

# react-native-reanimated
-keep class com.swmansion.reanimated.** { *; }
-keep class com.facebook.react.turbomodule.** { *; }

# notifee & workmanager
-keep class io.invertase.notifee.** { *; }
-keep class app.notifee.core.** { *; }
-keep class androidx.work.** { *; }
-keep class com.google.common.util.concurrent.** { *; }
-dontwarn io.invertase.notifee.**
-dontwarn app.notifee.core.**
