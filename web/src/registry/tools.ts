import React, { lazy } from 'react';
import type { Lang } from '../i18n/translations';

export type ToolCategory = 'image' | 'pdf-docs' | 'data-text' | 'dev-quick' | 'time';

export interface ToolDef {
  id: string;
  category: ToolCategory;
  featured: boolean;
  icon: string;
  name: Record<Lang, string>;
  description: Record<Lang, string>;
  keywords: string[];
  cliEquivalent?: string;
  component: React.LazyExoticComponent<React.ComponentType>;
}

export interface CliOnlyTool {
  id: string;
  name: Record<Lang, string>;
  description: Record<Lang, string>;
  command: string;
  whyCli: Record<Lang, string>;
}

export const TOOLS: ToolDef[] = [
  // --- Top 8 Most Used ---
  {
    id: 'qr-code',
    category: 'dev-quick',
    featured: true,
    icon: 'QrCode',
    name: { en: 'QR Code Generator', id: 'Buat QR Code' },
    description: {
      en: 'Turn links, text, WiFi, or WhatsApp into crisp PNG/SVG QR codes.',
      id: 'Ubah link, teks, WiFi, atau WhatsApp jadi QR Code PNG/SVG.',
    },
    keywords: ['qr', 'qrcode', 'link', 'url', 'wifi', 'whatsapp', 'barcode', 'bikin qr'],
    component: lazy(() => import('../tools/QrCodeTool')),
  },
  {
    id: 'image-compress',
    category: 'image',
    featured: true,
    icon: 'ImageDown',
    name: { en: 'Image Compress & Resize', id: 'Kompres & Resize Gambar' },
    description: {
      en: 'Shrink PNG, JPG, or WebP size, resize dimensions, and export ZIP.',
      id: 'Perkecil ukuran foto PNG/JPG/WebP, ubah dimensi, dan unduh ZIP.',
    },
    keywords: ['image', 'compress', 'resize', 'webp', 'png', 'jpg', 'perkecil foto', 'kompres gambar'],
    cliEquivalent: 'pixy img compress photo.png -q 80',
    component: lazy(() => import('../tools/ImageCompressTool')),
  },
  {
    id: 'pdf-tools',
    category: 'pdf-docs',
    featured: true,
    icon: 'FileText',
    name: { en: 'PDF Merge & Split', id: 'Gabung & Pisah PDF' },
    description: {
      en: 'Combine PDFs, extract specific pages, or convert images to PDF.',
      id: 'Gabung beberapa PDF, ambil halaman tertentu, atau ubah gambar ke PDF.',
    },
    keywords: ['pdf', 'merge', 'split', 'combine', 'gabung pdf', 'pisah pdf', 'image to pdf'],
    component: lazy(() => import('../tools/PdfTools')),
  },
  {
    id: 'color-contrast',
    category: 'dev-quick',
    featured: true,
    icon: 'Palette',
    name: { en: 'Color & Contrast', id: 'Warna & Cek Kontras' },
    description: {
      en: 'HEX/RGB/HSL/OKLCH converter, WCAG contrast auto-fix, and 50–950 scale.',
      id: 'Konversi HEX/RGB/HSL/OKLCH, cek & perbaiki kontras WCAG, palet 50–950.',
    },
    keywords: ['color', 'hex', 'rgb', 'oklch', 'wcag', 'contrast', 'palette', 'warna', 'kontras'],
    cliEquivalent: 'pixy web color "#777777" --fix-contrast "#ffffff" --level AA',
    component: lazy(() => import('../tools/ColorContrastTool')),
  },
  {
    id: 'data-convert',
    category: 'data-text',
    featured: true,
    icon: 'ArrowLeftRight',
    name: { en: 'JSON / YAML / CSV / XML', id: 'Konversi JSON / YAML / CSV' },
    description: {
      en: 'Format, validate, and convert between JSON, YAML, TOML, CSV, and XML.',
      id: 'Rapikan, validasi, dan ubah format antara JSON, YAML, TOML, CSV, dan XML.',
    },
    keywords: ['json', 'yaml', 'toml', 'csv', 'xml', 'format', 'convert', 'rapikan json'],
    cliEquivalent: 'pixy data convert config.yaml --to json',
    component: lazy(() => import('../tools/DataConvertTool')),
  },
  {
    id: 'diagram-studio',
    category: 'image',
    featured: true,
    icon: 'GitFork',
    name: { en: 'Diagram Preview', id: 'Preview Diagram' },
    description: {
      en: 'Live Mermaid & Graphviz DOT editor with instant SVG/PNG export.',
      id: 'Editor live Mermaid & Graphviz DOT, langsung ekspor ke SVG atau PNG.',
    },
    keywords: ['mermaid', 'graphviz', 'dot', 'diagram', 'flowchart', 'sequence', 'bagan'],
    cliEquivalent: 'pixy diagram render architecture.mmd -f png',
    component: lazy(() => import('../tools/DiagramStudioTool')),
  },
  {
    id: 'favicon-gen',
    category: 'image',
    featured: true,
    icon: 'AppWindow',
    name: { en: 'Favicon Generator', id: 'Buat Favicon Website' },
    description: {
      en: 'Create multi-size .ico, Apple touch icon, PWA icons, and HTML tags.',
      id: 'Buat favicon.ico, ikon Apple & PWA, plus kode HTML-nya dalam 1 klik.',
    },
    keywords: ['favicon', 'ico', 'pwa', 'icon', 'website icon', 'ikon web'],
    cliEquivalent: 'pixy img favicon logo.png',
    component: lazy(() => import('../tools/FaviconGenTool')),
  },
  {
    id: 'quick-encode',
    category: 'dev-quick',
    featured: true,
    icon: 'KeyRound',
    name: { en: 'Encode, JWT, UUID & Hash', id: 'Base64, JWT, UUID & Hash' },
    description: {
      en: 'Base64, URL encode/decode, JWT inspector, UUID/password gen, SHA hashes.',
      id: 'Base64, encode URL, baca isi JWT, buat UUID/password acak, & hash SHA.',
    },
    keywords: ['base64', 'url', 'jwt', 'uuid', 'password', 'hash', 'sha256', 'decode', 'sandi'],
    component: lazy(() => import('../tools/QuickEncodeTool')),
  },

  // --- More Tools (13 additional tools) ---
  {
    id: 'image-inspect',
    category: 'image',
    featured: false,
    icon: 'ScanEye',
    name: { en: 'Image Info & Palette', id: 'Info Gambar & Palet Warna' },
    description: {
      en: 'Inspect dimensions, aspect ratio, and extract dominant colors.',
      id: 'Lihat ukuran, rasio, dan ambil palet warna dominan dari gambar.',
    },
    keywords: ['inspect', 'palette', 'dominant color', 'dimensions', 'palet warna'],
    cliEquivalent: 'pixy img inspect photo.png',
    component: lazy(() => import('../tools/ImageInspectTool')),
  },
  {
    id: 'image-diff',
    category: 'image',
    featured: false,
    icon: 'Columns2',
    name: { en: 'Visual Pixel Diff', id: 'Bandingkan 2 Gambar' },
    description: {
      en: 'Compare two screenshots pixel-by-pixel and highlight differences.',
      id: 'Bandingkan dua gambar/screenshot per piksel untuk lihat bedanya.',
    },
    keywords: ['pixel diff', 'compare image', 'screenshot diff', 'bandingkan gambar'],
    cliEquivalent: 'pixy img diff before.png after.png -o diff.png',
    component: lazy(() => import('../tools/ImageDiffTool')),
  },
  {
    id: 'svg-tools',
    category: 'image',
    featured: false,
    icon: 'Shapes',
    name: { en: 'SVG Optimize & Export PNG', id: 'Optimasi SVG & Export PNG' },
    description: {
      en: 'Shrink SVG markup with SVGO, flatten CSS vars, and export crisp PNG.',
      id: 'Perkecil ukuran file SVG, rapikan CSS var(), dan ubah ke PNG.',
    },
    keywords: ['svg', 'svgo', 'optimize', 'rasterize', 'vector'],
    cliEquivalent: 'pixy svg optimize icon.svg',
    component: lazy(() => import('../tools/SvgTools')),
  },
  {
    id: 'diff-checker',
    category: 'data-text',
    featured: false,
    icon: 'FileDiff',
    name: { en: 'Text & JSON Diff', id: 'Bandingkan Teks & JSON' },
    description: {
      en: 'Compare two texts line-by-line or diff two JSON structures.',
      id: 'Cari perbedaan antara dua teks baris demi baris atau dua data JSON.',
    },
    keywords: ['diff', 'compare', 'json diff', 'text diff', 'bandingkan teks'],
    cliEquivalent: 'pixy data diff a.json b.json',
    component: lazy(() => import('../tools/DiffCheckerTool')),
  },
  {
    id: 'json-query',
    category: 'data-text',
    featured: false,
    icon: 'SearchCode',
    name: { en: 'JSONPath & Schema Check', id: 'Filter JSONPath & Schema' },
    description: {
      en: 'Query JSON with JSONPath expressions or validate against JSON Schema.',
      id: 'Ambil data tertentu pakai JSONPath atau cek validitas JSON Schema.',
    },
    keywords: ['jsonpath', 'query', 'schema', 'validate', 'filter json'],
    cliEquivalent: 'pixy data query data.json "$.items[*].name"',
    component: lazy(() => import('../tools/JsonQueryTool')),
  },
  {
    id: 'text-utils',
    category: 'data-text',
    featured: false,
    icon: 'Type',
    name: { en: 'Word Counter & Case', id: 'Hitung Kata & Ubah Huruf' },
    description: {
      en: 'Count words/characters and convert text cases, slugs, or sort lines.',
      id: 'Hitung jumlah kata/karakter, ubah huruf besar-kecil, slug, & urutkan baris.',
    },
    keywords: ['word count', 'character', 'uppercase', 'camelCase', 'slug', 'hitung kata'],
    component: lazy(() => import('../tools/TextUtilsTool')),
  },
  {
    id: 'secret-redact',
    category: 'data-text',
    featured: false,
    icon: 'ShieldAlert',
    name: { en: 'Secret & API Key Redactor', id: 'Sensor API Key & Rahasia' },
    description: {
      en: 'Strip API keys, tokens, DB passwords, and PEM keys before sharing logs.',
      id: 'Otomatis sensor token, API key, dan password dari log atau .env sebelum dikirim.',
    },
    keywords: ['redact', 'secret', 'api key', 'token', 'env', 'sensor', 'aman'],
    cliEquivalent: 'pixy env redact .env',
    component: lazy(() => import('../tools/SecretRedactTool')),
  },
  {
    id: 'encoding-check',
    category: 'data-text',
    featured: false,
    icon: 'Binary',
    name: { en: 'Line Ending & Encoding', id: 'Cek CRLF/LF & Encoding' },
    description: {
      en: 'Detect UTF-8 BOM, CRLF vs LF line endings, and normalize text.',
      id: 'Deteksi BOM, beda baris Windows (CRLF) vs Linux (LF), dan normalkan teks.',
    },
    keywords: ['encoding', 'utf8', 'bom', 'crlf', 'lf', 'line ending'],
    cliEquivalent: 'pixy text encoding file.txt --eol lf',
    component: lazy(() => import('../tools/EncodingCheckTool')),
  },
  {
    id: 'md-html',
    category: 'pdf-docs',
    featured: false,
    icon: 'FileCode2',
    name: { en: 'HTML ↔ Markdown', id: 'HTML ↔ Markdown' },
    description: {
      en: 'Convert HTML to clean GFM Markdown, or Markdown to HTML with a preview.',
      id: 'Ubah kode HTML jadi Markdown rapi, atau Markdown jadi HTML lengkap dengan pratinjau.',
    },
    keywords: ['markdown', 'html', 'turndown', 'convert', 'gfm'],
    cliEquivalent: 'pixy doc md-convert page.html',
    component: lazy(() => import('../tools/MdHtmlTool')),
  },
  {
    id: 'doc-extract',
    category: 'pdf-docs',
    featured: false,
    icon: 'FileSpreadsheet',
    name: { en: 'DOCX / XLSX / PDF Extract', id: 'Ekstrak Isi DOCX / XLSX / PDF' },
    description: {
      en: 'Extract Markdown from DOCX, tables/CSV/JSON from XLSX, or text from PDF.',
      id: 'Ambil teks dari PDF, ubah Word (.docx) ke Markdown, atau Excel (.xlsx) ke CSV/JSON.',
    },
    keywords: ['docx', 'xlsx', 'excel', 'word', 'pdf extract', 'ekstrak'],
    cliEquivalent: 'pixy doc office-extract report.docx',
    component: lazy(() => import('../tools/DocExtractTool')),
  },
  {
    id: 'archive-tools',
    category: 'pdf-docs',
    featured: false,
    icon: 'Archive',
    name: { en: 'ZIP & TAR.GZ Archive', id: 'Buka & Buat ZIP / TAR.GZ' },
    description: {
      en: 'Inspect and extract .zip/.tar.gz contents or pack files into an archive.',
      id: 'Lihat & ambil isi file .zip / .tar.gz, atau gabung file jadi arsip baru.',
    },
    keywords: ['zip', 'tar', 'targz', 'archive', 'extract', 'compress', 'arsip'],
    cliEquivalent: 'pixy net archive create out.zip file1 file2',
    component: lazy(() => import('../tools/ArchiveTools')),
  },
  {
    id: 'cron-explainer',
    category: 'time',
    featured: false,
    icon: 'CalendarClock',
    name: { en: 'Cron Schedule Explainer', id: 'Baca Jadwal Cron' },
    description: {
      en: 'Translate 5-field cron expressions to plain English and preview next runs.',
      id: 'Terjemahkan ekspresi cron jadi kalimat jelas dan lihat jadwal jalan berikutnya.',
    },
    keywords: ['cron', 'schedule', 'crontab', 'jadwal'],
    cliEquivalent: 'pixy crypto cron "0 9 * * 1-5"',
    component: lazy(() => import('../tools/CronExplainerTool')),
  },
  {
    id: 'timestamp-conv',
    category: 'time',
    featured: false,
    icon: 'Clock',
    name: { en: 'Unix Timestamp & Timezone', id: 'Konversi Timestamp & Zona Waktu' },
    description: {
      en: 'Convert Unix seconds/ms to ISO 8601 and compare world timezones.',
      id: 'Ubah Unix timestamp ke tanggal lokal, ISO, WIB, UTC, dan zona waktu lain.',
    },
    keywords: ['unix', 'timestamp', 'epoch', 'timezone', 'wib', 'utc', 'waktu'],
    component: lazy(() => import('../tools/TimestampTool')),
  },
];

