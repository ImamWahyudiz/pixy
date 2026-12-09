// Throwaway script an agent writes for a multi-artifact task: optimize, resize
// into a favicon set, write a web manifest and zip the result.
// Usage: node favicon-bundle.mjs <logo.svg> <outDir> <bundle.zip>
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { optimize } from 'svgo';
import { zipSync } from 'fflate';

const [input, outDir, zipPath] = process.argv.slice(2);
if (!input || !outDir || !zipPath) {
  console.error('usage: favicon-bundle.mjs <logo.svg> <outDir> <bundle.zip>');
  process.exit(1);
}

const optimized = optimize(await readFile(input, 'utf8'), { path: input, multipass: true });
const svg = Buffer.from('data' in optimized ? optimized.data : String(optimized));
await mkdir(outDir, { recursive: true });

const icons = [
  { file: 'favicon-16x16.png', size: 16 },
  { file: 'favicon-32x32.png', size: 32 },
  { file: 'apple-touch-icon.png', size: 180 },
  { file: 'icon-192.png', size: 192 },
  { file: 'icon-512.png', size: 512 },
];
for (const icon of icons) {
  await sharp(svg, { density: 384 }).resize(icon.size, icon.size).png().toFile(path.join(outDir, icon.file));
}

const manifest = {
  name: 'Pixy',
  short_name: 'Pixy',
  icons: [
    { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
  ],
  theme_color: '#0ea5e9',
  background_color: '#ffffff',
  display: 'standalone',
};
await writeFile(path.join(outDir, 'site.webmanifest'), JSON.stringify(manifest, null, 2) + '\n');

const entries = {};
for (const name of await readdir(outDir)) entries[name] = new Uint8Array(await readFile(path.join(outDir, name)));
await writeFile(zipPath, zipSync(entries));
console.log(`wrote ${zipPath}`);
