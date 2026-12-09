// Throwaway script an agent writes when no toolkit exists.
// Usage: node compress-image.mjs <in> <out> [quality]
import sharp from 'sharp';

const [input, output, quality = '60'] = process.argv.slice(2);
if (!input || !output) {
  console.error('usage: compress-image.mjs <in> <out> [quality]');
  process.exit(1);
}
await sharp(input).webp({ quality: Number(quality) }).toFile(output);
console.log(`wrote ${output}`);
