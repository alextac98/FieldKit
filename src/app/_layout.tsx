import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { useTheme } from '../ui/theme';

export default function RootLayout() {
  const t = useTheme();
  return (
    <>
      <StatusBar style={t.dark ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: t.surface },
          headerTintColor: t.text,
          headerTitleStyle: { fontWeight: '700' },
          contentStyle: { backgroundColor: t.bg },
        }}>
        <Stack.Screen name="index" options={{ title: 'Cone Setter' }} />
        <Stack.Screen name="setup" options={{ title: 'New field' }} />
        <Stack.Screen name="plan" options={{ title: 'Place the field' }} />
        <Stack.Screen name="layout" options={{ title: 'Place cones', gestureEnabled: false }} />
        <Stack.Screen name="report" options={{ title: 'Field check', gestureEnabled: false }} />
        <Stack.Screen name="logger" options={{ title: 'Sensor test' }} />
        <Stack.Screen name="field/[id]" options={{ title: 'Saved field' }} />
      </Stack>
    </>
  );
}
