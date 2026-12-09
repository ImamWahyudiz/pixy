// 10 real tasks. Each has a pixy path (registry command) and a baseline path
// (the throwaway script an agent must author and run instead).
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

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
    async verify(dir, { profile, steps }) {
      const text = profile === 'pixy' ? steps[steps.length - 1].stdout : await read(dir, 'out/active-names.json');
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
];

export const TASK_IDS = tasks.map((task) => task.id);
