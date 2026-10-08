import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Public pages listed in sitemap.xml (room-type and room pages are linked from /rooms and /rooms/physical).
const SITEMAP_PATHS = ['/', '/rooms', '/rooms/physical', '/amenities', '/function-hall', '/gallery', '/about', '/contact']

/**
 * Writes robots.txt and sitemap.xml into the build. The sitemap needs absolute URLs,
 * so it is only written when VITE_SITE_URL (your live domain) is set.
 */
function seoFiles(siteUrl) {
  const base = (siteUrl || '').replace(/\/+$/, '')
  return {
    name: 'yr-seo-files',
    apply: 'build',
    generateBundle() {
      const robots = ['User-agent: *', 'Allow: /', 'Disallow: /admin', 'Disallow: /booking/confirmation']
      if (base) robots.push('', `Sitemap: ${base}/sitemap.xml`)
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: robots.join('\n') + '\n' })
      if (!base) {
        this.warn('VITE_SITE_URL is not set — sitemap.xml was not generated (it needs your live domain).')
        return
      }
      const urls = SITEMAP_PATHS.map((p) => `  <url><loc>${base}${p === '/' ? '/' : p}</loc></url>`).join('\n')
      this.emitFile({
        type: 'asset',
        fileName: 'sitemap.xml',
        source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`,
      })
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  return {
    plugins: [react(), tailwindcss(), seoFiles(env.VITE_SITE_URL)],
  }
})
