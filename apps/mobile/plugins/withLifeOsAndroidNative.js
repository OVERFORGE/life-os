const fs = require('fs');
const path = require('path');
const {
  withAndroidManifest,
  withAndroidStyles,
  withAppBuildGradle,
  withDangerousMod,
  withGradleProperties,
  withMainApplication,
} = require('@expo/config-plugins');

const PACKAGE_NAME = 'com.overforge.lifeos';

const REMOVE_PERMISSIONS = new Set([
  'android.permission.USE_EXACT_ALARM',
  'android.permission.SYSTEM_ALERT_WINDOW',
]);

const REQUIRED_PERMISSIONS = [
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.RECEIVE_BOOT_COMPLETED',
  'android.permission.WAKE_LOCK',
  'android.permission.SCHEDULE_EXACT_ALARM',
  'android.permission.USE_FULL_SCREEN_INTENT',
  'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
  'android.permission.ACTIVITY_RECOGNITION',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_DATA_SYNC',
  'android.permission.FOREGROUND_SERVICE_LOCATION',
  'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
  'android.permission.FOREGROUND_SERVICE_MICROPHONE',
];

function copyDirectorySync(srcDir, destDir) {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirectorySync(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function upsertByName(list, keyAttr, targetName, elementBuilder) {
  const idx = list.findIndex((item) => item?.$?.[keyAttr] === targetName);
  const next = elementBuilder();
  if (idx >= 0) {
    list[idx] = next;
  } else {
    list.push(next);
  }
}

function withNativeTemplateAssets(config) {
  return withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const platformRoot = modConfig.modRequest.platformProjectRoot;
      const templateRoot = path.resolve(__dirname, 'android-native');

      copyDirectorySync(
        path.join(templateRoot, 'java', 'com', 'overforge', 'lifeos'),
        path.join(platformRoot, 'app', 'src', 'main', 'java', 'com', 'overforge', 'lifeos')
      );
      copyDirectorySync(
        path.join(templateRoot, 'res', 'drawable'),
        path.join(platformRoot, 'app', 'src', 'main', 'res', 'drawable')
      );
      copyDirectorySync(
        path.join(templateRoot, 'res', 'layout'),
        path.join(platformRoot, 'app', 'src', 'main', 'res', 'layout')
      );
      copyDirectorySync(
        path.join(templateRoot, 'res', 'xml'),
        path.join(platformRoot, 'app', 'src', 'main', 'res', 'xml')
      );

      const proguardSrc = path.join(templateRoot, 'proguard-rules.pro');
      if (fs.existsSync(proguardSrc)) {
        fs.copyFileSync(proguardSrc, path.join(platformRoot, 'app', 'proguard-rules.pro'));
      }

      return modConfig;
    },
  ]);
}

function withLifeOsStyles(config) {
  return withAndroidStyles(config, (modConfig) => {
    const styles = modConfig.modResults.resources.style || [];
    const targetName = 'Theme.LifeOs.TransparentAven';
    const transparentStyle = {
      $: {
        name: targetName,
        parent: 'Theme.AppCompat.DayNight.NoActionBar',
      },
      item: [
        { $: { name: 'android:windowIsTranslucent' }, _: 'true' },
        { $: { name: 'android:windowBackground' }, _: '@android:color/transparent' },
        { $: { name: 'android:windowContentOverlay' }, _: '@null' },
        { $: { name: 'android:windowNoTitle' }, _: 'true' },
        { $: { name: 'android:windowIsFloating' }, _: 'false' },
        { $: { name: 'android:backgroundDimEnabled' }, _: 'false' },
        { $: { name: 'android:statusBarColor' }, _: '@android:color/transparent' },
        { $: { name: 'android:navigationBarColor' }, _: '@android:color/transparent' },
      ],
    };

    const existingIdx = styles.findIndex((s) => s?.$?.name === targetName);
    if (existingIdx >= 0) {
      styles[existingIdx] = transparentStyle;
    } else {
      styles.push(transparentStyle);
    }
    modConfig.modResults.resources.style = styles;
    return modConfig;
  });
}

function withLifeOsMainApplication(config) {
  return withMainApplication(config, (modConfig) => {
    let contents = modConfig.modResults.contents;

    if (!contents.includes('add(LifeOsNativePackage())')) {
      contents = contents.replace(
        /(PackageList\(this\)\.packages\.apply\s*\{)/,
        `$1\n          add(LifeOsNativePackage())`
      );
    }

    // Ensure release-safe uncaught exception handling without public storage dump
    if (contents.includes('Environment.DIRECTORY_DOWNLOADS') && !contents.includes('if (BuildConfig.DEBUG)')) {
      contents = contents.replace(
        /Thread\.setDefaultUncaughtExceptionHandler\s*\{[\s\S]*?defaultHandler\?\.uncaughtException\(thread, throwable\)[\s\S]*?\}\s*\}/m,
        `Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
      if (BuildConfig.DEBUG) {
        try {
          val sw = java.io.StringWriter()
          throwable.printStackTrace(java.io.PrintWriter(sw))
          val stackTrace = sw.toString()
          val intent = android.content.Intent().apply {
            setClassName("com.overforge.lifeos", "com.overforge.lifeos.CrashReportActivity")
            putExtra("error", stackTrace)
            addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK or android.content.Intent.FLAG_ACTIVITY_CLEAR_TASK)
          }
          startActivity(intent)
        } catch (_: Exception) {}
      }

      defaultHandler?.uncaughtException(thread, throwable) ?: run {
        android.os.Process.killProcess(android.os.Process.myPid())
        System.exit(10)
      }
    }`
      );
    }

    modConfig.modResults.contents = contents;
    return modConfig;
  });
}

