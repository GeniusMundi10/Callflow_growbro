import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'ai.growbro.callflow.dsk',
  appName: 'Callflow',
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
