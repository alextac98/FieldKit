import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * Adds the Google Maps key (Android satellite map) from the environment:
 *   GOOGLE_MAPS_API_KEY=... npx expo run:android
 * Without it the app still works; the map view is just hidden on Android.
 */
export default ({ config }: ConfigContext): ExpoConfig => {
  const androidMapsKey = process.env.GOOGLE_MAPS_API_KEY ?? '';
  return {
    ...(config as ExpoConfig),
    plugins: [
      ...(config.plugins ?? []),
      ['react-native-maps', androidMapsKey ? { androidGoogleMapsApiKey: androidMapsKey } : {}],
    ],
    extra: { ...config.extra, androidMapsKey: androidMapsKey !== '' },
  };
};
