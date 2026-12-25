import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  base: '/',
  plugins: [react(), tailwindcss()],
  resolve: {
    // Packages that ../src/lib imports. The root node_modules may not exist when the site is deployed.
    dedupe: ['padvinder', 'smol-toml', 'yaml'],
    alias: {
      '@pixy-lib': path.resolve(__dirname, '../src/lib'),
      '@pixy-core': path.resolve(__dirname, '../src/core'),
      saxes: path.resolve(__dirname, 'node_modules/saxes'),
    },
    extensions: ['.mjs', '.js', '.mts', '.ts', '.jsx', '.tsx', '.json'],
  },
  server: {
    fs: {
      allow: ['..'],
    },
  },
});
