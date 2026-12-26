import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react-swc'
import { defineConfig, type Plugin } from 'vite'
import { resolve } from 'node:path'
import { createRoomApi } from './server/api.mjs'

function roomApi(): Plugin {
  return {
    name: 'blackjack-room-api',
    configureServer(server) {
      const api = createRoomApi()
      server.middlewares.use(api.middleware)
      server.httpServer?.once('close', api.close)
    },
    configurePreviewServer(server) {
      const api = createRoomApi()
      server.middlewares.use(api.middleware)
      server.httpServer.once('close', api.close)
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), roomApi()],
  resolve: {
    alias: { '@': resolve(import.meta.dirname, 'src') },
  },
})
