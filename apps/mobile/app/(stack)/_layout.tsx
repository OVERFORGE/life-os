import { Stack } from 'expo-router';
import { darkTheme } from '@life-os/design-system';

export default function StackLayout() {
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: darkTheme.colors.background.base },
      }}
    />
  );
}
