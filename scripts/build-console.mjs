import { build } from 'vite'
import react from '@vitejs/plugin-react'

await build({
  configFile: false,
  plugins: [react()],
  publicDir: false,
  build: {
    outDir: 'internal/intake/web',
    emptyOutDir: false,
    rollupOptions: {
      input: 'src/console/main.jsx',
      output: { entryFileNames: 'app.js', assetFileNames: 'app.[ext]' },
    },
  },
})
