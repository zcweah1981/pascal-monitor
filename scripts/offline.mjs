import fs from 'node:fs'
import { build } from 'vite'

const base = 'dist/client'
let html = fs.readFileSync(base + '/index.html', 'utf8')
const entry = html.match(/<script [^>]*src="([^"]+)"[^>]*><\/script>/)
if (!entry) throw new Error('Missing built browser entry')

// Resolve the same chunk graph as the hosted app without fetching files at runtime.
const { output } = await build({
  configFile: false,
  publicDir: false,
  build: {
    write: false,
    rollupOptions: {
      input: base + entry[1],
      output: { format: 'iife', inlineDynamicImports: true },
    },
  },
})
const script = output.find((part) => part.isEntry).code
html = html
  .replace(entry[0], '')
  .replace(/<link rel="modulepreload"[^>]*>/g, '')
  .replace(/<link rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g, (_, path) =>
    '<style>' + fs.readFileSync(base + path, 'utf8') + '</style>')
  .replace('</body>', () => '<script>' + script.replaceAll('</script', '<\\/script') + '</script></body>')

fs.writeFileSync('Pascal-Monitor.html', html)

