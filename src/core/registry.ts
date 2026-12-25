import type { ToolDefinition, ToolRegistryLike } from './types.js';

const STOP_WORDS = new Set(['a', 'an', 'the', 'to', 'into', 'from', 'of', 'in', 'for', 'my', 'and', 'or', 'with', 'file', 'files', 'tool']);

// Words people use for something the registry calls by another name
const SYNONYMS = new Map<string, string[]>(Object.entries({
  photo: ['image'],
  picture: ['image'],
  screenshot: ['image'],
  jpg: ['jpeg', 'image'],
  icon: ['favicon'],
  shrink: ['compress', 'optimize'],
  smaller: ['compress', 'optimize'],
  minify: ['optimize', 'compact'],
  scale: ['resize'],
  combine: ['stitch', 'merge'],
  join: ['stitch', 'merge'],
  compare: ['diff'],
  mask: ['redact'],
  hide: ['redact'],
  censor: ['redact'],
  secret: ['redact'],
  password: ['redact'],
  zip: ['archive'],
  unzip: ['archive'],
  excel: ['xlsx'],
  spreadsheet: ['xlsx'],
  word: ['docx'],
  powerpoint: ['pptx', 'office'],
  markdown: ['md'],
  flowchart: ['mermaid', 'diagram'],
  schedule: ['cron'],
  contrast: ['wcag'],
  movie: ['video'],
  bibliography: ['bibtex', 'bib'],
  citation: ['bibtex', 'bib'],
}));

/**
 * Ranks tools by the words of the query, in any order. Tools that match every word win; when none
 * does, tools that match some of the words are returned.
 */
function searchTools(tools: ToolDefinition[], query: string): ToolDefinition[] {
  const words = query.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !STOP_WORDS.has(w));
  if (words.length === 0) return tools.filter((t) => t.id.includes(query.toLowerCase().trim()));

  const ranked = tools.map((tool) => {
    const fields: [string, number][] = [
      [tool.id.toLowerCase(), 4],
      [tool.summary.toLowerCase(), 2],
      [tool.description.toLowerCase(), 1],
    ];
    const weigh = (term: string) => Math.max(...fields.map(([text, weight]) => (text.includes(term) ? weight : 0)));
    const examples = tool.examples.join(' ').toLowerCase();
    let matched = 0;
    // "csv to json" asks for a conversion without saying so
    let score = /\bto\b/i.test(query) ? weigh('convert') : 0;
    for (const word of words) {
      const stem = word.length > 3 ? word.replace(/(?<!s)s$/, '') : word;
      const best = Math.max(weigh(stem) * 2, ...(SYNONYMS.get(stem) ?? []).map(weigh));
      if (best > 0) matched++;
      score += best + (examples.includes(stem) ? 1 : 0);
    }
    return { tool, matched, score };
  });
  const most = Math.max(...ranked.map((r) => r.matched));
  if (most === 0) return [];
  return ranked
    .filter((r) => r.matched === most)
    .sort((a, b) => b.score - a.score)
    .map((r) => r.tool);
}

export class ToolRegistry implements ToolRegistryLike {
  private readonly tools = new Map<string, ToolDefinition>();

  register(def: ToolDefinition): this {
    if (this.tools.has(def.id)) {
      throw new Error(`Duplicate tool registration: ${def.id}`);
    }
    this.tools.set(def.id, def);
    return this;
  }

  get(id: string): ToolDefinition | undefined {
    return this.tools.get(id);
  }

  list(filter?: { domain?: string; search?: string }): ToolDefinition[] {
    let items = Array.from(this.tools.values());
    if (filter?.domain) {
      const dom = filter.domain.toLowerCase();
      items = items.filter((t) => t.domain.toLowerCase() === dom);
    }
    if (filter?.search) items = searchTools(items, filter.search);
    return items;
  }

  domains(): string[] {
    const seen = new Set<string>();
    for (const tool of this.tools.values()) {
      seen.add(tool.domain);
    }
    return Array.from(seen);
  }
}

