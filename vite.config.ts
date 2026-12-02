import { demoSockets } from './src/modules/demo/vite.mjs'
import { cloudflare } from '@cloudflare/vite-plugin'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import react from '@vitejs/plugin-react'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { defineConfig, normalizePath, type Plugin } from 'vite'
import { archiveOutputGuard } from '@runeditrun/rer/archive-output'
import branding from './src/branding.json'

// Only `vite dev` loads the local-only entry and the checkout's dev key; a build
// keeps src/server.ts and never sees either (rer build checks its output).
const local = (name: string) => process.env[name] ? { [name]: process.env[name] } : {}
const serve = { main: './src/server.dev.ts', vars: { ...local('RER_DEMO'), ...local('RER_DEMO_EXPIRES'), ...local('RER_DEV_ORIGIN'), ...local('RER_DEV_KEY'), ...local('RER_DEV_IDENTITY'), ...local('RER_MODELS_SERVICE'), ...local('RER_MODELS_KEY') } }

// `vite dev` serves only the folders the app is built from (and what they
// import, plus the public run site declaration its identity reads), never the rest of the checkout: not rer's private folders (the dev
// key, installer state), export archives, settings or local data.
// Company answers in both JSON files are Worker inputs. Give the browser only the public name.
const server = { fs: {
  allow: ['src', 'public', 'node_modules', 'deploy-site.json'],
  deny: ['**/.rer/**', '**/.seed/**', '**/exports/**', '**/*.rer', '**/src/branding.json', '**/src/first-run.json'],
} }
const define = { __GLOVE_APP_NAME__: JSON.stringify(branding.name) }
const privateFiles = new Set(['branding.json', 'first-run.json'].map(name =>
  normalizePath(fileURLToPath(new URL(`./src/${name}`, import.meta.url))),
))
// The Cloudflare dev runner shares Vite's filesystem deny list, so load the
// two files explicitly for the Worker environment.
const privateAnswers: Plugin = {
  name: 'glove-private-setup-answers',
  apply: 'serve',
  applyToEnvironment: env => env.name === 'ssr',
  load(id) { if (privateFiles.has(id)) return readFile(id, 'utf8') },
}

export default defineConfig(({ command, isPreview }) => ({ server, define, plugins: [privateAnswers, demoSockets(), cloudflare({ inspectorPort: false, viteEnvironment: { name: 'ssr' }, persistState: { path: process.env.RER_STATE_DIR ?? '.wrangler/state' }, ...(command === 'serve' && !isPreview ? { config: serve } : process.env.RER_DEV_ORIGIN ? { config: { vars: local('RER_DEV_ORIGIN') } } : {}) }), tanstackStart(), react(), archiveOutputGuard()] }))
