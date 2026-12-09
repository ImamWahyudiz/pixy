// 10 real tasks. Each has a pixy path (registry command) and a baseline path
// (the throwaway script an agent must author and run instead).
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { unzipSync } from 'fflate';

const read = (dir, rel) => fs.readFile(path.join(dir, rel), 'utf8');
const stat = (dir, rel) => fs.stat(path.join(dir, rel));
const meta = async (dir, rel) => sharp(path.join(dir, rel)).metadata();
const kb = (bytes) => `${(bytes / 1024).toFixed(1)} kB`;
const containsAll = (text, needles) => needles.every((needle) => text.includes(needle));

/** @type {Array<{id:string,title:string,prompt:string,pixy:object,baseline:object,verify:Function}>} */
export const tasks = [
  {
    id: 'image-compress',
    title: 'Compress a 1920x1280 PNG for upload',
    prompt: 'Compress photo.png to WebP at quality 60 into out/photo.webp and report how much smaller it got.',
    pixy: { tool: 'img.compress', steps: [['img', 'compress', 'photo.png', '-f', 'webp', '-q', '60', '-o', 'out/photo.webp']] },
    baseline: {
      libs: ['sharp'],
      steps: [['bench/baseline/compress-image.mjs', 'photo.png', 'out/photo.webp', '60']],
    },
    async verify(dir) {
      const input = await stat(dir, 'photo.png');
      const output = await stat(dir, 'out/photo.webp');
      const info = await meta(dir, 'out/photo.webp');
      const ok = info.format === 'webp' && output.size > 0;
      return { ok, detail: `${info.format} ${kb(output.size)} vs ${kb(input.size)} PNG` };
    },
  },
  {
    id: 'image-resize',
    title: 'Resize a photo to 512px wide',
    prompt: 'Resize photo.png to 512px wide (keep aspect ratio) and save as out/photo-512.png.',
    pixy: { tool: 'img.transform', steps: [['img', 'transform', 'photo.png', '--width', '512', '-f', 'png', '-o', 'out/photo-512.png']] },
    baseline: {
      libs: ['sharp'],
      steps: [['bench/baseline/resize-image.mjs', 'photo.png', 'out/photo-512.png', '512']],
    },
    async verify(dir) {
      const info = await meta(dir, 'out/photo-512.png');
      return { ok: info.width === 512 && info.format === 'png', detail: `${info.format} ${info.width}x${info.height}` };
    },
  },
  {
    id: 'svg-optimize',
    title: 'Minify an exported SVG',
    prompt: 'Minify logo.svg (remove metadata, comments, unused defs) into out/logo.min.svg and report the byte saving.',
    pixy: { tool: 'svg.optimize', steps: [['svg', 'optimize', 'logo.svg', '-o', 'out/logo.min.svg']] },
    baseline: {
      libs: ['svgo'],
      steps: [['bench/baseline/optimize-svg.mjs', 'logo.svg', 'out/logo.min.svg']],
    },
    async verify(dir) {
      const input = await stat(dir, 'logo.svg');
      const output = await stat(dir, 'out/logo.min.svg');
      const text = await read(dir, 'out/logo.min.svg');
      return {
        ok: output.size < input.size && text.includes('<svg') && !text.includes('<metadata'),
        detail: `${kb(output.size)} vs ${kb(input.size)}`,
      };
    },
  },
  {
    id: 'svg-render',
    title: 'Rasterize an SVG logo at 256px',
    prompt: 'Render logo.svg to out/logo.png at 256px wide.',
    pixy: { tool: 'svg.render', steps: [['svg', 'render', 'logo.svg', '--width', '256', '-f', 'png', '-o', 'out/logo.png']] },
    baseline: {
      libs: ['sharp'],
      steps: [['bench/baseline/render-svg.mjs', 'logo.svg', 'out/logo.png', '256']],
    },
    async verify(dir) {
      const info = await meta(dir, 'out/logo.png');
      return { ok: info.format === 'png' && info.width === 256 && info.height === 256, detail: `${info.format} ${info.width}x${info.height}` };
    },
  },
  {
    id: 'diagram-render',
    title: 'Render a Mermaid diagram to SVG',
    prompt: 'Render chart.mmd (Mermaid flowchart) to out/chart.svg without installing Chromium.',
    pixy: { tool: 'diagram.render', steps: [['diagram', 'render', 'chart.mmd', '-f', 'svg', '-o', 'out/chart.svg']] },
    baseline: {
      libs: ['beautiful-mermaid'],
      steps: [['bench/baseline/render-diagram.mjs', 'chart.mmd', 'out/chart.svg']],
    },
    async verify(dir) {
      const text = await read(dir, 'out/chart.svg');
      return { ok: text.includes('<svg') && text.length > 500, detail: `${kb(Buffer.byteLength(text))} svg` };
    },
  },
  {
    id: 'pdf-extract',
    title: 'Extract text from a PDF report',
    prompt: 'Extract the text of report.pdf into out/report.txt and confirm the revenue line is present.',
    pixy: { tool: 'doc.pdf-extract', steps: [['doc', 'pdf-extract', 'report.pdf', '-o', 'out/report.txt']] },
    baseline: {
      libs: ['unpdf'],
      steps: [['bench/baseline/extract-pdf.mjs', 'report.pdf', 'out/report.txt']],
    },
    async verify(dir) {
      const text = await read(dir, 'out/report.txt');
      const ok = containsAll(text, ['Quarterly Revenue Report 2026', '1,234,567 USD']);
      return { ok, detail: `${text.length} chars` };
    },
  },
  {
    id: 'docx-extract',
    title: 'Turn a DOCX into Markdown',
    prompt: 'Convert notes.docx to out/notes.md, keeping the heading and the table content.',
    pixy: { tool: 'doc.office-extract', steps: [['doc', 'office-extract', 'notes.docx', '-f', 'markdown', '-o', 'out/notes.md']] },
    baseline: {
      libs: ['fflate'],
      steps: [['bench/baseline/extract-docx.mjs', 'notes.docx', 'out/notes.md']],
    },
    async verify(dir) {
      const text = await read(dir, 'out/notes.md');
      const ok = containsAll(text, ['Release Notes 2.0', 'Pixy now ships', 'data', '7']);
      return { ok, detail: `${text.length} chars` };
    },
  },
  {
    id: 'yaml-to-json',
    title: 'Convert a YAML config to JSON',
    prompt: 'Convert config.yaml to out/config.json and confirm service.port and features.ocr survived.',
    pixy: { tool: 'data.convert', steps: [['data', 'convert', 'config.yaml', '--to', 'json', '-o', 'out/config.json']] },
    baseline: {
      libs: ['yaml'],
      steps: [['bench/baseline/convert-yaml.mjs', 'config.yaml', 'out/config.json']],
    },
    async verify(dir) {
      const data = JSON.parse(await read(dir, 'out/config.json'));
      const ok = data?.service?.port === 8080 && data?.features?.ocr === false;
      return { ok, detail: `port=${data?.service?.port} ocr=${data?.features?.ocr}` };
    },
  },
  {
    id: 'json-query',
    title: 'Query active user names from JSON',
    prompt: 'List the names of all active users in users.json, in input order.',
    pixy: { tool: 'data.query', steps: [['data', 'query', 'users.json', '$.users[?@.active == true].name']] },
    baseline: {
      libs: [],
      steps: [['bench/baseline/query-json.mjs', 'users.json', 'out/active-names.json']],
    },
    async verify(dir, { toolkit, steps }) {
      const text = toolkit ? steps[steps.length - 1].stdout : await read(dir, 'out/active-names.json');
      const names = JSON.stringify(JSON.parse(text));
      const ok = containsAll(names, ['Ada', 'Linus', 'Margaret']) && !names.includes('Grace');
      return { ok, detail: names.slice(0, 80) };
    },
  },
  {
    id: 'env-redact',
    title: 'Redact secrets from a log file',
    prompt: 'Redact every secret in app.log into out/app.redacted.log: AWS key, OpenAI key, DB password and JWT. Keep the rest readable.',
    pixy: { tool: 'env.redact', steps: [['env', 'redact', 'app.log', '-o', 'out/app.redacted.log']] },
    baseline: {
      libs: [],
      steps: [['bench/baseline/redact-log.mjs', 'app.log', 'out/app.redacted.log']],
    },
    async verify(dir) {
      const text = await read(dir, 'out/app.redacted.log');
      const leaked = ['AKIAIOSFODNN7EXAMPLE', 'sk-proj-9f8a7b6c5d4e3f2a1b0c', 'hunter2', 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9'].filter((s) => text.includes(s));
      const keptContext = containsAll(text, ['service started', 'service ready on :8080']);
      return { ok: leaked.length === 0 && keptContext, detail: leaked.length ? `leaked: ${leaked.join(', ')}` : 'no secrets left' };
    },
  },
  {
    id: 'favicon-bundle',
    title: 'Favicon set, manifest and zip bundle',
    prompt: 'From logo.svg: optimize it, generate a favicon set (16/32/180/192/512) plus a web manifest for an app called "Pixy" with theme #0ea5e9, and zip the folder into out/bundle.zip.',
    pixy: {
      tools: ['svg.optimize', 'img.favicon', 'net.archive'],
      steps: [
        ['svg', 'optimize', 'logo.svg', '-o', 'out/logo.min.svg'],
        ['img', 'favicon', 'out/logo.min.svg', '-o', 'out/favicons', '--name', 'Pixy', '--theme-color', '#0ea5e9'],
        ['net', 'archive', 'create', 'out/bundle.zip', 'out/favicons'],
      ],
    },
    baseline: {
      libs: ['svgo', 'sharp', 'fflate'],
      steps: [['bench/baseline/favicon-bundle.mjs', 'logo.svg', 'out/favicons', 'out/bundle.zip']],
    },
    async verify(dir) {
      const iconDir = path.join(dir, 'out', 'favicons');
      const files = await fs.readdir(iconDir);
      const widths = new Set();
      for (const file of files.filter((name) => name.endsWith('.png'))) {
        widths.add((await sharp(path.join(iconDir, file)).metadata()).width);
      }
      const manifestFile = files.find((name) => name.endsWith('.webmanifest'));
      const manifest = manifestFile ? JSON.parse(await read(dir, path.join('out', 'favicons', manifestFile))) : null;
      const zip = unzipSync(new Uint8Array(await fs.readFile(path.join(dir, 'out', 'bundle.zip'))));
      const entries = Object.keys(zip);
      const sizesOk = [16, 32, 180, 192, 512].every((size) => widths.has(size));
      const ok = sizesOk && manifest?.name === 'Pixy' && entries.length >= 6;
      return { ok, detail: `pngs=${widths.size} manifest=${Boolean(manifest)} zip=${entries.length} entries` };
    },
  },
  {
    id: 'data-migrate',
    title: 'Config migration: convert, patch, query',
    prompt: 'Convert config.yaml to out/config.json, bump service.port to 9090 into out/config.next.json, show the difference, and list active user names from users.json.',
    pixy: {
      tools: ['data.convert', 'data.set', 'data.diff', 'data.query'],
      steps: [
        ['data', 'convert', 'config.yaml', '--to', 'json', '-o', 'out/config.json'],
        ['data', 'set', 'out/config.json', 'service.port', '9090', '-o', 'out/config.next.json'],
        ['data', 'diff', 'out/config.json', 'out/config.next.json', '--json'],
        ['data', 'query', 'users.json', '$.users[?@.active == true].name'],
      ],
    },
    baseline: {
      libs: ['yaml'],
      steps: [['bench/baseline/data-migrate.mjs', 'config.yaml', 'users.json', 'out']],
    },
    async verify(dir, { toolkit, steps }) {
      const next = JSON.parse(await read(dir, 'out/config.next.json'));
      const patchText = toolkit ? steps[2].stdout : await read(dir, 'out/patch.json');
      const patch = JSON.stringify(JSON.parse(patchText));
      const namesText = toolkit ? steps[3].stdout : await read(dir, 'out/active-names.json');
      const names = JSON.stringify(JSON.parse(namesText));
      const ok =
        next?.service?.port === 9090 &&
        patch.includes('/service/port') &&
        patch.includes('9090') &&
        containsAll(names, ['Ada', 'Linus', 'Margaret']) &&
        !names.includes('Grace');
      return { ok, detail: `port=${next?.service?.port} patch=${patch.length}B names=${names.length}B` };
    },
  },
  {
    id: 'review-pack',
    title: 'Cross-domain deliverable in one zip',
    prompt: 'Build out/review.zip containing: notes.docx as Markdown, chart.mmd rendered to PNG, and logo.svg rendered to a 256px PNG.',
    pixy: {
      tools: ['doc.office-extract', 'diagram.render', 'svg.render', 'net.archive'],
      steps: [
        ['doc', 'office-extract', 'notes.docx', '-f', 'markdown', '-o', 'out/bundle/notes.md'],
        ['diagram', 'render', 'chart.mmd', '-f', 'png', '-o', 'out/bundle/chart.png'],
        ['svg', 'render', 'logo.svg', '--width', '256', '-f', 'png', '-o', 'out/bundle/logo.png'],
        ['net', 'archive', 'create', 'out/review.zip', 'out/bundle'],
      ],
    },
    baseline: {
      libs: ['fflate', 'beautiful-mermaid', 'sharp'],
      steps: [['bench/baseline/review-pack.mjs', 'notes.docx', 'chart.mmd', 'logo.svg', 'out/bundle', 'out/review.zip']],
    },
    async verify(dir) {
      const zip = unzipSync(new Uint8Array(await fs.readFile(path.join(dir, 'out', 'review.zip'))));
      const entries = Object.keys(zip);
      const notes = await read(dir, 'out/bundle/notes.md');
      const logo = await sharp(path.join(dir, 'out', 'bundle', 'logo.png')).metadata();
      const ok =
        entries.length >= 3 &&
        entries.some((name) => name.endsWith('notes.md')) &&
        notes.includes('Release Notes 2.0') &&
        logo.format === 'png' &&
        logo.width === 256;
      return { ok, detail: `zip=${entries.length} entries, logo=${logo.width}px` };
    },
  },
];

export const TASK_IDS = tasks.map((task) => task.id);
