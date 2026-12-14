// CACHE BUST 
import { Stack } from 'expo-router';

export default function HealthLayout() {
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#111113' } }}>
      <Stack.Screen name="index" />
      <Stack.Screen name="weight-trend" />
    </Stack>
  );
}
