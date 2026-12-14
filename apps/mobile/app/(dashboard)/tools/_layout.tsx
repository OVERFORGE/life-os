// CACHE BUST 
import { Stack } from 'expo-router';

export default function ToolsLayout() {
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="daily-log" />
      <Stack.Screen name="goals/index" />
      <Stack.Screen name="goals/new" />
      <Stack.Screen name="goals/[id]" />
      <Stack.Screen name="tasks/index" />
      <Stack.Screen name="tasks/new" />
      <Stack.Screen name="tasks/[id]" />
      <Stack.Screen name="tasks/history" />
    </Stack>
  );
}
