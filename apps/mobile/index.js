import 'expo-router/entry';
import { AppRegistry, Platform } from 'react-native';
import AvenTransientModal from './app/aven-transient';
import { handleHeadlessNotificationAction } from './services/HeadlessActionReceiver';

// Top-level Notifee background event handler so notification actions work cleanly on cold/background wake
if (Platform.OS === 'android') {
  try {
    const notifeeModule = require('@notifee/react-native');
    const notifee = notifeeModule?.default;
    if (notifee?.onBackgroundEvent) {
      notifee.onBackgroundEvent(handleHeadlessNotificationAction);
    }
  } catch {
    // Expected in Expo Go or unit-test environments without native Notifee binary
  }
}

// Register isolated root component for dedicated AvenActivity
AppRegistry.registerComponent('AvenTransient', () => AvenTransientModal);