function withLifeOsManifest(config) {
  return withAndroidManifest(config, (modConfig) => {
    const manifest = modConfig.modResults.manifest;
    if (!manifest.$['xmlns:tools']) {
      manifest.$['xmlns:tools'] = 'http://schemas.android.com/tools';
    }

    const existingPerms = (manifest['uses-permission'] || []).filter(
      (p) => !REMOVE_PERMISSIONS.has(p?.$?.['android:name'])
    );
    for (const removedPerm of REMOVE_PERMISSIONS) {
      existingPerms.push({
        $: {
          'android:name': removedPerm,
          'tools:node': 'remove',
        },
      });
    }
    for (const permName of REQUIRED_PERMISSIONS) {
      if (!existingPerms.some((p) => p?.$?.['android:name'] === permName)) {
        existingPerms.push({ $: { 'android:name': permName } });
      }
    }
    manifest['uses-permission'] = existingPerms;

    const app = manifest.application?.[0];
    if (!app) return modConfig;
    app.$['android:allowBackup'] = 'false';

    app.activity = app.activity || [];
    app.service = app.service || [];
    app.receiver = app.receiver || [];
    app['meta-data'] = app['meta-data'] || [];

    upsertByName(app['meta-data'], 'android:name', 'com.google.android.geo.API_KEY', () => ({
      $: {
        'android:name': 'com.google.android.geo.API_KEY',
        'android:value': '${googleMapsApiKey}',
      },
    }));

    upsertByName(app.service, 'android:name', 'app.notifee.core.ForegroundService', () => ({
      $: {
        'android:name': 'app.notifee.core.ForegroundService',
        'android:foregroundServiceType': 'dataSync|location',
        'android:exported': 'false',
        'tools:replace': 'android:foregroundServiceType',
      },
    }));

    upsertByName(app.activity, 'android:name', '.CrashReportActivity', () => ({
      $: {
        'android:name': '.CrashReportActivity',
        'android:exported': 'false',
        'android:process': ':crash',
        'android:theme': '@android:style/Theme.NoTitleBar',
      },
    }));

    // Preserve AvenActivity without android:noHistory="true" so runtime mic permission prompts do not destroy the overlay
    upsertByName(app.activity, 'android:name', '.AvenActivity', () => ({
      $: {
        'android:name': '.AvenActivity',
        'android:theme': '@style/Theme.LifeOs.TransparentAven',
        'android:taskAffinity': `${PACKAGE_NAME}.aven`,
        'android:launchMode': 'singleTask',
        'android:excludeFromRecents': 'true',
        'android:windowSoftInputMode': 'adjustResize',
        'android:exported': 'false',
        'android:configChanges': 'keyboard|keyboardHidden|orientation|screenSize|screenLayout|uiMode|smallestScreenSize',
      },
      'intent-filter': [
        {
          action: [{ $: { 'android:name': `${PACKAGE_NAME}.ACTION_SUMMON_AVEN` } }],
          category: [{ $: { 'android:name': 'android.intent.category.DEFAULT' } }],
        },
      ],
    }));

    upsertByName(app.receiver, 'android:name', '.GlanceWidgetProvider', () => ({
      $: {
        'android:name': '.GlanceWidgetProvider',
        'android:exported': 'true',
      },
      'intent-filter': [
        {
          action: [
            { $: { 'android:name': 'android.appwidget.action.APPWIDGET_UPDATE' } },
            { $: { 'android:name': `${PACKAGE_NAME}.ACTION_WIDGET_UPDATE` } },
          ],
        },
      ],
      'meta-data': [
        {
          $: {
            'android:name': 'android.appwidget.provider',
            'android:resource': '@xml/glance_widget_info',
          },
        },
      ],
    }));

    upsertByName(app.receiver, 'android:name', '.WidgetActionReceiver', () => ({
      $: {
        'android:name': '.WidgetActionReceiver',
        'android:exported': 'false',
      },
      'intent-filter': [
        {
          action: [{ $: { 'android:name': `${PACKAGE_NAME}.ACTION_HEADLESS_DISPATCH` } }],
        },
      ],
    }));

    upsertByName(app.receiver, 'android:name', '.BootRecoveryReceiver', () => ({
      $: {
        'android:name': '.BootRecoveryReceiver',
        'android:exported': 'false',
      },
      'intent-filter': [
        {
          action: [
            { $: { 'android:name': 'android.intent.action.BOOT_COMPLETED' } },
            { $: { 'android:name': 'android.intent.action.TIME_SET' } },
            { $: { 'android:name': 'android.intent.action.TIMEZONE_CHANGED' } },
            { $: { 'android:name': 'android.intent.action.MY_PACKAGE_REPLACED' } },
          ],
        },
      ],
    }));

    upsertByName(app.service, 'android:name', '.AvenQuickTileService', () => ({
      $: {
        'android:name': '.AvenQuickTileService',
        'android:exported': 'true',
        'android:icon': '@drawable/notification_icon',
        'android:label': 'Aven',
        'android:permission': 'android.permission.BIND_QUICK_SETTINGS_TILE',
      },
      'intent-filter': [
        {
          action: [{ $: { 'android:name': 'android.service.quicksettings.action.QS_TILE' } }],
        },
      ],
    }));

    upsertByName(app.service, 'android:name', '.AvenWakeWordService', () => ({
      $: {
        'android:name': '.AvenWakeWordService',
        'android:exported': 'false',
        'android:foregroundServiceType': 'microphone',
      },
    }));

    return modConfig;
  });
}

