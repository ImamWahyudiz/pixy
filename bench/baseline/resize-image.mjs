// Throwaway script an agent writes when no toolkit exists.
// Usage: node resize-image.mjs <in> <out> [width]
import sharp from 'sharp';

const [input, output, width = '512'] = process.argv.slice(2);
if (!input || !output) {
  console.error('usage: resize-image.mjs <in> <out> [width]');
  process.exit(1);
}
await sharp(input).resize({ width: Number(width) }).png().toFile(output);
console.log(`wrote ${output}`);
