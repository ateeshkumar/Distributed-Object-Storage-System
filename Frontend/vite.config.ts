import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { resolve } from 'node:path'
import { defineConfig, loadEnv } from 'vite'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const projectRoot = resolve(process.cwd(), '..')
  const env = loadEnv(mode, projectRoot, '')
  const apiPort = env.API_PORT || '28080'

  return {
    // GitHub Pages serves this repository from a path below the host root.
    // Locally and in the Docker image the app stays at `/`.
    base: process.env.VITE_BASE_PATH || '/',
    devtools: {
      // Remove this `apply` property to enable devtools for build as well
      apply: 'serve',
    },
    plugins: [react(), tailwindcss()],
    server: {
      allowedHosts: ['.localhost'],
      proxy: {
        '/api': {
          target: `http://localhost:${apiPort}`,
          changeOrigin: true,
        },
      },
    },
  }
})
