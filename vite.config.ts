import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Plugin } from 'vite'

type Route = { file: string; params: Record<string, string> }

// api/<path>.ts, api/<dir>/<path>.ts and Vercel-style [param] files/folders; anything starting with "_" (e.g. _lib) is not routable.
function findRoute(dir: string, segments: string[], params: Record<string, string> = {}): Route | null {
  const [head, ...rest] = segments
  if (!head || head.startsWith('_')) return null
  const names = readdirSync(dir)
  const dynamic = names.flatMap((name) => { const match = /^\[(.+?)\](\.ts)?$/.exec(name); return match ? [{ name, key: match[1], isFile: Boolean(match[2]) }] : [] })
  if (!rest.length) {
    if (names.includes(`${head}.ts`)) return { file: join(dir, `${head}.ts`), params }
    const hit = dynamic.find((entry) => entry.isFile)
    return hit ? { file: join(dir, hit.name), params: { ...params, [hit.key]: decodeURIComponent(head) } } : null
  }
  const exact = join(dir, head)
  if (existsSync(exact) && statSync(exact).isDirectory()) {
    const found = findRoute(exact, rest, params)
    if (found) return found
  }
  for (const entry of dynamic.filter((item) => !item.isFile)) {
    const found = findRoute(join(dir, entry.name), rest, { ...params, [entry.key]: decodeURIComponent(head) })
    if (found) return found
  }
  return null
}

/** Dev only: serves api/**\/*.ts the way Vercel does, so `npm run dev` is frontend + backend on one port. Server keys come from .env.local (git-ignored). */
function devApi(): Plugin {
  return {
    name: 'dev-api',
    apply: 'serve',
    configureServer(server) {
      Object.assign(process.env, loadEnv(server.config.mode, server.config.root, ''))
      const apiRoot = join(server.config.root, 'api')
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url ?? '/', 'http://localhost')
        if (!url.pathname.startsWith('/api/')) return next()
        const route = findRoute(apiRoot, url.pathname.split('/').slice(2).filter(Boolean))
        const out = res as any
        out.status = (code: number) => { res.statusCode = code; return out }
        out.json = (value: unknown) => { if (!res.hasHeader('Content-Type')) res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value)); return out }
        out.send = (value: unknown) => { res.end(typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value)); return out }
        out.redirect = (first: number | string, second?: string) => { res.statusCode = typeof first === 'number' ? first : 307; res.setHeader('Location', typeof first === 'number' ? String(second) : first); res.end() }
        if (!route) return out.status(404).json({ error: `No API route for ${url.pathname}` })
        try {
          const chunks: Buffer[] = []
          for await (const chunk of req) chunks.push(Buffer.from(chunk))
          const raw = Buffer.concat(chunks).toString('utf8')
          const request = req as any
          request.query = { ...Object.fromEntries(url.searchParams), ...route.params }
          request.body = raw && String(req.headers['content-type'] ?? '').includes('json') ? JSON.parse(raw) : raw || undefined
          const handler = (await server.ssrLoadModule(route.file)).default
          await handler(request, out)
        } catch (error) {
          server.config.logger.error(`[dev-api] ${url.pathname}: ${error instanceof Error ? error.stack : String(error)}`)
          if (!res.headersSent) out.status(500).json({ error: error instanceof Error ? error.message : 'API error' })
        }
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), devApi()],
  build: {
    rolldownOptions: {
      output: {
        // Rarely-changing vendor code in its own long-cached chunks, so an app deploy does not re-download it.
        codeSplitting: {
          groups: [
            { name: 'react', test: /node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/ },
            { name: 'query', test: /node_modules[\\/]@tanstack[\\/]/ },
            { name: 'supabase', test: /node_modules[\\/]@supabase[\\/]/ },
            { name: 'sip', test: /node_modules[\\/]sip\.js[\\/]/ },
          ],
        },
      },
    },
  },
})
