/// <reference types="jest" />
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const mockStorage = new Map<string, string>();

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async (key: string) => mockStorage.get(key) ?? null),
    setItem: jest.fn(async (key: string, value: string) => {
      mockStorage.set(key, value);
    }),
    removeItem: jest.fn(async (key: string) => {
      mockStorage.delete(key);
    }),
    multiRemove: jest.fn(async (keys: string[]) => {
      for (const k of keys) mockStorage.delete(k);
    }),
    clear: jest.fn(async () => {
      mockStorage.clear();
    }),
  },
}));

jest.mock('expo-secure-store', () => {
  const secure = new Map<string, string>();
  return {
    AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY',
    getItemAsync: jest.fn(async (k: string) => secure.get(k) ?? null),
    setItemAsync: jest.fn(async (k: string, v: string) => {
      secure.set(k, v);
    }),
    deleteItemAsync: jest.fn(async (k: string) => {
      secure.delete(k);
    }),
  };
});

const mockExpoRouter = {
  push: jest.fn(),
  replace: jest.fn(),
  back: jest.fn(),
};

jest.mock('expo-router', () => ({
  useRouter: () => mockExpoRouter,
  usePathname: () => '/',
  useLocalSearchParams: () => ({}),
  router: mockExpoRouter,
  Stack: Object.assign(({ children }: any) => children, { Screen: () => null }),
  Tabs: Object.assign(({ children }: any) => children, { Screen: () => null }),
  Redirect: () => null,
}));

jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn(async () => {}),
  notificationAsync: jest.fn(async () => {}),
  selectionAsync: jest.fn(async () => {}),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
}));

jest.mock('expo-speech', () => ({
  speak: jest.fn((_text: string, opts?: any) => {
    setTimeout(() => opts?.onDone?.(), 0);
  }),
  stop: jest.fn(),
  getAvailableVoicesAsync: jest.fn(async () => []),
}));

jest.mock('expo-audio', () => {
  const mockRecorderInstance = {
    uri: 'file:///tmp/mock-recording.m4a',
    prepareToRecordAsync: jest.fn(async () => {}),
    record: jest.fn(),
    stop: jest.fn(async () => {}),
    getStatus: jest.fn(() => ({ isRecording: true, metering: -60 })),
  };
  return {
    AudioModule: {
      AudioRecorder: jest.fn(() => mockRecorderInstance),
    },
    RecordingPresets: {
      HIGH_QUALITY: {
        android: {},
        ios: {},
      },
    },
    requestRecordingPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
    getRecordingPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
    setAudioModeAsync: jest.fn(async () => {}),
    createAudioPlayer: jest.fn(() => ({
      play: jest.fn(),
      pause: jest.fn(),
      remove: jest.fn(),
      addListener: jest.fn(() => ({ remove: jest.fn() })),
    })),
  };
});

jest.mock('react-native-reanimated', () => {
  const { View, Text, ScrollView, Image } = require('react-native');
  return {
    __esModule: true,
    default: {
      View,
      Text,
      ScrollView,
      Image,
      createAnimatedComponent: (c: any) => c,
    },
    FadeIn: { duration: () => ({}) },
    FadeOut: { duration: () => ({}) },
    useSharedValue: (init: any) => ({ value: init }),
    useAnimatedStyle: (fn: any) => fn(),
    withTiming: (v: any) => v,
    withSpring: (v: any) => v,
    withRepeat: (v: any) => v,
    withSequence: (...args: any[]) => args[0],
    interpolate: (v: number) => v,
    Easing: { inOut: () => ({}), ease: 'ease', linear: 'linear' },
  };
});

jest.mock('expo-clipboard', () => ({
  setStringAsync: jest.fn(async () => true),
  getStringAsync: jest.fn(async () => ''),
}));

jest.mock('react-native-webview', () => {
  const React = require('react');
  const { View } = require('react-native');
  const MockWebView = React.forwardRef((props: any, ref: any) => {
    React.useImperativeHandle(ref, () => ({
      injectJavaScript: jest.fn(),
    }));
    return React.createElement(View, { testID: 'mock-aven-webview', ...props });
  });
  return {
    __esModule: true,
    WebView: MockWebView,
    default: MockWebView,
  };
});
