import { defineConfig, type ProxyOptions } from 'vite'
import react from '@vitejs/plugin-react'

// Override with BFF_URL=http://host:port when the BFF is not on localhost.
const target = process.env.BFF_URL ?? 'http://127.0.0.1:8000'

const bffProxy: ProxyOptions = {
  target,
  changeOrigin: true,
  ws: false,
  // SSE streams are long-lived: never time them out in the dev proxy.
  timeout: 0,
  proxyTimeout: 0,
  configure: (proxy) => {
    proxy.on('proxyRes', (proxyRes) => {
      const type = String(proxyRes.headers['content-type'] ?? '')
      if (type.includes('text/event-stream')) {
        // Make sure no intermediary buffers or caches the event stream.
        proxyRes.headers['cache-control'] = 'no-cache, no-transform'
        proxyRes.headers['x-accel-buffering'] = 'no'
        delete proxyRes.headers['content-length']
      }
    })
  },
}

export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    port: 5173,
    strictPort: true,
    proxy: { '/api': bffProxy, '/admin': bffProxy },
  },
  preview: {
    host: true,
    port: 4173,
    proxy: { '/api': bffProxy, '/admin': bffProxy },
  },
})
