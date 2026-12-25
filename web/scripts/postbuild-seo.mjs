import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(__dirname, '..');
const distDir = path.join(webDir, 'dist');
const toolsFile = path.join(webDir, 'src', 'registry', 'tools.ts');

const SITE_ORIGIN = 'https://pixy.imamwahyudiz.my.id';
const TODAY = new Date().toISOString().slice(0, 10);

function escapeHtml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// Parse tool id, name.en, and description.en from registry/tools.ts
const toolsSrc = fs.readFileSync(toolsFile, 'utf8');
const toolsSection = toolsSrc.split('export const CLI_ONLY_TOOLS')[0];
const toolMatches = [];
const entryRe =
  /^ {4}id: '([a-z0-9-]+)'[\s\S]*?name:\s*\{\s*en:\s*'([^']+)'[\s\S]*?description:\s*\{\s*en:\s*\n?\s*'([^']+)'/gm;
let m;
while ((m = entryRe.exec(toolsSection)) !== null) {
  toolMatches.push({
    id: m[1],
    title: `${m[2]} — Pixy`,
    description: m[3],
    route: `/tools/${m[1]}`,
    priority: '0.8',
  });
}

const toolCount = toolsSection.split('component: lazy(').length - 1;
if (toolMatches.length === 0 || toolMatches.length !== toolCount) {
  throw new Error(`postbuild-seo: found ${toolMatches.length} of ${toolCount} tools in src/registry/tools.ts`);
}

const baseHtml = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');

function renderRouteHtml(html, { title, description, route }) {
  const url = `${SITE_ORIGIN}${route}`;
  const t = escapeHtml(title);
  const d = escapeHtml(description);
  const u = escapeHtml(url);

  return html
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${t}</title>`)
    .replace(/<meta name="title" content="[^"]*"\s*\/?>/, `<meta name="title" content="${t}" />`)
    .replace(/<meta\s+name="description"\s+content="[^"]*"\s*\/?>/s, `<meta name="description" content="${d}" />`)
    .replace(/<link rel="canonical" href="[^"]*"\s*\/?>/, `<link rel="canonical" href="${u}" />`)
    .replace(/<meta property="og:url" content="[^"]*"\s*\/?>/, `<meta property="og:url" content="${u}" />`)
    .replace(/<meta property="og:title" content="[^"]*"\s*\/?>/, `<meta property="og:title" content="${t}" />`)
    .replace(/<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/s, `<meta property="og:description" content="${d}" />`)
    .replace(/<meta name="twitter:title" content="[^"]*"\s*\/?>/, `<meta name="twitter:title" content="${t}" />`)
    .replace(/<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/?>/s, `<meta name="twitter:description" content="${d}" />`);
}

const routes = [
  {
    route: '/cli',
    title: 'Pixy CLI & AI Agent Tools — Pixy',
    description:
      'Run Pixy locally via CLI or MCP server for FFmpeg video, Tesseract OCR, PDF rendering, and port management.',
    priority: '0.7',
  },
  ...toolMatches,
];

for (const item of routes) {
  const outDir = path.join(distDir, item.route.replace(/^\//, ''));
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'index.html'), renderRouteHtml(baseHtml, item), 'utf8');
}

// SPA fallback for GitHub Pages
fs.writeFileSync(path.join(distDir, '404.html'), baseHtml, 'utf8');

// Generate sitemap.xml
const sitemapUrls = [
  { loc: `${SITE_ORIGIN}/`, priority: '1.0' },
  ...routes.map((r) => ({ loc: `${SITE_ORIGIN}${r.route}`, priority: r.priority })),
];

const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${sitemapUrls
  .map(
    (u) => `  <url>
    <loc>${u.loc}</loc>
    <lastmod>${TODAY}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>${u.priority}</priority>
  </url>`
  )
  .join('\n')}
</urlset>
`;

fs.writeFileSync(path.join(distDir, 'sitemap.xml'), sitemapXml, 'utf8');
// Service worker: the page and small tools are saved on the first visit, larger ones when first used
const PRECACHE_MAX_BYTES = 200 * 1024;
const assets = fs.readdirSync(path.join(distDir, 'assets')).map((name) => `/assets/${name}`);
const shell = [...baseHtml.matchAll(/\/assets\/[^"]+/g)].map(([url]) => url);
const isPrecached = (url) =>
  shell.includes(url) ||
  (url.endsWith('.js') && !url.includes('/pdfjs-') && fs.statSync(path.join(distDir, url)).size <= PRECACHE_MAX_BYTES) ||
  /(?:inter|jetbrains-mono)-latin-wght-normal/.test(url);
const template = fs.readFileSync(path.join(webDir, 'scripts', 'sw.template.js'), 'utf8');
fs.writeFileSync(
  path.join(distDir, 'sw.js'),
  template
    .replace("['PRECACHE']", JSON.stringify(['/', '/favicon.ico', ...assets.filter(isPrecached)]))
    .replace("['ASSETS']", JSON.stringify(assets)),
  'utf8'
);

console.log(`postbuild-seo: generated ${routes.length} route pages, 404.html, and sitemap.xml (${sitemapUrls.length} URLs).`);
