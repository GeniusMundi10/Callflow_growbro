import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.geniusmundi10.salesflow',
  appName: 'Salesflow',
  webDir: 'dist',
  bundledWebRuntime: false,
  android: {
    backgroundColor: '#f6f7fb',
    allowMixedContent: false,
  },
  server: {
    androidScheme: 'https',
  },
};

export default config;
