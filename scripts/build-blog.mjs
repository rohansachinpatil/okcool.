import { mkdir, writeFile } from 'node:fs/promises'
import posts from './posts.mjs'
import services from './services.mjs'

const base = 'https://www.okcool.in'
const studio = { '@type': 'Organization', name: 'ok cool.', url: base + '/' }
const blogTitle = 'Marketing blog for small businesses in India'
const blogSummary = 'Practical guides from ok cool. in Nashik on website costs, Meta ads budgets and creator reel prices for Indian businesses.'
const paths = ['/']
const guides = posts.map(post => ({ ...post, path: '/blog/' + post.slug + '/' }))
const offerings = Object.values(services)
for (const service of offerings) service.path = '/services/' + service.slug + '/'

// Keep these dimensions in sync with the original portfolio files.
const artwork = {
  'o-2.webp': [1051, 1360],
  'V-1.webp': [1088, 1360],
  'A-1.webp': [1088, 1360],
  'reel-art.webp': [1250, 811]
}
function esc(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

function cover(src, lazy = false) {
  const [width, height] = artwork[src]
  const alt = posts.find(post => post.image === src)?.alt ?? 'Aarti App launch creative with three devotional streaming screens.'
  const style = src === 'reel-art.webp' ? ' class="illustration"' : ''
  const loading = lazy ? 'loading="lazy"' : 'fetchpriority="high"'
  return `<img${style} src="/assets/${src}" width="${width}" height="${height}" alt="${esc(alt)}" ${loading} decoding="async">`
}

function schema(page, type) {
  const url = base + page.path
  const item = {
    '@type': type,
    name: page.title,
    url,
    description: page.summary,
    image: base + '/assets/' + page.image,
    inLanguage: type === 'Service' ? undefined : 'en-IN'
  }
  const trail = [['Home', '/']]
  if (type === 'BlogPosting') {
    Object.assign(item, { headline: page.title, datePublished: page.date, author: studio, publisher: studio, mainEntityOfPage: url, isPartOf: { '@type': 'Blog', url: base + '/blog/', name: blogTitle } })
    trail.push(['Blog', '/blog/'])
  } else if (type === 'Service') {
    Object.assign(item, { serviceType: page.name, provider: studio, areaServed: [
      { '@type': 'City', name: 'Nashik', containedInPlace: { '@type': 'State', name: 'Maharashtra' } },
      { '@type': 'Country', name: 'India' }
    ] })
  } else {
    item.publisher = studio
    item.blogPost = guides.map(post => ({ '@type': 'BlogPosting', headline: post.title, url: base + post.path }))
  }
  trail.push([page.name || page.title, page.path])
  const breadcrumb = {
    '@type': 'BreadcrumbList',
    itemListElement: trail.map(([name, path], i) => ({ '@type': 'ListItem', position: i + 1, name, item: base + path }))
  }
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': [item, breadcrumb] }).replaceAll('<', '\\u003c')
}

async function publish(page, type, body) {
  const url = base + page.path
  const title = esc(page.title) + ' | ok cool.'
  const description = esc(page.summary)
  const path = page.path.slice(1)
  paths.push(page.path)
  await mkdir(path, {recursive: true})
  await writeFile(path + 'index.html', `<!doctype html>
<html lang="en-IN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${title}</title>
  <meta name="description" content="${description}">
  <meta name="theme-color" content="#f4f5e9">
  <meta name="robots" content="max-image-preview:large">
  <link rel="canonical" href="${url}">
  <meta property="og:type" content="${type === 'BlogPosting' ? 'article' : 'website'}">
  <meta property="og:site_name" content="ok cool.">
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${description}">
  <meta property="og:url" content="${url}">
  <meta property="og:image" content="${base}/assets/${page.image}">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="preload" href="/assets/outfit.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="/content.css">
  <script type="application/ld+json">${schema(page, type)}</script>
</head>
<body>
  <a class="skip" href="#main">Skip to content</a>
  <header>
    <a class="brand" href="/" aria-label="ok cool. Home">ok cool<span>.</span></a>
    <nav aria-label="Main">
      <a href="/#work">Work</a>
      <a href="/#services">Services</a>
      <a href="/#offers">Pricing</a>
      <a href="/blog/"${type === 'Blog' ? ' aria-current="page"' : ''}>Blog</a>
    </nav>
    <a class="action" href="/#contact">Contact us <span aria-hidden="true">↗</span></a>
  </header>
  <main id="main">
${body}
  </main>
  <footer>
    <div>
      <h2>Explore services<span>.</span></h2>
      <nav aria-label="Services">
        ${offerings.map(s => `<a href="${s.path}"${page.path === s.path ? ' aria-current="page"' : ''}>${esc(s.name)}</a>`).join('\n        ')}
      </nav>
    </div>
    <div>
      <h2>Talk to us<span>.</span></h2>
      <p>ok cool. · Nashik, Maharashtra, India</p>
      <a href="tel:+919665911192">+91 96659 11192</a>
      <a href="https://wa.me/919665911192">Chat on WhatsApp ↗</a>
    </div>
  </footer>
</body>
</html>
`)
}

function linkedGuide(guide) {
  return `<a class="next" href="${guide.path}">${esc(guide.title)} <span aria-hidden="true">↗</span></a>`
}

await publish({ title: blogTitle, summary: blogSummary, path: '/blog/', image: guides[0].image }, 'Blog', `
    <div class="masthead">
      <h1>Studio blog<span>.</span></h1>
      <p>What goes into a quote? Our Nashik team breaks down website, advertising and creator costs in rupees.</p>
    </div>
    <div class="guides">
      ${guides.map((post, i) => `<a href="${post.path}" class="guide">
        ${cover(post.image, i > 0)}
        <span class="label">${esc(post.topic)}</span>
        <h2>${esc(post.title)} <span aria-hidden="true">↗</span></h2>
        <p>${esc(post.summary)}</p>
      </a>`).join('\n      ')}
    </div>`)

for (const post of guides) {
  const service = services[post.service]
  await publish(post, 'BlogPosting', `
    <article>
      <div class="hero">
        <div>
          <a class="label" href="/blog/">← All guides</a>
          <h1>${esc(post.title)}</h1>
          <p>${esc(post.summary)}</p>
          <p class="byline">By ok cool. · <time datetime="${post.date}">${new Date(post.date).toLocaleDateString('en-IN', { dateStyle: 'long', timeZone: 'UTC' })}</time></p>
        </div>
        ${cover(post.image)}
      </div>
      <div class="copy">
        ${post.body.trim().replaceAll('\n','\n        ')}
        <a class="action" href="${service.path}">${esc(post.link)} <span aria-hidden="true">↗</span></a>
      </div>
    </article>
    <aside>
      <h2>More guides<span>.</span></h2>
      ${guides.filter(other => other !== post).map(linkedGuide).join('\n      ')}
    </aside>`)
}

for (const service of offerings) {
  const guide = guides.find(post => post.slug === service.guide)
  const action = `<a class="action" href="/#build?items=${esc(service.items)}">${esc(service.action)} <span aria-hidden="true">↗</span></a>`
  await publish(service, 'Service', `
    <div class="hero">
      <div>
        <a class="label" href="/#services">← All services</a>
        <h1>${esc(service.title)}<span>.</span></h1>
        <p>${esc(service.intro)}</p>
        ${action}
      </div>
      ${cover(service.image)}
    </div>
    <div class="copy">
      ${service.body.trim().replaceAll('\n','\n      ')}
      ${action}
    </div>
    <aside>
      <h2>From the blog<span>.</span></h2>
      ${linkedGuide(guide)}
    </aside>`)
}

await writeFile('robots.txt', `User-agent: *
Allow: /
Disallow: /scripts/
Sitemap: ${base}/sitemap.xml
`)
await writeFile('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${paths.map(path => `  <url><loc>${base}${path}</loc></url>`).join('\n')}
</urlset>
`)
