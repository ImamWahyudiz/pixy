// Throwaway script an agent writes when no toolkit exists.
// Usage: node render-svg.mjs <in> <out> [width]
import sharp from 'sharp';

const [input, output, width = '256'] = process.argv.slice(2);
if (!input || !output) {
  console.error('usage: render-svg.mjs <in> <out> [width]');
  process.exit(1);
}
await sharp(input, { density: 192 }).resize({ width: Number(width) }).png().toFile(output);
console.log(`wrote ${output}`);
