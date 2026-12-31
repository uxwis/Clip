import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base: './' — 相对路径，方便部署到 GitHub Pages 子路径或任意静态目录
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    target: 'es2022',
    sourcemap: false,
  },
  server: {
    port: 5173,
  },
});
