import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ExitCode, PixyError } from '../../core/errors.js';
import { readInputText, writeOutputText } from '../../core/io.js';
import { chooseImageFormat, resolveFileOutput } from '../../core/output.js';
import { ensurePackInstalled, findSystemBrowser, resolvePackPackageEntry } from '../../core/packs.js';
import { ToolHandler } from '../../core/types.js';
import { lintMermaid, stripMermaidFrontmatter } from '../../lib/mermaid-lint.js';
import { flattenSvgCss } from '../../lib/svg-flatten.js';

type VizInstance = Awaited<ReturnType<typeof import('@viz-js/viz').instance>>;
let cachedVizPromise: Promise<VizInstance> | null = null;

async function getViz(): Promise<VizInstance> {
  if (!cachedVizPromise) {
    cachedVizPromise = import('@viz-js/viz').then((m) => m.instance());
  }
  return cachedVizPromise;
}

export function detectDiagramType(source: string, inputPath: string, explicitType?: string): 'mermaid' | 'dot' {
  if (explicitType === 'mermaid' || explicitType === 'dot') {
    return explicitType;
  }
  const ext = path.extname(inputPath).toLowerCase();
  if (ext === '.dot' || ext === '.gv') {
    return 'dot';
  }
  if (/^\s*(?:strict\s+)?(?:di)?graph\b[\s\S]*\{/i.test(source)) {
    return 'dot';
  }
  return 'mermaid';
}

export const handler: ToolHandler = async (args, ctx) => {
  const rawInput = String(args.inputPath ?? '').trim();
  if (!rawInput) {
    throw new PixyError('Missing required argument: inputPath', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const format = chooseImageFormat({
    output: args.output,
    requested: typeof args.format === 'string' ? args.format : undefined,
    fallback: 'svg',
    supported: ['svg', 'png', 'webp'],
  });
  if (!['svg', 'png', 'webp'].includes(format)) {
    throw new PixyError('--format must be svg, png, or webp.', {
      code: 'INVALID_OPTION',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const source = await readInputText(rawInput);
  const type = detectDiagramType(source, rawInput, typeof args.type === 'string' ? args.type : 'auto');

  let svgOutput = '';
  let diagramType: string | null = type;

  if (type === 'mermaid') {
    if (!args.noValidate) {
      const lint = lintMermaid(source);
      diagramType = lint.diagramType ?? 'mermaid';
      if (lint.unsupported) {
        const fullPackDir = await ensurePackInstalled('diagram-full', ctx);
        const browserPath = await findSystemBrowser();
        if (!browserPath) {
          throw new PixyError('System Chrome, Edge, or Chromium browser not found for diagram-full pack.', {
            code: 'BROWSER_NOT_FOUND',
            exitCode: ExitCode.INPUT_ERROR,
            hint: 'Install Chrome/Edge/Chromium or set PIXY_BROWSER_PATH.',
          });
        }
        const pptEntry = resolvePackPackageEntry(fullPackDir, 'puppeteer-core');
        const pptMod = (await import(pathToFileURL(pptEntry).href)) as {
          default?: { launch?: Function };
          launch?: Function;
        };
        const launch = pptMod.default?.launch ?? pptMod.launch;
        if (!launch) {
          throw new PixyError('Failed to load puppeteer-core from diagram-full pack.', {
            code: 'PACK_LOAD_FAILED',
            exitCode: ExitCode.INTERNAL_ERROR,
            hint: 'Reinstall with: pixy pack install diagram-full',
          });
        }
        const browser = await launch({ executablePath: browserPath, headless: true });
        try {
          const page = await browser.newPage();
          const minMermaidJs = path.join(fullPackDir, 'node_modules', 'mermaid', 'dist', 'mermaid.min.js');
          const fallbackMermaidJs = path.join(fullPackDir, 'node_modules', 'mermaid', 'dist', 'mermaid.js');
          const mermaidJs = await fs.access(minMermaidJs).then(() => minMermaidJs, () => fallbackMermaidJs);
          await page.setContent('<!DOCTYPE html><html><body><div id="c"></div></body></html>');
          await page.addScriptTag({ path: mermaidJs });
          try {
            svgOutput = await page.evaluate(async (code: string) => {
              const m = (globalThis as unknown as { mermaid: { initialize: Function; render: Function } }).mermaid;
              m.initialize({ startOnLoad: false, htmlLabels: false, flowchart: { htmlLabels: false } });
              const { svg } = await m.render('pixy_mmd', code);
              return svg as string;
            }, source);
          } catch (err) {
            throw new PixyError(err instanceof Error ? err.message : 'Mermaid syntax error in diagram-full.', {
              code: 'MERMAID_SYNTAX_ERROR',
              exitCode: ExitCode.INPUT_ERROR,
              cause: err,
            });
          }
        } finally {
          await browser.close();
        }
      } else {
        if (!lint.valid) {
          const first = lint.errors[0];
          throw new PixyError(first.message, {
            code: 'MERMAID_SYNTAX_ERROR',
            exitCode: ExitCode.INPUT_ERROR,
            line: first.line,
            column: first.column,
            hint: first.hint,
          });
        }
        const { renderMermaidSVG, THEMES } = await import('beautiful-mermaid');
        const themeName = typeof args.theme === 'string' ? args.theme : undefined;
        const themeOpts = themeName && themeName in THEMES ? THEMES[themeName as keyof typeof THEMES] : undefined;
        svgOutput = renderMermaidSVG(stripMermaidFrontmatter(source), themeOpts);
      }
    } else {
      const { renderMermaidSVG, THEMES } = await import('beautiful-mermaid');
      const themeName = typeof args.theme === 'string' ? args.theme : undefined;
      const themeOpts = themeName && themeName in THEMES ? THEMES[themeName as keyof typeof THEMES] : undefined;
      svgOutput = renderMermaidSVG(stripMermaidFrontmatter(source), themeOpts);
    }
  } else {
    const viz = await getViz();
    const engine = typeof args.engine === 'string' ? args.engine : 'dot';
    const res = viz.render(source, { format: 'svg', engine });
    if (res.status === 'failure') {
      const firstErr = res.errors.find((e) => e.level === 'error') ?? res.errors[0];
      const msg = firstErr?.message ?? 'Graphviz DOT syntax error.';
      const lineMatch = msg.match(/line\s+(\d+)/i);
      throw new PixyError(msg, {
        code: 'DOT_SYNTAX_ERROR',
        exitCode: ExitCode.INPUT_ERROR,
        line: lineMatch ? Number(lineMatch[1]) : undefined,
      });
    }
    svgOutput = res.output;
  }

  const baseName = rawInput === '-' ? 'diagram' : path.parse(rawInput).name;
  const outPath = await resolveFileOutput({
    inputPath: rawInput,
    domain: 'diagram',
    action: 'render',
    defaultFilename: `${baseName}.${format}`,
    explicitOutput: typeof args.output === 'string' ? args.output : undefined,
    noClobber: ctx.noClobber,
    allowStdout: format === 'svg',
  });

  if (format === 'svg') {
    const saved = await writeOutputText(outPath, svgOutput, ctx.noClobber);
    return {
      data: {
        input: rawInput === '-' ? 'stdin' : path.resolve(rawInput),
        output: saved ?? 'stdout',
        type,
        diagramType,
        format: 'svg',
        bytes: Buffer.byteLength(svgOutput, 'utf8'),
      },
      text: saved ? `Rendered ${type} SVG: ${saved}` : '',
    };
  }

  if (outPath === '-') {
    throw new PixyError('Stdout (-o -) is only supported for --format svg.', {
      code: 'INVALID_OPTION',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const flatSvg = flattenSvgCss(svgOutput);
  const density = args.density !== undefined ? Number(args.density) : 144;
  // sharp costs ~250 ms to load; SVG output never needs it.
  const { default: sharp } = await import('sharp');
  let pipeline = sharp(Buffer.from(flatSvg, 'utf8'), { density });

  const width = args.width !== undefined ? Number(args.width) : undefined;
  const height = args.height !== undefined ? Number(args.height) : undefined;
  if (width !== undefined || height !== undefined) {
    pipeline = pipeline.resize({ width, height, fit: 'contain', background: { r: 255, g: 255, b: 255, alpha: 0 } });
  }
  if (typeof args.bg === 'string') {
    pipeline = pipeline.flatten({ background: args.bg });
  }

  pipeline =
    format === 'webp'
      ? pipeline.webp({ quality: 90, effort: 6 })
      : pipeline.png({ compressionLevel: 8 });

  const info = await pipeline.toFile(outPath);

  return {
    data: {
      input: rawInput === '-' ? 'stdin' : path.resolve(rawInput),
      output: outPath,
      type,
      diagramType,
      format: info.format,
      width: info.width,
      height: info.height,
      sizeBytes: info.size,
    },
    text: `Rendered ${type} ${format.toUpperCase()}: ${outPath} (${info.width}x${info.height}, ${info.size} bytes)`,
  };
};
