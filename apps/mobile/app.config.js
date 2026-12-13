const mapsApiKey = process.env.GOOGLE_MAPS_ANDROID_API_KEY || '';

module.exports = () => {
    const expo = {
        "name": "Life OS",
        "slug": "life-os",
        "version": "1.0.0",
        "orientation": "portrait",
        "icon": "./assets/images/logo.png",
        "scheme": "mobile",
        "userInterfaceStyle": "automatic",
        "newArchEnabled": true,
        "ios": {
            "supportsTablet": true,
            "bundleIdentifier": "com.overforge.lifeos",
            "infoPlist": {
                "NSMicrophoneUsageDescription": "Allow Life OS to access your microphone for conversational AI interaction and hands-free Aven wake-word summons.",
                "NSSpeechRecognitionUsageDescription": "Allow Life OS to process voice commands with Aven.",
                "NSCameraUsageDescription": "Allow Life OS to scan meals with the Nutrition camera.",
                "NSPhotoLibraryUsageDescription": "Allow Life OS to attach workout and meal photos from your library.",
                "NSLocationWhenInUseUsageDescription": "Allow Life OS to tailor ambient Aven guidance at your saved locations.",
                "ITSAppUsesNonExemptEncryption": false,
                "UIBackgroundModes": [
                    "audio",
                    "fetch",
                    "remote-notification"
                ]
            }
        },
        "android": {
            "package": "com.overforge.lifeos",
            "permissions": [
                "android.permission.POST_NOTIFICATIONS",
                "android.permission.RECEIVE_BOOT_COMPLETED",
                "android.permission.WAKE_LOCK",
                "android.permission.SCHEDULE_EXACT_ALARM",
                "android.permission.FOREGROUND_SERVICE",
                "android.permission.FOREGROUND_SERVICE_DATA_SYNC",
                "android.permission.FOREGROUND_SERVICE_MICROPHONE",
                "android.permission.RECORD_AUDIO",
                "android.permission.ACCESS_COARSE_LOCATION",
                "android.permission.ACCESS_FINE_LOCATION",
                "android.permission.FOREGROUND_SERVICE_LOCATION"
            ],
            "adaptiveIcon": {
                "backgroundColor": "#111111",
                "foregroundImage": "./assets/images/logo.png",
                "monochromeImage": "./assets/images/android-icon-monochrome.png"
            },
            "predictiveBackGestureEnabled": false
        },
        "web": {
            "output": "static",
            "favicon": "./assets/images/favicon.png"
        },
        "plugins": [
            "expo-router",
            [
                "expo-splash-screen",
                {
                    "image": "./assets/images/logo.png",
                    "imageWidth": 220,
                    "resizeMode": "contain",
                    "backgroundColor": "#111111",
                    "dark": {
                        "backgroundColor": "#111111"
                    }
                }
            ],
            [
                "expo-notifications",
                {
                    "icon": "./assets/images/notification-icon.png",
                    "color": "#111111",
                    "sounds": []
                }
            ],
            "expo-web-browser",
            [
                "expo-audio",
                {
                    "microphonePermission": "Allow Life OS to access your microphone for voice calls with Aven.",
                    "recordAudioAndroid": true
                }
            ],
            "@react-native-google-signin/google-signin",
            "@react-native-community/datetimepicker",
            [
                "expo-build-properties",
                {
                    "android": {
                        "kotlinVersion": "2.1.21"
                    }
                }
            ],
            [
                "expo-location",
                {
                    "locationAlwaysAndWhenInUsePermission": "Allow Life OS to use your location to provide geofenced AI voice assistance."
                }
            ],
            "./plugins/withLifeOsAndroidNative.js",
            "expo-secure-store"
        ],
        "experiments": {
            "typedRoutes": true,
            "reactCompiler": false
        },
        "extra": {
            "router": {},
            "eas": {
                "projectId": "9d9de235-65a3-439c-9067-683438dea6be"
            }
        },
        "owner": "overforge"
    };
    if (mapsApiKey) {
        expo.android = {
            ...expo.android,
            config: {
                ...(expo.android?.config || {}),
                googleMaps: { apiKey: mapsApiKey },
            },
        };
    }
    return { expo };
};
