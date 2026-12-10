import { defineConfig } from 'vite';

// base './' para que funcione en GitHub Pages bajo /guerrilla-spain/
// y tambien en local y en cualquier subruta.
export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
