import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// Custom Vite plugin to isolate clean native iOS bundle when building with `--mode ios`
function iosCleanTargetPlugin(mode) {
  if (mode !== 'ios') return null;
  const nativeAppPath = path.resolve(__dirname, 'src/NativeMerchantApp.jsx');
  const googleStubPath = path.resolve(__dirname, 'src/services/googleWalletStub.js');
  return {
    name: 'ios-clean-target-plugin',
    enforce: 'pre',
    resolveId(source, importer) {
      if (source === './App.jsx' || source === './App' || source.endsWith('/App.jsx')) {
        return nativeAppPath;
      }
      if (source.includes('googleWalletService')) {
        return googleStubPath;
      }
      return null;
    }
  };
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [
    iosCleanTargetPlugin(mode),
    react(),
    tailwindcss()
  ].filter(Boolean)
}))