function withLifeOsGradle(config) {
  return withAppBuildGradle(config, (modConfig) => {
    let contents = modConfig.modResults.contents;

    if (!contents.includes('com.google.guava:guava')) {
      contents = contents.replace(
        'implementation("com.facebook.react:react-android")',
        'implementation("com.facebook.react:react-android")\n    implementation("com.google.guava:guava:33.3.1-android")\n    implementation("androidx.work:work-runtime-ktx:2.9.0")'
      );
    }

    if (!contents.includes('manifestPlaceholders = [googleMapsApiKey:')) {
      contents = contents.replace(
        /(versionName\s+"[^"]+")/,
        `$1\n        manifestPlaceholders = [googleMapsApiKey: project.findProperty('GOOGLE_MAPS_ANDROID_API_KEY') ?: System.getenv('GOOGLE_MAPS_ANDROID_API_KEY') ?: '']`
      );
    }

    if (!contents.includes('abiFilters')) {
      contents = contents.replace(
        /(versionName\s+"[^"]+")/,
        `$1\n        ndk {\n            abiFilters "arm64-v8a", "armeabi-v7a"\n        }`
      );
    }

    if (!contents.includes('LIFEOS_UPLOAD_STORE_FILE')) {
      contents = contents.replace(
        /signingConfigs\s*\{[\s\S]*?debug\s*\{[\s\S]*?\}\s*\}/m,
        `signingConfigs {
        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
        release {
            def storePath = findProperty('LIFEOS_UPLOAD_STORE_FILE') ?: System.getenv('LIFEOS_UPLOAD_STORE_FILE')
            if (storePath) {
                storeFile file(storePath)
                storePassword findProperty('LIFEOS_UPLOAD_STORE_PASSWORD') ?: System.getenv('LIFEOS_UPLOAD_STORE_PASSWORD')
                keyAlias findProperty('LIFEOS_UPLOAD_KEY_ALIAS') ?: System.getenv('LIFEOS_UPLOAD_KEY_ALIAS')
                keyPassword findProperty('LIFEOS_UPLOAD_KEY_PASSWORD') ?: System.getenv('LIFEOS_UPLOAD_KEY_PASSWORD')
            } else {
                storeFile file('debug.keystore')
                storePassword 'android'
                keyAlias 'androiddebugkey'
                keyPassword 'android'
            }
        }
    }`
      );
      contents = contents.replace(
        /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?)signingConfig\s+signingConfigs\.debug/,
        `$1signingConfig signingConfigs.release`
      );
    }

    modConfig.modResults.contents = contents;
    return modConfig;
  });
}

function withLifeOsGradleProperties(config) {
  return withGradleProperties(config, (modConfig) => {
    const props = modConfig.modResults || [];
    const idx = props.findIndex(
      (p) => p.type === 'property' && p.key === 'android.enableMinifyInReleaseBuilds'
    );
    const entry = {
      type: 'property',
      key: 'android.enableMinifyInReleaseBuilds',
      value: 'true',
    };
    if (idx >= 0) {
      props[idx] = entry;
    } else {
      props.push(entry);
    }
    modConfig.modResults = props;
    return modConfig;
  });
}

module.exports = function withLifeOsAndroidNative(config) {
  config = withNativeTemplateAssets(config);
  config = withLifeOsStyles(config);
  config = withLifeOsMainApplication(config);
  config = withLifeOsManifest(config);
  config = withLifeOsGradle(config);
  config = withLifeOsGradleProperties(config);
  return config;
};
