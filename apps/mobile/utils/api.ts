import { Platform } from 'react-native';
import Constants from 'expo-constants';
import { apiClient } from './apiClient';

// Automatically attempt to resolve the local Next.js instance IP if running locally via Expo Go
export function getBaseUrl(): string {
  const expoHost =
    Constants.expoConfig?.hostUri?.split(':')[0] ||
    (Constants as any)?.manifest?.debuggerHost?.split(':')[0] ||
    (Constants as any)?.manifest2?.extra?.expoGo?.debuggerHost?.split(':')[0];

  const envUrl = process.env.EXPO_PUBLIC_API_URL?.trim();

  if (
    typeof __DEV__ !== 'undefined' &&
    __DEV__ &&
    expoHost &&
    (!envUrl || envUrl.includes('vercel.app') || envUrl.includes('localhost') || envUrl.includes('127.0.0.1'))
  ) {
    return `http://${expoHost}:3000/api`;
  }

  if (envUrl) {
    let url = envUrl;
    if (Platform.OS === 'android' && (url.includes('localhost') || url.includes('127.0.0.1'))) {
      url = url.replace(/localhost|127\.0\.0\.1/, '10.0.2.2');
    }
    if (url.endsWith('/')) url = url.slice(0, -1);
    if (!url.endsWith('/api')) url += '/api';
    return url;
  }

  if (expoHost) {
    return `http://${expoHost}:3000/api`;
  }

  if (Platform.OS === 'android') {
    return 'http://10.0.2.2:3000/api';
  }

  return 'http://localhost:3000/api';
}

export const API_URL = getBaseUrl();

export { apiClient };

export async function fetchWithAuth(endpoint: string, options: RequestInit = {}) {
  return apiClient.raw(endpoint, {
    ...options,
    body: options.body ?? undefined,
  });
}
