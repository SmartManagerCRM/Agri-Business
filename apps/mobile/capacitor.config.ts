import type { CapacitorConfig } from '@capacitor/cli';
const config: CapacitorConfig = {
  appId: 'com.smartmanager.agribusiness', appName: 'SmartManager Agri-Business', webDir: 'dist',
  android: { allowMixedContent: false },
  server: { androidScheme: 'https' },
};
export default config;
