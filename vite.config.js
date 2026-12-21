import {cpSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { lodgingSchema } from './src/seo/structuredData.js'
import { seoConfig } from './src/seo/config.js'

export default defineConfig(({ mode }) => ({
  build: {copyPublicDir: false,
    outDir: mode === 'owner-review' ? 'dist-owner-review' : 'dist'},
  resolve: {
    alias: {
      '@customer-data': fileURLToPath(new URL(mode === 'preview' ? './src/previewData.js' : './src/customerData.js', import.meta.url)),
    },
  },
  plugins: [
    react(),
    {
      name: 'thewayhome-crawl-files',
      writeBundle({dir}) {
        cpSync('public', dir, {recursive:true, filter:path => !path.endsWith('design-reference.png')})
      },
      apply: 'build',
      generateBundle() {
        const isLive = mode === seoConfig.launchMode
        const siteUrl = `${seoConfig.productionUrl}/`

        const robots = [
          'User-agent: *',
          'Allow: /',
          ...(isLive
            ? [`Sitemap: ${siteUrl}sitemap.xml`]
            : []),
          '',
        ].join('\n')

        this.emitFile({
          type: 'asset',
          fileName: 'robots.txt',
          source: robots,
        })

        if (isLive) {
          const sitemap = [
            '<?xml version="1.0" encoding="UTF-8"?>',
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
            '  <url>',
            `    <loc>${siteUrl}</loc>`,
            '  </url>',
            '</urlset>',
            '',
          ].join('\n')

          this.emitFile({
            type: 'asset',
            fileName: 'sitemap.xml',
            source: sitemap,
          })
        }
      },
    },
    {
      name: 'thewayhome-admin-seo',
      enforce: 'post',
      apply: 'build',
      generateBundle(_options, bundle) {
        if (mode === 'preview') {
          for (const chunk of Object.values(bundle)) {
            if (chunk.type === 'chunk' && chunk.moduleIds.some(id => /firebase|AdminLogin|AdminDashboard/i.test(id))) {
              this.error('Unexpected backend or admin code in preview')
            }
          }
          return
        }
        const homepage = bundle['index.html']

        if (!homepage || homepage.type !== 'asset') {
          this.error('Homepage HTML not found')
        }

        const adminHtml = String(homepage.source)
          .replace(
            /<title>[\s\S]*?<\/title>/i,
            '<title>Admin Login | The Way Home</title>'
          )
          .replace(
            /<meta\b[^>]*(?:name="description"|name="author"|name="twitter:[^"]+"|property="og:[^"]+"|name="robots")[^>]*>/gi,
            ''
          )
          .replace(
            /<script\b[^>]*type="application\/ld\+json"[^>]*>[\s\S]*?<\/script>/gi,
            ''
          )
          .replace(
            /<link\b[^>]*rel="canonical"[^>]*>/gi,
            ''
          )
          .replace(
            '</head>',
            `  <meta name="robots" content="${seoConfig.adminRobots}">\n  </head>`
          )

        this.emitFile({
          type: 'asset',
          fileName: 'admin/index.html',
          source: adminHtml,
        })
      },
    },
    {
      name: 'thewayhome-seo',
      transformIndexHtml() {
        if (mode === 'owner-review') return [{tag:'meta',attrs:{name:'robots',content:'noindex, nofollow'},injectTo:'head-prepend'}]
        if (mode === 'preview') return [
          {tag:'meta', attrs:{name:'robots',content:'noindex, nofollow'}, injectTo:'head-prepend'},
          {tag:'meta', attrs:{'http-equiv':'Content-Security-Policy',content:"connect-src 'none'; form-action 'none'; base-uri 'none'"}, injectTo:'head-prepend'},
        ]
        const image = seoConfig.productionUrl + '/images/cottage/cottage_bedroom.jpg'
        const imageAlt = 'Double bedroom at The Cottage, The Way Home in Vredenburg'
        const canonicalTags = mode === seoConfig.launchMode
          ? [
              {
                tag: 'link',
                attrs: {
                  rel: 'canonical',
                  href: `${seoConfig.productionUrl}/`,
                },
                injectTo: 'head',
              },
              {
                tag: 'meta',
                attrs: {
                  property: 'og:url',
                  content: `${seoConfig.productionUrl}/`,
                },
                injectTo: 'head',
              },
            ]
          : []
        return [
          ...canonicalTags,
          ...(mode === seoConfig.launchMode
            ? [
                {
                  tag: 'meta',
                  attrs: {
                    property: 'og:image',
                    content: image,
                  },
                  injectTo: 'head',
                },
                ...Object.entries({
                  'twitter:card': 'summary',
                  'twitter:title': 'Self-Catering Accommodation in Vredenburg | The Way Home',
                  'twitter:description': "Private self-catering cottage for up to five guests on South Africa's West Coast.",
                  'twitter:image': image,
                  'twitter:image:alt': imageAlt,
                }).map(([name, content]) => ({tag:'meta', attrs:{name, content}, injectTo:'head'})),
                ...Object.entries({
                  'og:image:alt': imageAlt,
                  'og:image:type': 'image/jpeg',
                  'og:image:width': '1200',
                  'og:image:height': '1600',
                }).map(([property, content]) => ({
                  tag: 'meta',
                  attrs: { property, content },
                  injectTo: 'head',
                })),
              ]
            : []),
          {
            tag: 'script',
            attrs: {
              type: 'application/ld+json',
            },
            children: JSON.stringify(mode === seoConfig.launchMode ? {
              ...lodgingSchema, url: seoConfig.productionUrl + '/',
              image
            } : lodgingSchema),
            injectTo: 'head',
          },
          {
            tag: 'meta',
            attrs: {
              name: 'robots',
              content: seoConfig.getRobots(mode),
            },
            injectTo: 'head',
          },
        ]
      },
    },
  ],
  base: mode === 'github' ? '/TheWayHome-React/' : '/',
}))
