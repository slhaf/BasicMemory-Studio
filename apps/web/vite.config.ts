import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3840',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom', '@tanstack/react-query', 'zustand'],
          'vendor-codemirror': [
            'codemirror',
            '@codemirror/view',
            '@codemirror/state',
            '@codemirror/lang-markdown',
            '@codemirror/language',
            '@codemirror/autocomplete',
            '@codemirror/commands',
            '@codemirror/search',
            '@codemirror/theme-one-dark',
          ],
          'vendor-markdown': [
            'react-markdown',
            'remark-gfm',
            'rehype-sanitize',
            'rehype-highlight',
          ],
          'vendor-graph': ['d3-force', 'd3-selection', 'd3-zoom'],
        },
      },
    },
  },
});