export const CLI_ONLY_TOOLS: CliOnlyTool[] = [
  {
    id: 'cli-mcp',
    name: { en: 'Progressive MCP Server', id: 'Server MCP untuk AI Agent' },
    description: {
      en: 'Expose 38+ Pixy tools over stdio JSON-RPC 2.0 to Claude Code, Cursor, Antigravity, and Codex.',
      id: 'Jalankan 38+ tool Pixy lewat MCP untuk Claude Code, Cursor, Antigravity, dan Codex.',
    },
    command: 'pixy mcp',
    whyCli: { en: 'Runs local stdio server', id: 'Butuh proses stdio lokal' },
  },
  {
    id: 'cli-video',
    name: { en: 'Video & GIF (FFmpeg)', id: 'Video & GIF (FFmpeg)' },
    description: {
      en: 'Probe, trim, compress, extract frames, contact sheets, and convert video to GIF/WebP.',
      id: 'Potong, kompres, ambil frame, dan ubah video jadi GIF/WebP pakai FFmpeg.',
    },
    command: 'pixy media video demo.mp4 --to gif -o demo.gif',
    whyCli: { en: 'Requires FFmpeg pack', id: 'Butuh paket FFmpeg lokal' },
  },
  {
    id: 'cli-ocr',
    name: { en: 'Offline OCR (Tesseract)', id: 'OCR Offline (Tesseract)' },
    description: {
      en: 'Extract text from screenshots and scanned images offline.',
      id: 'Ambil teks dari gambar atau screenshot secara offline.',
    },
    command: 'pixy media ocr receipt.png',
    whyCli: { en: 'Requires Tesseract pack', id: 'Butuh paket Tesseract lokal' },
  },
  {
    id: 'cli-pdf-render',
    name: { en: 'PDF Page Renderer', id: 'Render Halaman PDF ke Gambar' },
    description: {
      en: 'Render PDF pages to high-DPI PNGs for inspection.',
      id: 'Ubah tiap halaman PDF jadi gambar PNG resolusi tinggi.',
    },
    command: 'pixy doc pdf-render slides.pdf -o ./pages',
    whyCli: { en: 'Requires pdf-render pack', id: 'Butuh paket pdf-render lokal' },
  },
  {
    id: 'cli-port',
    name: { en: 'Port & Readiness Tools', id: 'Cek Port & Wait-For' },
    description: {
      en: 'Find free ports, inspect/kill PIDs holding a port, and poll TCP/HTTP/file readiness.',
      id: 'Cari port kosong, cek/matikan proses di port tertentu, dan tunggu service siap.',
    },
    command: 'pixy net port 3000',
    whyCli: { en: 'Requires OS networking', id: 'Butuh akses jaringan OS' },
  },
];

export function getToolById(id: string): ToolDef | undefined {
  return TOOLS.find((t) => t.id === id);
}
