import React, { useEffect } from 'react';
import { View, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';

/**
 * Legacy global goals list retired in favor of Day -> Goals.
 * Redirect cleanly if anything ever deep-links here.
 */
export default function GoalsIndexRedirect() {
  const router = useRouter();
  useEffect(() => {
    const t = setTimeout(() => {
      router.replace('/(tabs)/day' as any);
    }, 0);
    return () => clearTimeout(t);
  }, [router]);

  return (
    <View style={{ flex: 1, backgroundColor: '#111113', justifyContent: 'center', alignItems: 'center' }}>
      <ActivityIndicator color="#D98B2B" />
    </View>
  );
}
