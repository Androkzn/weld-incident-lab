// Bundles both Lambda functions into infra/.build/. Runs offline.
// `node infra/build.mjs` builds both; `node infra/build.mjs ops` or `api` builds one.
import { cp, mkdir, rm, stat, readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('../', import.meta.url))
const output = `${root}infra/.build/`
// Downloaded by deploy.sh: the certificate authorities that sign RDS server certificates.
const caBundle = `${root}infra/.cache/rds-global-bundle.pem`

const targets = {
  api: `${root}apps/api/src/lambda.ts`,
  ops: `${root}infra/src/ops.ts`,
}

// Bundled CommonJS packages expect require, __filename and __dirname, which ES modules lack. They are
// set on globalThis so that they cannot collide with a declaration inside the bundle.
const banner = [
  "import { createRequire as weldCreateRequire } from 'node:module'",
  "import { fileURLToPath as weldFileURLToPath } from 'node:url'",
  'globalThis.require ??= weldCreateRequire(import.meta.url)',
  'globalThis.__filename ??= weldFileURLToPath(import.meta.url)',
  "globalThis.__dirname ??= weldFileURLToPath(new URL('.', import.meta.url))",
].join('\n')

// @fastify/swagger-ui reads its static files from a path relative to its own source file. In a bundle
// that file no longer exists, so point it at a copy next to the bundle.
const swaggerUiPaths = {
  name: 'swagger-ui-paths',
  setup(esbuild) {
    const filter = /[\\/]@fastify[\\/]swagger-ui[\\/](index|lib[\\/]routes)\.js$/
    esbuild.onLoad({ filter }, async ({ path }) => {
      const folder = path.endsWith('routes.js') ? "'swagger-ui', 'lib'" : "'swagger-ui'"
      const source = await readFile(path, 'utf8')
      const directory = `require('node:path').join(globalThis.__dirname, ${folder})`
      return { contents: source.replaceAll('__dirname', directory), loader: 'js' }
    })
  },
}

async function bundle(name) {
  const directory = `${output}${name}/`
  await rm(directory, { recursive: true, force: true })
  await mkdir(directory, { recursive: true })
  const result = await build({
    entryPoints: [targets[name]],
    outfile: `${directory}index.mjs`,
    absWorkingDir: root,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    external: ['pg-native'],
    banner: { js: banner },
    plugins: [swaggerUiPaths],
    sourcemap: false,
    metafile: true,
    logLevel: 'warning',
  })

  const inputs = Object.keys(result.metafile.inputs)
  if (inputs.some((input) => input.includes('@fastify/swagger-ui/'))) {
    await cp(`${root}node_modules/@fastify/swagger-ui/static`, `${directory}swagger-ui/static`, {
      recursive: true,
    })
  }
  // db/migrate.ts finds its SQL files relative to its own module URL, which is now the bundle.
  if (name === 'ops') {
    await cp(`${root}db/migrations`, `${directory}migrations`, {
      recursive: true,
      filter: async (source) => (await stat(source)).isDirectory() || source.endsWith('.sql'),
    })
  }
  if (existsSync(caBundle)) await cp(caBundle, `${directory}rds-ca.pem`)

  const { size } = await stat(`${directory}index.mjs`)
  console.log(`built ${name}: infra/.build/${name}/index.mjs (${Math.round(size / 1024)} KiB)`)
}

const requested = process.argv.slice(2)
for (const name of requested.length ? requested : Object.keys(targets)) {
  if (!(name in targets)) throw new Error(`unknown target ${name}: use api or ops`)
  await bundle(name)
}
if (!existsSync(caBundle)) {
  console.warn(
    'note: no RDS CA bundle in infra/.cache/, so this build cannot be deployed (deploy.sh adds it)',
  )
}
