import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    // Permite abrir el servidor de desarrollo a través del túnel (trycloudflare.com)
    allowedHosts: true,
    // Redirige /api al backend local para que el formulario y el webhook funcionen desde el celular
    proxy: {
      '/api': {
        target: 'http://localhost:3006',
        changeOrigin: true,
      },
    },
  },
})
