import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { hostedBuildProblem } from './scripts/hostedBuildEnv.js'

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  if (command === 'build' && process.env.VERCEL === '1') {
    const problem = hostedBuildProblem(env)
    if (problem) throw new Error(`Hosted build refused: ${problem} See docs/DEPLOYMENT.md.`)
  }
  return {
    plugins: [react(), tailwindcss()],
    define: {
      __DEMO_MODE__: JSON.stringify(env.VITE_ENABLE_DEMO_MODE === 'true'),
    },
    build: {
      chunkSizeWarningLimit: 1200,
    },
    server: {
      port: 5173,
      strictPort: true,
    },
    test: {
      environment: 'jsdom',
      globals: true,
      setupFiles: './src/tests/setup.js',
      css: false,
      testTimeout: 15000,
      maxWorkers: '50%',
    },
  }
})
