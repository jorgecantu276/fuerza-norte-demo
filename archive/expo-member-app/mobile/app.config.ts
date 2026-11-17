import type { ExpoConfig } from 'expo/config';

const config: ExpoConfig = {
  name: 'Fuerza Norte',
  owner: 'servicios-digitales-frontera',
  slug: 'fuerza-norte-socios',
  version: '1.0.0',
  scheme: 'fuerza-norte',
  orientation: 'default',
  userInterfaceStyle: 'light',
  icon: './assets/icon.png',
  ios: {
    bundleIdentifier: process.env.APP_IOS_BUNDLE_ID || 'com.fuerzanorte.socios',
    supportsTablet: true,
    infoPlist: {
      ITSAppUsesNonExemptEncryption: false,
      CFBundleAllowMixedLocalizations: true,
    },
  },
  android: {
    package: process.env.APP_ANDROID_PACKAGE || 'com.fuerzanorte.socios',
    adaptiveIcon: { foregroundImage: './assets/adaptive-icon.png', backgroundColor: '#262621' },
    blockedPermissions: ['android.permission.RECORD_AUDIO', 'android.permission.CAMERA'],
  },
  plugins: ['expo-secure-store', 'expo-web-browser', 'expo-font'],
  extra: {
    eas: { projectId: process.env.EXPO_PUBLIC_EAS_PROJECT_ID || '7257ce90-1e28-4ea3-bd77-498aa9acd117' },
  },
};

export default config;
