import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.qubilling.pos',
  appName: 'QuBilling',
  webDir: 'dist/client',
  server: {
    androidScheme: 'https',
  },
};

export default config;