export function createDefaultRegistry(): ToolRegistry {
  const registry = new ToolRegistry();

  // --- Meta Discovery Commands ---
  registry.register({
    id: 'meta.catalog',
    domain: 'meta',
    action: 'catalog',
    readOnly: true,
    summary: 'List all available Pixy tools with optional domain or keyword filter',
    description: 'Lists registered tools from the single Tool Registry so agents and humans can discover capabilities without guessing flags.',
    examples: ['pixy catalog', 'pixy catalog --domain img --json', 'pixy catalog --search favicon'],
    options: [
      { flags: '-d, --domain <name>', key: 'domain', description: 'Filter by domain (e.g. img, svg, meta)', type: 'string' },
      { flags: '-s, --search <term>', key: 'search', description: 'Filter by keyword in tool id or description', type: 'string' },
    ],
    inputSchema: {
      type: 'object',
      properties: {
        domain: { type: 'string', description: 'Optional domain filter' },
        search: { type: 'string', description: 'Optional keyword filter' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/meta/catalog.js')).handler,
  });

  registry.register({
    id: 'meta.describe',
    domain: 'meta',
    action: 'describe',
    readOnly: true,
    summary: 'Show full JSON schema, options, and examples for a specific tool',
    description: 'Inspects a tool definition by id (e.g. img.diff) or domain.action.',
    examples: ['pixy describe img.diff', 'pixy describe svg.optimize --json'],
    args: [{ name: 'toolId', description: 'Tool identifier (e.g. img.compress)', required: true, type: 'string' }],
    inputSchema: {
      type: 'object',
      required: ['toolId'],
      properties: {
        toolId: { type: 'string', description: 'Tool identifier (e.g. img.diff)' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/meta/describe.js')).handler,
  });

  registry.register({
    id: 'meta.agent-docs',
    domain: 'meta',
    action: 'agent-docs',
    readOnly: true,
    summary: 'Print a concise AGENTS.md snippet documenting Pixy CLI usage for AI agents',
    description: 'Outputs ready-to-paste documentation covering discovery, JSON envelope contract, exit codes, and core commands.',
    examples: ['pixy agent-docs', 'pixy agent-docs --format json'],
    options: [
      { flags: '-f, --format <type>', key: 'format', description: 'Output format: markdown or json', type: 'string', defaultValue: 'markdown', choices: ['markdown', 'json'] },
    ],
    inputSchema: {
      type: 'object',
      properties: {
        format: { type: 'string', enum: ['markdown', 'json'], default: 'markdown' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/meta/agent-docs.js')).handler,
  });

  // --- Image Domain ---
  registry.register({
    id: 'img.compress',
    domain: 'img',
    action: 'compress',
    summary: 'Compress static images (WebP/AVIF/JPG/PNG) and animated GIFs locally',
    description: 'Compresses a single image or directory of images. Static images default to WebP; animated GIFs stay animated GIFs with palette and inter-frame optimization.',
    examples: [
      'pixy img compress photo.png -q 80',
      'pixy img compress ./assets -f avif -q 75',
      'pixy img compress anim.gif -q 80 -c 128',
      'pixy photo.jpg -q 80',
    ],
    args: [{ name: 'inputPath', description: 'Image file or directory path', required: true, type: 'path' }],
    options: [
      { flags: '-q, --quality <number>', key: 'quality', description: 'Compression quality (1-100)', type: 'number', defaultValue: 80 },
      { flags: '-c, --colors <number>', key: 'colors', description: 'Palette colors for GIF compression (2-256)', type: 'number' },
      { flags: '-f, --format <type>', key: 'format', description: 'Output format: webp, avif, or original (default: the -o extension, else webp)', type: 'string', choices: ['webp', 'avif', 'original'] },
      { flags: '-o, --output <path>', key: 'output', description: 'Output root directory or target file path', type: 'string' },
    ],
    inputSchema: {
      type: 'object',
      required: ['inputPath'],
      properties: {
        inputPath: { type: 'string' },
        quality: { type: 'number', minimum: 1, maximum: 100, default: 80 },
        colors: { type: 'number', minimum: 2, maximum: 256 },
        format: { type: 'string', enum: ['webp', 'avif', 'original'], description: 'Default: the output extension, else webp' },
        output: { type: 'string' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/img/compress.js')).handler,
  });

  registry.register({
    id: 'img.transform',
    domain: 'img',
    action: 'transform',
    summary: 'Resize, crop, zoom-inspect, trim, pad, rotate, or strip EXIF metadata',
    description: 'Transforms static images using Sharp. Includes --zoom x,y,w,h to crop and upscale tiny UI regions for inspection.',
    examples: [
      'pixy img transform shot.png --zoom 100,200,300,150 --scale 2',
      'pixy img transform banner.jpg --width 1200 --height 630 --fit cover',
      'pixy img transform icon.png --trim --pad 16 --bg transparent',
    ],
    args: [{ name: 'inputPath', description: 'Input image file path', required: true, type: 'path' }],
    options: [
      { flags: '-w, --width <number>', key: 'width', description: 'Target width in pixels', type: 'number' },
      { flags: '--height <number>', key: 'height', description: 'Target height in pixels', type: 'number' },
      { flags: '--fit <mode>', key: 'fit', description: 'Resize fit: cover, contain, fill, inside, outside', type: 'string', defaultValue: 'inside', choices: ['cover', 'contain', 'fill', 'inside', 'outside'] },
      { flags: '--crop <x,y,w,h>', key: 'crop', description: 'Extract region x,y,width,height of the upright image', type: 'string' },
      { flags: '--zoom <x,y,w,h>', key: 'zoom', description: 'Crop region and upscale with Lanczos3 + mild sharpen', type: 'string' },
      { flags: '-s, --scale <number>', key: 'scale', description: 'Zoom upscale factor (1-4)', type: 'number', defaultValue: 2 },
      { flags: '--trim', key: 'trim', description: 'Trim uniform border pixels', type: 'boolean', defaultValue: false },
      { flags: '--pad <spec>', key: 'pad', description: 'Add padding: px or top,right,bottom,left', type: 'string' },
      { flags: '--bg <color>', key: 'bg', description: 'Background color for pad/contain/flatten (e.g. #ffffff, transparent)', type: 'string' },
      { flags: '--rotate <deg>', key: 'rotate', description: 'Rotate angle in degrees', type: 'number' },
      { flags: '--flip', key: 'flip', description: 'Flip vertically', type: 'boolean', defaultValue: false },
      { flags: '--flop', key: 'flop', description: 'Flip horizontally', type: 'boolean', defaultValue: false },
      { flags: '--keep-metadata', key: 'keepMetadata', description: 'Preserve EXIF/ICC metadata (stripped by default)', type: 'boolean', defaultValue: false },
      { flags: '-f, --format <type>', key: 'format', description: 'Output format: original, png, webp, jpeg, avif, gif (default: the -o extension, else original)', type: 'string', choices: ['original', 'png', 'webp', 'jpeg', 'avif', 'gif'] },
      { flags: '-q, --quality <number>', key: 'quality', description: 'Output quality (1-100)', type: 'number', defaultValue: 90 },
      { flags: '-o, --output <path>', key: 'output', description: 'Output file or directory path', type: 'string' },
    ],
    inputSchema: {
      type: 'object',
      required: ['inputPath'],
      properties: {
        inputPath: { type: 'string' },
        width: { type: 'number', minimum: 1 },
        height: { type: 'number', minimum: 1 },
        fit: { type: 'string', enum: ['cover', 'contain', 'fill', 'inside', 'outside'], default: 'inside' },
        crop: { type: 'string' },
        zoom: { type: 'string' },
        scale: { type: 'number', minimum: 1, maximum: 4, default: 2 },
        trim: { type: 'boolean', default: false },
        pad: { type: 'string' },
        bg: { type: 'string' },
        rotate: { type: 'number' },
        flip: { type: 'boolean', default: false },
        flop: { type: 'boolean', default: false },
        keepMetadata: { type: 'boolean', default: false },
        format: { type: 'string', enum: ['original', 'png', 'webp', 'jpeg', 'avif', 'gif'], description: 'Default: the output extension, else original' },
        quality: { type: 'number', minimum: 1, maximum: 100, default: 90 },
        output: { type: 'string' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/img/transform.js')).handler,
  });

  registry.register({
    id: 'img.inspect',
    domain: 'img',
    action: 'inspect',
    readOnly: true,
    summary: 'Inspect image dimensions, format, EXIF/ICC flags, and dominant color palette',
    description: 'Reads binary image headers via Sharp and computes top-N dominant palette swatches using Median-Cut quantization.',
    examples: ['pixy img inspect hero.png --json', 'pixy img inspect photo.jpg --colors 8'],
    args: [{ name: 'inputPath', description: 'Image file path', required: true, type: 'path' }],
    options: [
      { flags: '-c, --colors <number>', key: 'colors', description: 'Number of dominant palette colors (2-16)', type: 'number', defaultValue: 5 },
    ],
    inputSchema: {
      type: 'object',
      required: ['inputPath'],
      properties: {
        inputPath: { type: 'string' },
        colors: { type: 'number', minimum: 2, maximum: 16, default: 5 },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/img/inspect.js')).handler,
  });

  registry.register({
    id: 'img.diff',
    domain: 'img',
    action: 'diff',
    summary: 'Compute pixel-level visual diff, mismatch %, and highlight image',
    description: 'Compares two images using YIQ perceptual color distance and 3x3 anti-aliasing detection, producing deterministic mismatch metrics and a highlight PNG.',
    examples: [
      'pixy img diff before.png after.png --json',
      'pixy img diff a.png b.png -t 0.1 -o diff.png',
      'pixy img diff a.png b.png --resize --no-image',
    ],
    args: [
      { name: 'imageA', description: 'Baseline image path', required: true, type: 'path' },
      { name: 'imageB', description: 'Comparison image path', required: true, type: 'path' },
    ],
    options: [
      { flags: '-t, --threshold <number>', key: 'threshold', description: 'Matching threshold (0 to 1, smaller is stricter)', type: 'number', defaultValue: 0.1 },
      { flags: '--include-aa', key: 'includeAA', description: 'Count anti-aliased pixels as differences', type: 'boolean', defaultValue: false },
      { flags: '--resize', key: 'resize', description: 'Resize imageB to match imageA dimensions before diffing', type: 'boolean', defaultValue: false },
      { flags: '--no-image', key: 'noImage', description: 'Skip writing the diff highlight PNG', type: 'boolean', defaultValue: false },
      { flags: '-o, --output <path>', key: 'output', description: 'Output highlight PNG path', type: 'string' },
    ],
    inputSchema: {
      type: 'object',
      required: ['imageA', 'imageB'],
      properties: {
        imageA: { type: 'string' },
        imageB: { type: 'string' },
        threshold: { type: 'number', minimum: 0, maximum: 1, default: 0.1 },
        includeAA: { type: 'boolean', default: false },
        resize: { type: 'boolean', default: false },
        noImage: { type: 'boolean', default: false },
        output: { type: 'string' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/img/diff.js')).handler,
  });

  registry.register({
    id: 'img.favicon',
    domain: 'img',
    action: 'favicon',
    summary: 'Generate multi-size .ico, PWA PNG icons, site.webmanifest, and HTML link tags',
    description: 'Builds a complete web favicon bundle from a single source image without third-party websites.',
    examples: [
      'pixy img favicon logo.png -o ./public',
      'pixy img favicon logo.svg --name "My App" --theme-color "#0ea5e9" --json',
    ],
    args: [{ name: 'inputPath', description: 'Source logo/icon image path', required: true, type: 'path' }],
    options: [
      { flags: '-o, --output <dir>', key: 'output', description: 'Output directory (default: <inputDir>/pixy-out/img)', type: 'string' },
      { flags: '--name <appName>', key: 'name', description: 'App name for site.webmanifest', type: 'string', defaultValue: 'App' },
      { flags: '--theme-color <hex>', key: 'themeColor', description: 'Theme color for site.webmanifest', type: 'string', defaultValue: '#ffffff' },
      { flags: '--bg-color <hex>', key: 'bgColor', description: 'Background color for site.webmanifest', type: 'string', defaultValue: '#ffffff' },
    ],
    inputSchema: {
      type: 'object',
      required: ['inputPath'],
      properties: {
        inputPath: { type: 'string' },
        output: { type: 'string' },
        name: { type: 'string', default: 'App' },
        themeColor: { type: 'string', default: '#ffffff' },
        bgColor: { type: 'string', default: '#ffffff' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/img/favicon.js')).handler,
  });

  registry.register({
    id: 'img.stitch',
    domain: 'img',
    action: 'stitch',
    summary: 'Stitch multiple images horizontally, vertically, or into a labeled grid',
    description: 'Combines 2 or more images/screenshots into a single composite PNG/WebP/JPEG with optional gap, uniform tile resize, and labels.',
    examples: [
      'pixy img stitch before.png after.png --labels "Before,After" -o compare.png',
      'pixy img stitch s1.png s2.png s3.png s4.png --cols 2 --gap 12',
    ],
    args: [
      { name: 'inputs', description: 'Two or more input image file paths', required: true, type: 'path', variadic: true },
    ],
    options: [
      { flags: '--direction <mode>', key: 'direction', description: 'Layout direction: horizontal, vertical, or grid', type: 'string', defaultValue: 'horizontal', choices: ['horizontal', 'vertical', 'grid'] },
      { flags: '--cols <n>', key: 'cols', description: 'Number of columns (implies grid layout)', type: 'number' },
      { flags: '--gap <px>', key: 'gap', description: 'Spacing and outer padding in pixels', type: 'number', defaultValue: 8 },
      { flags: '--bg <color>', key: 'bg', description: 'Canvas background color', type: 'string', defaultValue: '#ffffff' },
      { flags: '-w, --width <px>', key: 'width', description: 'Uniform tile width in pixels', type: 'number' },
      { flags: '--height <px>', key: 'height', description: 'Uniform tile height in pixels', type: 'number' },
      { flags: '--labels <spec>', key: 'labels', description: 'Tile labels: "auto" (filenames) or comma-separated list', type: 'string' },
      { flags: '-f, --format <type>', key: 'format', description: 'Output format: png, webp, or jpeg (default: the -o extension, else png)', type: 'string', choices: ['png', 'webp', 'jpeg'] },
      { flags: '-q, --quality <number>', key: 'quality', description: 'Output quality (1-100)', type: 'number', defaultValue: 90 },
      { flags: '-o, --output <path>', key: 'output', description: 'Output image file path', type: 'string' },
    ],
    inputSchema: {
      type: 'object',
      required: ['inputs'],
      properties: {
        inputs: {
          oneOf: [
            { type: 'array', items: { type: 'string' }, minItems: 2 },
            { type: 'string' },
          ],
        },
        direction: { type: 'string', enum: ['horizontal', 'vertical', 'grid'], default: 'horizontal' },
        cols: { type: 'number', minimum: 1 },
        gap: { type: 'number', minimum: 0, default: 8 },
        bg: { type: 'string', default: '#ffffff' },
        width: { type: 'number', minimum: 1 },
        height: { type: 'number', minimum: 1 },
        labels: { type: 'string' },
        format: { type: 'string', enum: ['png', 'webp', 'jpeg'], description: 'Default: the output extension, else png' },
        quality: { type: 'number', minimum: 1, maximum: 100, default: 90 },
        output: { type: 'string' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/img/stitch.js')).handler,
  });

  registry.register({
    id: 'img.convert',
    domain: 'img',
    action: 'convert',
    summary: 'Convert images between jpg, jpeg, jfif, png, webp, avif, ico, tiff, and gif',
    description: 'Supports single file or directory batch conversion with alpha-flattening (--bg) and multi-size .ico packing.',
    examples: [
      'pixy img convert logo.png --to jpg --bg "#ffffff"',
      'pixy img convert icon.png --to ico --sizes 16,32,48,256',
      'pixy img convert ./assets --to webp -q 85',
    ],
    args: [{ name: 'inputPath', description: 'Image file or directory path', required: true, type: 'path' }],
    options: [
      { flags: '--to <format>', key: 'to', description: 'Target format: jpg, jpeg, jfif, png, webp, avif, ico, tiff, gif', type: 'string', required: true, choices: ['jpg', 'jpeg', 'jfif', 'png', 'webp', 'avif', 'ico', 'tiff', 'gif'] },
      { flags: '-q, --quality <number>', key: 'quality', description: 'Output quality (1-100)', type: 'number', defaultValue: 90 },
      { flags: '--bg <color>', key: 'bg', description: 'Background color when flattening alpha to jpg/jpeg/jfif', type: 'string', defaultValue: '#ffffff' },
      { flags: '--sizes <list>', key: 'sizes', description: 'Comma-separated icon sizes for --to ico (default: 16,32,48,256)', type: 'string', defaultValue: '16,32,48,256' },
      { flags: '-o, --output <path>', key: 'output', description: 'Output file or directory path', type: 'string' },
    ],
    inputSchema: {
      type: 'object',
      required: ['inputPath', 'to'],
      properties: {
        inputPath: { type: 'string' },
        to: { type: 'string', enum: ['jpg', 'jpeg', 'jfif', 'png', 'webp', 'avif', 'ico', 'tiff', 'gif'] },
        quality: { type: 'number', minimum: 1, maximum: 100, default: 90 },
        bg: { type: 'string', default: '#ffffff' },
        sizes: { type: 'string', default: '16,32,48,256' },
        output: { type: 'string' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/img/convert.js')).handler,
  });

  // --- SVG Domain ---
  registry.register({
    id: 'svg.render',
    domain: 'svg',
    action: 'render',
    summary: 'Rasterize an SVG file (or stdin) to PNG or WebP with CSS var/color-mix flattening',
    description: 'Resolves CSS custom properties, color-mix(), and strips external @import rules before rasterizing with Sharp so librsvg renders accurate colors.',
    examples: [
      'pixy svg render diagram.svg -o diagram.png',
      'cat icon.svg | pixy svg render - --width 512 -o icon.png',
    ],
    args: [{ name: 'inputPath', description: 'SVG file path or - for stdin', required: true, type: 'path' }],
    options: [
      { flags: '-w, --width <number>', key: 'width', description: 'Target width in pixels', type: 'number' },
      { flags: '--height <number>', key: 'height', description: 'Target height in pixels', type: 'number' },
      { flags: '--density <number>', key: 'density', description: 'Rasterization DPI', type: 'number', defaultValue: 144 },
      { flags: '--bg <color>', key: 'bg', description: 'Optional background color to flatten onto', type: 'string' },
      { flags: '--no-flatten', key: 'noFlatten', description: 'Skip CSS custom property / color-mix flattening', type: 'boolean', defaultValue: false },
      { flags: '-f, --format <type>', key: 'format', description: 'Output format: png or webp (default: the -o extension, else png)', type: 'string', choices: ['png', 'webp'] },
      { flags: '-o, --output <path>', key: 'output', description: 'Output file path', type: 'string' },
    ],
    inputSchema: {
      type: 'object',
      required: ['inputPath'],
      properties: {
        inputPath: { type: 'string' },
        width: { type: 'number', minimum: 1 },
        height: { type: 'number', minimum: 1 },
        density: { type: 'number', minimum: 1, default: 144 },
        bg: { type: 'string' },
        noFlatten: { type: 'boolean', default: false },
        format: { type: 'string', enum: ['png', 'webp'], description: 'Default: the output extension, else png' },
        output: { type: 'string' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/svg/render.js')).handler,
  });

  registry.register({
    id: 'svg.optimize',
    domain: 'svg',
    action: 'optimize',
    summary: 'Optimize and minify SVG files using SVGO v4 (preserving viewBox)',
    description: 'Removes redundant SVG metadata and optimizes paths using SVGO v4 preset-default while safely preserving viewBox.',
    examples: [
      'pixy svg optimize logo.svg -o logo.min.svg',
      'cat raw.svg | pixy svg optimize - -o -',
    ],
    args: [{ name: 'inputPath', description: 'SVG file path or - for stdin', required: true, type: 'path' }],
    options: [
      { flags: '-p, --precision <number>', key: 'precision', description: 'Float precision for path coordinates', type: 'number' },
      { flags: '--no-multipass', key: 'noMultipass', description: 'Run a single SVGO pass instead of multipass', type: 'boolean', defaultValue: false },
      { flags: '-o, --output <path>', key: 'output', description: 'Output SVG path or - for stdout', type: 'string' },
    ],
    inputSchema: {
      type: 'object',
      required: ['inputPath'],
      properties: {
        inputPath: { type: 'string' },
        precision: { type: 'number', minimum: 0, maximum: 10 },
        noMultipass: { type: 'boolean', default: false },
        output: { type: 'string' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/svg/optimize.js')).handler,
  });

  registry.register({
    id: 'svg.inspect',
    domain: 'svg',
    action: 'inspect',
    readOnly: true,
    summary: 'Inspect SVG viewBox, dimensions, element/path counts, and embedded scripts/images',
    description: 'Audits an SVG using saxes XML streaming parser without modifying the file.',
    examples: ['pixy svg inspect icon.svg --json'],
    args: [{ name: 'inputPath', description: 'SVG file path or - for stdin', required: true, type: 'path' }],
    inputSchema: {
      type: 'object',
      required: ['inputPath'],
      properties: {
        inputPath: { type: 'string' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/svg/inspect.js')).handler,
  });

  // --- Diagram Domain ---
  registry.register({
    id: 'diagram.render',
    domain: 'diagram',
    action: 'render',
    summary: 'Render Mermaid or Graphviz DOT diagrams to SVG, PNG, or WebP without Chromium',
    description: 'Auto-detects Mermaid (6 core types) or Graphviz DOT, validates syntax, and outputs SVG or flattened raster PNG/WebP.',
    examples: [
      'pixy diagram render flow.mmd -f png -o flow.png',
      'pixy diagram render graph.dot -t dot -f svg -o graph.svg',
      'cat flow.mmd | pixy diagram render - -f svg -o -',
    ],
    args: [{ name: 'inputPath', description: 'Diagram file path (.mmd, .dot) or - for stdin', required: true, type: 'path' }],
    options: [
      { flags: '-t, --type <mode>', key: 'type', description: 'Diagram type: auto, mermaid, or dot', type: 'string', defaultValue: 'auto', choices: ['auto', 'mermaid', 'dot'] },
      { flags: '-f, --format <type>', key: 'format', description: 'Output format: svg, png, or webp (default: the -o extension, else svg)', type: 'string', choices: ['svg', 'png', 'webp'] },
      { flags: '--theme <name>', key: 'theme', description: 'Mermaid theme name (e.g. github-dark, tokyo-night, zinc-light)', type: 'string' },
      { flags: '--engine <name>', key: 'engine', description: 'Graphviz layout engine: dot, neato, fdp, sfdp, circo, twopi', type: 'string', defaultValue: 'dot', choices: ['dot', 'neato', 'fdp', 'sfdp', 'circo', 'twopi'] },
      { flags: '--bg <color>', key: 'bg', description: 'Optional background color when rasterizing', type: 'string' },
      { flags: '--density <number>', key: 'density', description: 'Rasterization DPI', type: 'number', defaultValue: 144 },
      { flags: '-w, --width <number>', key: 'width', description: 'Target raster width in pixels', type: 'number' },
      { flags: '--height <number>', key: 'height', description: 'Target raster height in pixels', type: 'number' },
      { flags: '--no-validate', key: 'noValidate', description: 'Skip Mermaid pre-render syntax linting', type: 'boolean', defaultValue: false },
      { flags: '-o, --output <path>', key: 'output', description: 'Output file path or - for stdout (svg)', type: 'string' },
    ],
    inputSchema: {
      type: 'object',
      required: ['inputPath'],
      properties: {
        inputPath: { type: 'string' },
        type: { type: 'string', enum: ['auto', 'mermaid', 'dot'], default: 'auto' },
        format: { type: 'string', enum: ['svg', 'png', 'webp'], description: 'Default: the output extension, else svg' },
        theme: { type: 'string' },
        engine: { type: 'string', enum: ['dot', 'neato', 'fdp', 'sfdp', 'circo', 'twopi'], default: 'dot' },
        bg: { type: 'string' },
        density: { type: 'number', minimum: 1, default: 144 },
        width: { type: 'number', minimum: 1 },
        height: { type: 'number', minimum: 1 },
        noValidate: { type: 'boolean', default: false },
        output: { type: 'string' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/diagram/render.js')).handler,
  });

  registry.register({
    id: 'diagram.validate',
    domain: 'diagram',
    action: 'validate',
    readOnly: true,
    summary: 'Validate Mermaid or Graphviz DOT syntax with line numbers and hints',
    description: 'Lints Mermaid syntax (detecting unsupported diagram types with exit code 3) or validates Graphviz DOT via WASM.',
    examples: ['pixy diagram validate flow.mmd --json', 'pixy diagram validate graph.dot -t dot'],
    args: [{ name: 'inputPath', description: 'Diagram file path or - for stdin', required: true, type: 'path' }],
    options: [
      { flags: '-t, --type <mode>', key: 'type', description: 'Diagram type: auto, mermaid, or dot', type: 'string', defaultValue: 'auto', choices: ['auto', 'mermaid', 'dot'] },
    ],
    inputSchema: {
      type: 'object',
      required: ['inputPath'],
      properties: {
        inputPath: { type: 'string' },
        type: { type: 'string', enum: ['auto', 'mermaid', 'dot'], default: 'auto' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/diagram/validate.js')).handler,
  });

  // --- Text Domain ---
  registry.register({
    id: 'text.encoding',
    domain: 'text',
    action: 'encoding',
    summary: 'Detect and convert file encoding (UTF-8, UTF-16LE/BE, BOM, Windows-1252) and CRLF/LF',
    description: 'Solves Windows PowerShell UTF-16LE and mixed CRLF/LF issues cleanly.',
    examples: [
      'pixy text encoding file.txt --json',
      'pixy text encoding ps_out.txt --to utf8 --eol lf --in-place',
    ],
    args: [{ name: 'inputPath', description: 'Text file path or - for stdin', required: true, type: 'path' }],
    options: [
      { flags: '--to <encoding>', key: 'to', description: 'Target encoding: utf8, utf8-bom, utf16le, utf16be, windows-1252', type: 'string', choices: ['utf8', 'utf8-bom', 'utf16le', 'utf16be', 'windows-1252'] },
      { flags: '--eol <mode>', key: 'eol', description: 'Normalize line endings: lf or crlf', type: 'string', choices: ['lf', 'crlf'] },
      { flags: '--in-place', key: 'inPlace', description: 'Overwrite the input file in place', type: 'boolean', defaultValue: false },
      { flags: '-o, --output <path>', key: 'output', description: 'Output file path or - for stdout', type: 'string' },
    ],
    inputSchema: {
      type: 'object',
      required: ['inputPath'],
      properties: {
        inputPath: { type: 'string' },
        to: { type: 'string', enum: ['utf8', 'utf8-bom', 'utf16le', 'utf16be', 'windows-1252'] },
        eol: { type: 'string', enum: ['lf', 'crlf'] },
        inPlace: { type: 'boolean', default: false },
        output: { type: 'string' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/text/encoding.js')).handler,
  });

  // --- Env Domain ---
  registry.register({
    id: 'env.redact',
    domain: 'env',
    action: 'redact',
    summary: 'Redact passwords, API keys, JWTs, PEM keys, URL credentials, and high-entropy secrets from text/logs',
    description: 'Scans files or stdin for known token formats, credentials in URLs and Authorization headers, and values assigned to secret-looking names (PASSWORD=..., "apiKey": "..."). Review the result before sharing it: a secret with no known format and no telling name is not detected.',
    examples: ['pixy env redact server.log -o server.safe.log', 'cat .env | pixy env redact - --json'],
    args: [{ name: 'inputPath', description: 'File path or - for stdin', required: true, type: 'path' }],
    options: [
      { flags: '--replacement <str>', key: 'replacement', description: 'Replacement mask string', type: 'string', defaultValue: '[REDACTED]' },
      { flags: '--no-entropy', key: 'noEntropy', description: 'Disable generic Shannon entropy secret matching', type: 'boolean', defaultValue: false },
      { flags: '-o, --output <path>', key: 'output', description: 'Output file path or - for stdout', type: 'string' },
    ],
    inputSchema: {
      type: 'object',
      required: ['inputPath'],
      properties: {
        inputPath: { type: 'string' },
        replacement: { type: 'string', default: '[REDACTED]' },
        noEntropy: { type: 'boolean', default: false },
        output: { type: 'string' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/env/redact.js')).handler,
  });

  registry.register({
    id: 'env.check',
    domain: 'env',
    action: 'check',
    readOnly: true,
    summary: 'Validate .env keys against .env.example without ever printing secret values',
    description: 'Compares key presence and non-empty status between a .env file and a template (defaults to sibling .env.example). Secret values are never logged or returned.',
    examples: [
      'pixy env check .env --json',
      'pixy env check .env.local .env.example --strict',
    ],
    args: [
      { name: 'envPath', description: 'Path to .env file', required: true, type: 'path' },
      { name: 'examplePath', description: 'Optional template path (defaults to sibling .env.example)', required: false, type: 'path' },
    ],
    options: [
      { flags: '--strict', key: 'strict', description: 'Fail on empty or extra keys in addition to missing keys', type: 'boolean', defaultValue: false },
    ],
    inputSchema: {
      type: 'object',
      required: ['envPath'],
      properties: {
        envPath: { type: 'string' },
        examplePath: { type: 'string' },
        strict: { type: 'boolean', default: false },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/env/check.js')).handler,
  });

  // --- Net Domain ---
  registry.register({
    id: 'net.port',
    domain: 'net',
    action: 'port',
    openWorld: true,
    summary: 'Find a free port, inspect listening TCP port owners, or kill a stuck port process',
    description: 'Cross-platform port inspection and cleanup (uses fast netstat/tasklist on Windows, ss/lsof on Unix).',
    examples: [
      'pixy net port --free --json',
      'pixy net port 3000 --json',
      'pixy net port 3000 --kill',
    ],
    args: [{ name: 'port', description: 'Optional TCP port number to inspect or kill', required: false, type: 'string' }],
    options: [
      { flags: '--free', key: 'free', description: 'Find and return an available local TCP port', type: 'boolean', defaultValue: false },
      { flags: '--kill', key: 'kill', description: 'Terminate the process listening on <port>', type: 'boolean', defaultValue: false },
      { flags: '--force', key: 'force', description: 'Use SIGKILL on Unix when killing', type: 'boolean', defaultValue: false },
      { flags: '--tree', key: 'tree', description: 'Kill child process tree (/T on Windows)', type: 'boolean', defaultValue: false },
      { flags: '--host <host>', key: 'host', description: 'Host to bind when checking --free', type: 'string', defaultValue: '127.0.0.1' },
    ],
    inputSchema: {
      type: 'object',
      properties: {
        port: { oneOf: [{ type: 'string' }, { type: 'integer', minimum: 1, maximum: 65535 }] },
        free: { type: 'boolean', default: false },
        kill: { type: 'boolean', default: false },
        force: { type: 'boolean', default: false },
        tree: { type: 'boolean', default: false },
        host: { type: 'string', default: '127.0.0.1' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/net/port.js')).handler,
  });

  registry.register({
    id: 'net.wait-for',
    domain: 'net',
    action: 'wait-for',
    readOnly: true,
    openWorld: true,
    summary: 'Wait for a TCP port, HTTP 2xx endpoint, or file path to become ready',
    description: 'Replaces brittle sleep calls when starting local dev servers or background tasks.',
    examples: [
      'pixy net wait-for tcp://127.0.0.1:3000 --timeout 10000',
      'pixy net wait-for http://localhost:3000/health --status 200',
      'pixy net wait-for file:dist/index.js',
    ],
    args: [{ name: 'target', description: 'Target: tcp://host:port, http(s)://url, or file:path', required: true, type: 'string' }],
    options: [
      { flags: '--timeout <ms>', key: 'timeout', description: 'Maximum wait time in ms', type: 'number', defaultValue: 30000 },
      { flags: '--interval <ms>', key: 'interval', description: 'Polling interval in ms', type: 'number', defaultValue: 250 },
      { flags: '--status <code>', key: 'status', description: 'Expected HTTP status code', type: 'number' },
    ],
    inputSchema: {
      type: 'object',
      required: ['target'],
      properties: {
        target: { type: 'string' },
        timeout: { type: 'number', minimum: 1, default: 30000 },
        interval: { type: 'number', minimum: 10, default: 250 },
        status: { type: 'number' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/net/wait-for.js')).handler,
  });

  registry.register({
    id: 'net.archive',
    domain: 'net',
    action: 'archive',
    summary: 'Create, list, or extract .zip and .tar.gz archives safely with zip-slip protection',
    description: 'Consistent cross-platform archiving that rejects path traversal, symlinks, and zip-bombs.',
    examples: [
      'pixy net archive create bundle.zip ./dist',
      'pixy net archive list bundle.tar.gz --json',
      'pixy net archive extract bundle.zip -o ./unpacked',
    ],
    args: [
      { name: 'action', description: 'Action: list, create, or extract', required: true, type: 'string' },
      { name: 'archivePath', description: 'Archive file path (.zip, .tar.gz, .tgz)', required: true, type: 'path', allowNew: true },
      { name: 'targetPath', description: 'Source path (for create) or destination dir (for extract)', required: false, type: 'path', allowNew: true },
    ],
    options: [
      { flags: '-o, --output <path>', key: 'output', description: 'Destination directory for extract', type: 'string' },
      { flags: '--max-bytes <n>', key: 'maxBytes', description: 'Maximum extracted payload bytes', type: 'number', defaultValue: 524288000 },
    ],
    inputSchema: {
      type: 'object',
      required: ['action', 'archivePath'],
      properties: {
        action: { type: 'string', enum: ['list', 'create', 'extract'] },
        archivePath: { type: 'string' },
        targetPath: { type: 'string' },
        output: { type: 'string' },
        maxBytes: { type: 'number', minimum: 1, default: 524288000 },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/net/archive.js')).handler,
  });

  // --- Doc Domain ---
  registry.register({
    id: 'doc.pdf-info',
    domain: 'doc',
    action: 'pdf-info',
    readOnly: true,
    summary: 'Inspect PDF metadata, page count, outline, and scanned-vs-text page counts',
    description: 'Reads binary PDF structure using serverless PDF.js (unpdf) without Chromium.',
    examples: ['pixy doc pdf-info report.pdf --json'],
    args: [{ name: 'inputPath', description: 'PDF file path', required: true, type: 'path' }],
    inputSchema: {
      type: 'object',
      required: ['inputPath'],
      properties: { inputPath: { type: 'string' } },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/doc/pdf-info.js')).handler,
  });

  registry.register({
    id: 'doc.pdf-extract',
    domain: 'doc',
    action: 'pdf-extract',
    summary: 'Extract per-page text and embedded images from a PDF',
    description: 'Extracts text across selected pages and optionally exports embedded images as PNG/WebP via Sharp.',
    examples: [
      'pixy doc pdf-extract report.pdf --pages 1-3',
      'pixy doc pdf-extract report.pdf --images -o ./extracted',
    ],
    args: [{ name: 'inputPath', description: 'PDF file path', required: true, type: 'path' }],
    options: [
      { flags: '--pages <spec>', key: 'pages', description: '1-based page list/ranges (e.g. 1-3,5)', type: 'string' },
      { flags: '--images', key: 'images', description: 'Extract embedded PDF images', type: 'boolean', defaultValue: false },
      { flags: '--image-format <type>', key: 'imageFormat', description: 'Extracted image format: png or webp', type: 'string', defaultValue: 'png', choices: ['png', 'webp'] },
      { flags: '-o, --output <path>', key: 'output', description: 'Output text file, image directory, or - for stdout', type: 'string' },
    ],
    inputSchema: {
      type: 'object',
      required: ['inputPath'],
      properties: {
        inputPath: { type: 'string' },
        pages: { type: 'string' },
        images: { type: 'boolean', default: false },
        imageFormat: { type: 'string', enum: ['png', 'webp'], default: 'png' },
        output: { type: 'string' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/doc/pdf-extract.js')).handler,
  });

  registry.register({
    id: 'doc.pdf-render',
    domain: 'doc',
    action: 'pdf-render',
    summary: 'Render PDF pages to PNG or WebP images (requires pdf-render pack)',
    description: 'Renders PDF pages visually using the on-demand @hyzyla/pdfium pack and Sharp.',
    examples: ['pixy doc pdf-render slides.pdf --pages 1-2 -f png'],
    pack: 'pdf-render',
    args: [{ name: 'inputPath', description: 'PDF file path', required: true, type: 'path' }],
    options: [
      { flags: '--pages <spec>', key: 'pages', description: '1-based page list/ranges (e.g. 1-3,5)', type: 'string' },
      { flags: '-s, --scale <number>', key: 'scale', description: 'Render scale factor', type: 'number', defaultValue: 2 },
      { flags: '-f, --format <type>', key: 'format', description: 'Output format: png or webp', type: 'string', defaultValue: 'png', choices: ['png', 'webp'] },
      { flags: '-o, --output <dir>', key: 'output', description: 'Output directory', type: 'string' },
    ],
    inputSchema: {
      type: 'object',
      required: ['inputPath'],
      properties: {
        inputPath: { type: 'string' },
        pages: { type: 'string' },
        scale: { type: 'number', minimum: 0.1, default: 2 },
        format: { type: 'string', enum: ['png', 'webp'], default: 'png' },
        output: { type: 'string' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/doc/pdf-render.js')).handler,
  });

  registry.register({
    id: 'doc.pdf-pages',
    domain: 'doc',
    action: 'pdf-pages',
    summary: 'Merge multiple PDFs or split/extract specific pages into new PDFs',
    description: 'Manipulates PDF pages offline using pdf-lib without external binaries.',
    examples: [
      'pixy doc pdf-pages merge a.pdf b.pdf -o combined.pdf',
      'pixy doc pdf-pages split report.pdf --pages 1-3,5 -o excerpt.pdf',
      'pixy doc pdf-pages split report.pdf --each -o ./pages',
    ],
    args: [
      { name: 'action', description: 'Action: merge or split', required: true, type: 'string' },
      { name: 'inputs', description: 'Input PDF file path(s)', required: true, type: 'path', variadic: true },
    ],
    options: [
      { flags: '--pages <spec>', key: 'pages', description: '1-based page list/ranges for split (e.g. 1-3,5)', type: 'string' },
      { flags: '--each', key: 'each', description: 'Write one PDF per selected page into output directory', type: 'boolean', defaultValue: false },
      { flags: '-o, --output <path>', key: 'output', description: 'Output PDF file or directory (for --each)', type: 'string' },
    ],
    inputSchema: {
      type: 'object',
      required: ['action', 'inputs'],
      properties: {
        action: { type: 'string', enum: ['merge', 'split'] },
        inputs: {
          oneOf: [
            { type: 'array', items: { type: 'string' }, minItems: 1 },
            { type: 'string' },
          ],
        },
        pages: { type: 'string' },
        each: { type: 'boolean', default: false },
        output: { type: 'string' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/doc/pdf-pages.js')).handler,
  });

  registry.register({
    id: 'doc.office-extract',
    domain: 'doc',
    action: 'office-extract',
    summary: 'Extract .docx/.pptx to Markdown or .xlsx spreadsheets to JSON/CSV',
    description: 'Lightweight hybrid OOXML parser built on fflate and saxes (no heavy Office suites).',
    examples: [
      'pixy doc office-extract spec.docx --json',
      'pixy doc office-extract deck.pptx --json',
      'pixy doc office-extract budget.xlsx --sheet 1 -f csv -o budget.csv',
    ],
    args: [{ name: 'inputPath', description: 'Path to .docx, .xlsx, or .pptx file', required: true, type: 'path' }],
    options: [
      { flags: '--sheet <nameOrIndex>', key: 'sheet', description: 'Sheet name or 1-based index for .xlsx', type: 'string' },
      { flags: '-f, --format <type>', key: 'format', description: 'Output format: auto, markdown, json, csv', type: 'string', defaultValue: 'auto', choices: ['auto', 'markdown', 'json', 'csv'] },
      { flags: '-o, --output <path>', key: 'output', description: 'Output file path or - for stdout', type: 'string' },
    ],
    inputSchema: {
      type: 'object',
      required: ['inputPath'],
      properties: {
        inputPath: { type: 'string' },
        sheet: { type: 'string' },
        format: { type: 'string', enum: ['auto', 'markdown', 'json', 'csv'], default: 'auto' },
        output: { type: 'string' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/doc/office-extract.js')).handler,
  });

  registry.register({
    id: 'doc.md-convert',
    domain: 'doc',
    action: 'md-convert',
    summary: 'Convert HTML to clean GFM Markdown (main/article extraction & boilerplate stripping)',
    description: 'Extracts main/article HTML content and converts tables, code blocks, and lists with Turndown GFM.',
    examples: [
      'pixy doc md-convert page.html -o page.md',
      'cat page.html | pixy doc md-convert - -o -',
    ],
    args: [{ name: 'inputPath', description: 'HTML file path or - for stdin', required: true, type: 'path' }],
    options: [
      { flags: '--full-page', key: 'fullPage', description: 'Convert the entire HTML body instead of extracting <article>/<main>', type: 'boolean', defaultValue: false },
      { flags: '-o, --output <path>', key: 'output', description: 'Output Markdown path or - for stdout', type: 'string' },
    ],
    inputSchema: {
      type: 'object',
      required: ['inputPath'],
      properties: {
        inputPath: { type: 'string' },
        fullPage: { type: 'boolean', default: false },
        output: { type: 'string' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/doc/md-convert.js')).handler,
  });

  registry.register({
    id: 'doc.convert',
    domain: 'doc',
    action: 'convert',
    summary: 'Convert Markdown, HTML, DOCX, or PDF documents to DOCX or PDF offline',
    description: 'Generates clean DOCX (OOXML) or A4 PDF documents from Markdown, HTML, DOCX, or PDF without Chromium or Pandoc.',
    examples: [
      'pixy doc convert notes.md --to docx -o notes.docx',
      'pixy doc convert notes.md --to pdf -o notes.pdf',
      'pixy doc convert spec.docx --to pdf',
    ],
    args: [{ name: 'inputPath', description: 'Input file path (.md, .html, .docx, .pdf)', required: true, type: 'path' }],
    options: [
      { flags: '--to <format>', key: 'to', description: 'Target format: docx or pdf', type: 'string', required: true, choices: ['docx', 'pdf'] },
      { flags: '--title <text>', key: 'title', description: 'Optional document title', type: 'string' },
      { flags: '-o, --output <path>', key: 'output', description: 'Output file path', type: 'string' },
    ],
    inputSchema: {
      type: 'object',
      required: ['inputPath', 'to'],
      properties: {
        inputPath: { type: 'string' },
        to: { type: 'string', enum: ['docx', 'pdf'] },
        title: { type: 'string' },
        output: { type: 'string' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/doc/convert.js')).handler,
  });

  registry.register({
    id: 'doc.xlsx-create',
    domain: 'doc',
    action: 'xlsx-create',
    summary: 'Create an XLSX spreadsheet from one or more CSV, TSV, or JSON files',
    description: 'Pure-TS OOXML generator with bold styled headers, frozen header row, auto-filter, auto column widths, and multi-sheet support.',
    examples: [
      'pixy doc xlsx-create screening.csv -o screening.xlsx',
      'pixy doc xlsx-create studies.csv notes.csv -o slr.xlsx',
      'pixy doc xlsx-create data.json --sheet-name Results -o results.xlsx',
    ],
    args: [{ name: 'inputs', description: 'One or more .csv, .tsv, or .json file paths', required: true, type: 'path', variadic: true }],
    options: [
      { flags: '--sheet-name <name>', key: 'sheetName', description: 'Sheet name override (single-file mode)', type: 'string' },
      { flags: '--delimiter <char>', key: 'delimiter', description: 'CSV delimiter: one character or "tab" (default: detected)', type: 'string' },
      { flags: '--no-freeze', key: 'noFreeze', description: 'Disable freezing the top header row', type: 'boolean', defaultValue: false },
      { flags: '--no-filter', key: 'noFilter', description: 'Disable Excel auto-filter on the header row', type: 'boolean', defaultValue: false },
      { flags: '-o, --output <path>', key: 'output', description: 'Output .xlsx file path', type: 'string' },
    ],
    inputSchema: {
      type: 'object',
      required: ['inputs'],
      properties: {
        inputs: {
          oneOf: [
            { type: 'array', items: { type: 'string' }, minItems: 1 },
            { type: 'string' },
          ],
        },
        sheetName: { type: 'string' },
        delimiter: { type: 'string', description: 'One character or "tab". Default: detected' },
        noFreeze: { type: 'boolean', default: false },
        noFilter: { type: 'boolean', default: false },
        output: { type: 'string' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/doc/xlsx-create.js')).handler,
  });

  registry.register({
    id: 'doc.bib',
    domain: 'doc',
    action: 'bib',
    summary: 'Convert BibTeX (.bib) and RIS (.ris) files to CSV or JSON with DOI deduplication',
    description: 'Merges one or more bibliography exports (Scopus, IEEE, ACM, ScienceDirect), normalizes fields, and deduplicates by DOI.',
    examples: [
      'pixy doc bib scopus.bib ieee.ris -o merged.csv',
      'pixy doc bib refs.bib --dedupe doi-title -f json',
    ],
    args: [{ name: 'inputs', description: 'One or more .bib or .ris file paths', required: true, type: 'path', variadic: true }],
    options: [
      { flags: '-f, --format <type>', key: 'format', description: 'Output format: csv or json', type: 'string', defaultValue: 'csv', choices: ['csv', 'json'] },
      { flags: '--dedupe <mode>', key: 'dedupe', description: 'Deduplication mode: doi, doi-title, or none', type: 'string', defaultValue: 'doi', choices: ['doi', 'doi-title', 'none'] },
      { flags: '--delimiter <char>', key: 'delimiter', description: 'CSV delimiter character', type: 'string', defaultValue: ',' },
      { flags: '-o, --output <path>', key: 'output', description: 'Output file path or - for stdout', type: 'string' },
    ],
    inputSchema: {
      type: 'object',
      required: ['inputs'],
      properties: {
        inputs: {
          oneOf: [
            { type: 'array', items: { type: 'string' }, minItems: 1 },
            { type: 'string' },
          ],
        },
        format: { type: 'string', enum: ['csv', 'json'], default: 'csv' },
        dedupe: { type: 'string', enum: ['doi', 'doi-title', 'none'], default: 'doi' },
        delimiter: { type: 'string', default: ',' },
        output: { type: 'string' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/doc/bib.js')).handler,
  });

  // --- Data Domain ---
  registry.register({
    id: 'data.convert',
    domain: 'data',
    action: 'convert',
    summary: 'Convert structured data between JSON, YAML, TOML, CSV, and XML',
    description: 'Supports file or stdin (-) input and stdout (-o -) piping.',
    examples: [
      'pixy data convert config.yaml --to json',
      'pixy data convert users.csv --to json -o users.json',
    ],
    args: [{ name: 'inputPath', description: 'Data file path or - for stdin', required: true, type: 'path' }],
    options: [
      { flags: '--from <format>', key: 'from', description: 'Source format: auto, json, yaml, toml, csv, xml', type: 'string', defaultValue: 'auto', choices: ['auto', 'json', 'yaml', 'toml', 'csv', 'xml'] },
      { flags: '--to <format>', key: 'to', description: 'Target format: json, yaml, toml, csv, xml', type: 'string', required: true, choices: ['json', 'yaml', 'toml', 'csv', 'xml'] },
      { flags: '--delimiter <char>', key: 'delimiter', description: 'CSV delimiter: one character or "tab" (default: detected when reading, comma when writing)', type: 'string' },
      { flags: '--compact', key: 'compact', description: 'Minify JSON/XML output', type: 'boolean', defaultValue: false },
      { flags: '-o, --output <path>', key: 'output', description: 'Output file path or - for stdout', type: 'string' },
    ],
    inputSchema: {
      type: 'object',
      required: ['inputPath', 'to'],
      properties: {
        inputPath: { type: 'string' },
        from: { type: 'string', enum: ['auto', 'json', 'yaml', 'toml', 'csv', 'xml'], default: 'auto' },
        to: { type: 'string', enum: ['json', 'yaml', 'toml', 'csv', 'xml'] },
        delimiter: { type: 'string', description: 'One character or "tab". Default: detected when reading, comma when writing' },
        compact: { type: 'boolean', default: false },
        output: { type: 'string' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/data/convert.js')).handler,
  });

  registry.register({
    id: 'data.query',
    domain: 'data',
    action: 'query',
    readOnly: true,
    summary: 'Query JSON, YAML, or TOML using safe zero-eval RFC 9535 JSONPath',
    description: 'Filters large structured files locally before loading results into agent context.',
    examples: [
      'pixy data query package.json "$.scripts"',
      'pixy data query items.yaml "$.items[?@.price > 10].name" --json',
    ],
    args: [
      { name: 'inputPath', description: 'Data file path or - for stdin', required: true, type: 'path' },
      { name: 'expression', description: 'RFC 9535 JSONPath expression', required: true, type: 'string' },
    ],
    options: [
      { flags: '--from <format>', key: 'from', description: 'Source format: auto, json, yaml, toml', type: 'string', defaultValue: 'auto', choices: ['auto', 'json', 'yaml', 'toml'] },
      { flags: '--first', key: 'first', description: 'Return only the first matching value', type: 'boolean', defaultValue: false },
    ],
    inputSchema: {
      type: 'object',
      required: ['inputPath', 'expression'],
      properties: {
        inputPath: { type: 'string' },
        expression: { type: 'string' },
        from: { type: 'string', enum: ['auto', 'json', 'yaml', 'toml'], default: 'auto' },
        first: { type: 'boolean', default: false },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/data/query.js')).handler,
  });

  registry.register({
    id: 'data.get',
    domain: 'data',
    action: 'get',
    readOnly: true,
    summary: 'Read a key path (dot or JSON Pointer) from JSON, YAML, or TOML',
    description: 'Retrieves a nested value reliably across JSON, YAML, and TOML.',
    examples: ['pixy data get config.yaml server.port --json'],
    args: [
      { name: 'inputPath', description: 'Data file path or - for stdin', required: true, type: 'path' },
      { name: 'keyPath', description: 'Dot path (a.b.0) or JSON Pointer (/a/b/0)', required: true, type: 'string' },
    ],
    options: [
      { flags: '--from <format>', key: 'from', description: 'Format: auto, json, yaml, toml', type: 'string', defaultValue: 'auto', choices: ['auto', 'json', 'yaml', 'toml'] },
    ],
    inputSchema: {
      type: 'object',
      required: ['inputPath', 'keyPath'],
      properties: {
        inputPath: { type: 'string' },
        keyPath: { type: 'string' },
        from: { type: 'string', enum: ['auto', 'json', 'yaml', 'toml'], default: 'auto' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/data/edit.js')).getHandler,
  });

  registry.register({
    id: 'data.set',
    domain: 'data',
    action: 'set',
    summary: 'Set a key path in YAML, TOML, or JSON while preserving comments and indentation',
    description: 'Uses YAML CST and TOML patcher so existing comments and formatting stay intact.',
    examples: ['pixy data set config.yaml server.port 8080 --in-place'],
    args: [
      { name: 'inputPath', description: 'Data file path or - for stdin', required: true, type: 'path' },
      { name: 'keyPath', description: 'Dot path (a.b.0) or JSON Pointer (/a/b/0)', required: true, type: 'string' },
      { name: 'value', description: 'New value (JSON literal parsed unless --string)', required: true, type: 'string' },
    ],
    options: [
      { flags: '--from <format>', key: 'from', description: 'Format: auto, json, yaml, toml', type: 'string', defaultValue: 'auto', choices: ['auto', 'json', 'yaml', 'toml'] },
      { flags: '--string', key: 'string', description: 'Treat value strictly as a string', type: 'boolean', defaultValue: false },
      { flags: '--in-place', key: 'inPlace', description: 'Update the input file in place', type: 'boolean', defaultValue: false },
      { flags: '-o, --output <path>', key: 'output', description: 'Output file path or - for stdout', type: 'string' },
    ],
    inputSchema: {
      type: 'object',
      required: ['inputPath', 'keyPath', 'value'],
      properties: {
        inputPath: { type: 'string' },
        keyPath: { type: 'string' },
        value: { type: 'string' },
        from: { type: 'string', enum: ['auto', 'json', 'yaml', 'toml'], default: 'auto' },
        string: { type: 'boolean', default: false },
        inPlace: { type: 'boolean', default: false },
        output: { type: 'string' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/data/edit.js')).setHandler,
  });

  registry.register({
    id: 'data.delete',
    domain: 'data',
    action: 'delete',
    summary: 'Delete a key path in YAML, TOML, or JSON while preserving comments and indentation',
    description: 'Removes a key or array item in place or to a target file.',
    examples: ['pixy data delete config.yaml server.legacy --in-place'],
    args: [
      { name: 'inputPath', description: 'Data file path or - for stdin', required: true, type: 'path' },
      { name: 'keyPath', description: 'Dot path (a.b.0) or JSON Pointer (/a/b/0)', required: true, type: 'string' },
    ],
    options: [
      { flags: '--from <format>', key: 'from', description: 'Format: auto, json, yaml, toml', type: 'string', defaultValue: 'auto', choices: ['auto', 'json', 'yaml', 'toml'] },
      { flags: '--in-place', key: 'inPlace', description: 'Update the input file in place', type: 'boolean', defaultValue: false },
      { flags: '-o, --output <path>', key: 'output', description: 'Output file path or - for stdout', type: 'string' },
    ],
    inputSchema: {
      type: 'object',
      required: ['inputPath', 'keyPath'],
      properties: {
        inputPath: { type: 'string' },
        keyPath: { type: 'string' },
        from: { type: 'string', enum: ['auto', 'json', 'yaml', 'toml'], default: 'auto' },
        inPlace: { type: 'boolean', default: false },
        output: { type: 'string' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/data/edit.js')).deleteHandler,
  });

  registry.register({
    id: 'data.diff',
    domain: 'data',
    action: 'diff',
    readOnly: true,
    summary: 'Compute structural RFC 6902 diff between two JSON, YAML, or TOML files',
    description: 'Ignores key ordering and formatting differences.',
    examples: ['pixy data diff config.dev.yaml config.prod.yaml --json'],
    args: [
      { name: 'fileA', description: 'First structured data file', required: true, type: 'path' },
      { name: 'fileB', description: 'Second structured data file', required: true, type: 'path' },
    ],
    options: [
      { flags: '--from <format>', key: 'from', description: 'Format: auto, json, yaml, toml', type: 'string', defaultValue: 'auto', choices: ['auto', 'json', 'yaml', 'toml'] },
    ],
    inputSchema: {
      type: 'object',
      required: ['fileA', 'fileB'],
      properties: {
        fileA: { type: 'string' },
        fileB: { type: 'string' },
        from: { type: 'string', enum: ['auto', 'json', 'yaml', 'toml'], default: 'auto' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/data/diff.js')).handler,
  });

  registry.register({
    id: 'data.schema',
    domain: 'data',
    action: 'schema',
    readOnly: true,
    summary: 'Validate JSON/YAML/TOML against a JSON Schema with line and column diagnostics',
    description: 'Supports Draft-04, Draft-07, Draft 2019-09, and Draft 2020-12 without eval.',
    examples: ['pixy data schema config.yaml config.schema.json --json'],
    args: [
      { name: 'inputPath', description: 'Data file path or - for stdin', required: true, type: 'path' },
      { name: 'schemaPath', description: 'JSON Schema file path', required: true, type: 'path' },
    ],
    options: [
      { flags: '--draft <version>', key: 'draft', description: 'Schema draft: auto, 4, 7, 2019-09, 2020-12', type: 'string', defaultValue: 'auto', choices: ['auto', '4', '7', '2019-09', '2020-12'] },
    ],
    inputSchema: {
      type: 'object',
      required: ['inputPath', 'schemaPath'],
      properties: {
        inputPath: { type: 'string' },
        schemaPath: { type: 'string' },
        draft: { type: 'string', enum: ['auto', '4', '7', '2019-09', '2020-12'], default: 'auto' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/data/schema.js')).handler,
  });

  // --- Web Domain ---
  registry.register({
    id: 'web.color',
    domain: 'web',
    action: 'color',
    readOnly: true,
    summary: 'Convert HEX/RGB/HSL/OKLCH, check WCAG 2.1 contrast, auto-fix accessible colors, and generate palettes',
    description: 'Deterministic color math using Oklab/OKLCH and WCAG 2.1 luminance.',
    examples: [
      'pixy web color "#38bdf8" --palette --json',
      'pixy web color "#777777" --contrast "#ffffff" --fix-contrast "#ffffff" --level AA',
    ],
    args: [{ name: 'color', description: 'CSS color (#hex, rgb(), hsl(), oklch())', required: true, type: 'string' }],
    options: [
      { flags: '--contrast <bg>', key: 'contrast', description: 'Compute WCAG 2.1 contrast ratio against background color', type: 'string' },
      { flags: '--fix-contrast <bg>', key: 'fixContrast', description: 'Find nearest OKLCH lightness color passing target WCAG level', type: 'string' },
      { flags: '--level <tier>', key: 'level', description: 'WCAG target level: AA (4.5), AAA (7.0), AA-large (3.0)', type: 'string', defaultValue: 'AA', choices: ['AA', 'AAA', 'AA-large'] },
      { flags: '--palette', key: 'palette', description: 'Generate 50-950 OKLCH color ramp', type: 'boolean', defaultValue: false },
    ],
    inputSchema: {
      type: 'object',
      required: ['color'],
      properties: {
        color: { type: 'string' },
        contrast: { type: 'string' },
        fixContrast: { type: 'string' },
        level: { type: 'string', enum: ['AA', 'AAA', 'AA-large'], default: 'AA' },
        palette: { type: 'boolean', default: false },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/web/color.js')).handler,
  });

  // --- Crypto / Util Domain ---
  registry.register({
    id: 'crypto.cron',
    domain: 'crypto',
    action: 'cron',
    readOnly: true,
    summary: 'Explain a cron expression in English and compute next N runs with IANA timezone',
    description: 'Supports 5-field, 6-field (seconds), and standard aliases (@daily, @hourly, etc.).',
    examples: [
      'pixy crypto cron "0 9 * * 1-5" --tz Asia/Jakarta -n 5 --json',
      'pixy crypto cron "*/15 * * * *"',
    ],
    args: [{ name: 'expression', description: 'Cron expression (5 or 6 fields, or @alias)', required: true, type: 'string' }],
    options: [
      { flags: '-n, --next <count>', key: 'next', description: 'Number of upcoming run timestamps (1-50)', type: 'number', defaultValue: 5 },
      { flags: '--tz <timezone>', key: 'tz', description: 'IANA timezone (e.g. Asia/Jakarta, UTC)', type: 'string' },
      { flags: '--from <isoDate>', key: 'from', description: 'Start reference ISO date', type: 'string' },
    ],
    inputSchema: {
      type: 'object',
      required: ['expression'],
      properties: {
        expression: { type: 'string' },
        next: { type: 'number', minimum: 1, maximum: 50, default: 5 },
        tz: { type: 'string' },
        from: { type: 'string' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/crypto/cron.js')).handler,
  });

  // --- Pack Domain ---
  registry.register({
    id: 'pack.list',
    domain: 'pack',
    action: 'list',
    readOnly: true,
    summary: 'List optional on-demand packs and their installation status',
    description: 'Shows packs stored in ~/.pixy/packs/ (pdf-render, video, ocr, diagram-full).',
    examples: ['pixy pack list', 'pixy pack list --json'],
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    load: async () => (await import('../commands/pack.js')).listHandler,
  });

  registry.register({
    id: 'pack.install',
    domain: 'pack',
    action: 'install',
    openWorld: true,
    summary: 'Download and install an optional on-demand pack with SHA256 manifest',
    description: 'Installs pdf-render, video, ocr, or diagram-full into ~/.pixy/packs/.',
    examples: ['pixy pack install pdf-render', 'pixy pack install ocr --lang eng'],
    args: [{ name: 'name', description: 'Pack name: pdf-render, video, ocr, diagram-full', required: true, type: 'string' }],
    options: [
      { flags: '--lang <code>', key: 'lang', description: 'Language code for ocr pack (default: eng)', type: 'string', defaultValue: 'eng' },
    ],
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string', enum: ['pdf-render', 'video', 'ocr', 'diagram-full'] },
        lang: { type: 'string', default: 'eng' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/pack.js')).installHandler,
  });

  registry.register({
    id: 'pack.remove',
    domain: 'pack',
    action: 'remove',
    summary: 'Remove an installed on-demand pack from ~/.pixy/packs/',
    description: 'Frees disk space by deleting an installed pack directory.',
    examples: ['pixy pack remove video'],
    args: [{ name: 'name', description: 'Pack name to remove', required: true, type: 'string' }],
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: { name: { type: 'string', enum: ['pdf-render', 'video', 'ocr', 'diagram-full'] } },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/pack.js')).removeHandler,
  });

  registry.register({
    id: 'pack.verify',
    domain: 'pack',
    action: 'verify',
    readOnly: true,
    summary: 'Verify SHA256 integrity of an installed pack against its manifest',
    description: 'Checks all tracked files in pack.manifest.json and fails with exit code 1 on mismatch.',
    examples: ['pixy pack verify video --json'],
    args: [{ name: 'name', description: 'Pack name to verify', required: true, type: 'string' }],
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: { name: { type: 'string', enum: ['pdf-render', 'video', 'ocr', 'diagram-full'] } },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/pack.js')).verifyHandler,
  });

  // --- Media Domain (On-Demand Packs) ---
  registry.register({
    id: 'media.video',
    domain: 'media',
    action: 'video',
    summary: 'Probe video, extract frames/contact-sheet, trim, compress, or convert to GIF/WebP (requires video pack)',
    description: 'Uses on-demand FFmpeg/FFprobe pack (~/.pixy/packs/video). Contact sheets composite N frames into 1 labeled PNG.',
    examples: [
      'pixy media video probe demo.mp4 --json',
      'pixy media video contact-sheet demo.mp4 --count 9 --cols 3',
      'pixy media video to-gif demo.mp4 --fps 12 --width 480',
    ],
    pack: 'video',
    args: [
      { name: 'action', description: 'Action: probe, frames, contact-sheet, trim, compress, to-gif, to-webp', required: true, type: 'string' },
      { name: 'inputPath', description: 'Input video file path', required: true, type: 'path' },
    ],
    options: [
      { flags: '--count <n>', key: 'count', description: 'Number of frames for frames/contact-sheet', type: 'number' },
      { flags: '--cols <n>', key: 'cols', description: 'Grid columns for contact-sheet', type: 'number', defaultValue: 3 },
      { flags: '--thumb-width <px>', key: 'thumbWidth', description: 'Thumbnail width in px for frames/contact-sheet', type: 'number', defaultValue: 320 },
      { flags: '--start <time>', key: 'start', description: 'Start timestamp (e.g. 00:00:05)', type: 'string' },
      { flags: '--duration <sec>', key: 'duration', description: 'Clip duration in seconds', type: 'string' },
      { flags: '--end <time>', key: 'end', description: 'End timestamp', type: 'string' },
      { flags: '--fps <n>', key: 'fps', description: 'Framerate for to-gif/to-webp', type: 'number', defaultValue: 12 },
      { flags: '-w, --width <px>', key: 'width', description: 'Output width for to-gif/to-webp', type: 'number', defaultValue: 480 },
      { flags: '--crf <n>', key: 'crf', description: 'CRF quality for compress (lower is better)', type: 'number', defaultValue: 28 },
      { flags: '-o, --output <path>', key: 'output', description: 'Output file or directory path', type: 'string' },
    ],
    inputSchema: {
      type: 'object',
      required: ['action', 'inputPath'],
      properties: {
        action: { type: 'string', enum: ['probe', 'frames', 'contact-sheet', 'trim', 'compress', 'to-gif', 'to-webp'] },
        inputPath: { type: 'string' },
        count: { type: 'number', minimum: 1 },
        cols: { type: 'number', minimum: 1, default: 3 },
        thumbWidth: { type: 'number', minimum: 16, default: 320 },
        start: { type: 'string' },
        duration: { type: 'string' },
        end: { type: 'string' },
        fps: { type: 'number', minimum: 1, default: 12 },
        width: { type: 'number', minimum: 16, default: 480 },
        crf: { type: 'number', minimum: 0, maximum: 51, default: 28 },
        output: { type: 'string' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/media/video.js')).handler,
  });

  registry.register({
    id: 'media.ocr',
    domain: 'media',
    action: 'ocr',
    summary: 'Extract text from screenshots or images offline using Tesseract WASM (requires ocr pack)',
    description: 'Uses SHA256-verified tessdata_fast language data in ~/.pixy/packs/ocr.',
    examples: ['pixy media ocr screenshot.png --json', 'pixy media ocr receipt.jpg --lang eng -o text.txt'],
    pack: 'ocr',
    args: [{ name: 'inputPath', description: 'Image file path', required: true, type: 'path' }],
    options: [
      { flags: '--lang <code>', key: 'lang', description: 'Tesseract language code', type: 'string', defaultValue: 'eng' },
      { flags: '-o, --output <path>', key: 'output', description: 'Output text path or - for stdout', type: 'string' },
    ],
    inputSchema: {
      type: 'object',
      required: ['inputPath'],
      properties: {
        inputPath: { type: 'string' },
        lang: { type: 'string', default: 'eng' },
        output: { type: 'string' },
      },
      additionalProperties: false,
    },
    load: async () => (await import('../commands/media/ocr.js')).handler,
  });

  return registry;
}
