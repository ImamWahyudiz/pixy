export interface HandoffPayload {
  text?: string;
  files?: File[];
  subtab?: string;
}

export interface SmartSuggestion {
  toolId: string;
  label: { en: string; id: string };
  reason: { en: string; id: string };
  payload: HandoffPayload;
}

export function detectSmartInput(input: { text?: string; files?: File[] }): SmartSuggestion[] {
  const suggestions: SmartSuggestion[] = [];
  const files = input.files ?? [];
  const text = (input.text ?? '').trim();

  if (files.length > 0) {
    const exts = files.map((f) => f.name.split('.').pop()?.toLowerCase() ?? '');
    const allImages = files.every((f) => f.type.startsWith('image/') && !f.name.toLowerCase().endsWith('.svg'));
    const allPdfs = files.every((f) => exts[files.indexOf(f)] === 'pdf' || f.type === 'application/pdf');

    if (allImages) {
      if (files.length === 2) {
        suggestions.push({
          toolId: 'image-diff',
          label: { en: 'Compare 2 Images (Pixel Diff)', id: 'Bandingkan 2 Gambar (Pixel Diff)' },
          reason: { en: '2 images dropped', id: '2 gambar terdeteksi' },
          payload: { files },
        });
      }
      suggestions.push({
        toolId: 'image-compress',
        label: { en: 'Compress / Resize Image', id: 'Kompres & Ubah Ukuran Gambar' },
        reason: { en: `${files.length} image(s)`, id: `${files.length} gambar siap dikompres` },
        payload: { files },
      });
      if (files.length === 1) {
        suggestions.push({
          toolId: 'favicon-gen',
          label: { en: 'Generate Favicon (.ico + PWA)', id: 'Buat Favicon (.ico + PWA)' },
          reason: { en: 'Convert to website icons', id: 'Ubah jadi ikon website' },
          payload: { files },
        });
        suggestions.push({
          toolId: 'image-inspect',
          label: { en: 'Inspect & Extract Palette', id: 'Cek Info & Palet Warna' },
          reason: { en: 'Extract dominant colors', id: 'Ambil palet warna dominan' },
          payload: { files },
        });
      }
      suggestions.push({
        toolId: 'pdf-tools',
        label: { en: 'Images → PDF', id: 'Gabung Gambar ke PDF' },
        reason: { en: 'Combine into a PDF', id: 'Jadikan satu file PDF' },
        payload: { files, subtab: 'img2pdf' },
      });
    }

    if (files.some((f) => f.name.toLowerCase().endsWith('.svg'))) {
      suggestions.push({
        toolId: 'svg-tools',
        label: { en: 'Optimize / Rasterize SVG', id: 'Optimasi / Export PNG SVG' },
        reason: { en: 'SVG file detected', id: 'File SVG terdeteksi' },
        payload: { files },
      });
    }

    if (allPdfs) {
      suggestions.push({
        toolId: 'pdf-tools',
        label: {
          en: files.length > 1 ? 'Merge PDFs' : 'Split / Extract PDF Pages',
          id: files.length > 1 ? 'Gabung File PDF' : 'Pisah / Ambil Halaman PDF',
        },
        reason: { en: `${files.length} PDF file(s)`, id: `${files.length} file PDF` },
        payload: { files, subtab: files.length > 1 ? 'merge' : 'split' },
      });
      if (files.length === 1) {
        suggestions.push({
          toolId: 'doc-extract',
          label: { en: 'Extract PDF Text & Info', id: 'Ekstrak Teks & Info PDF' },
          reason: { en: 'Read PDF text', id: 'Ambil teks dari PDF' },
          payload: { files },
        });
      }
    }

    if (files.some((f) => /\.(docx|xlsx)$/i.test(f.name))) {
      suggestions.push({
        toolId: 'doc-extract',
        label: { en: 'Extract DOCX / XLSX', id: 'Ekstrak DOCX / XLSX' },
        reason: { en: 'Office file detected', id: 'File Office terdeteksi' },
        payload: { files },
      });
    }

    if (files.some((f) => /\.(zip|tar|tgz|gz)$/i.test(f.name))) {
      suggestions.push({
        toolId: 'archive-tools',
        label: { en: 'Inspect / Extract Archive', id: 'Buka Isi Arsip ZIP / TAR' },
        reason: { en: 'Archive file detected', id: 'File arsip terdeteksi' },
        payload: { files },
      });
    }

    return suggestions;
  }

  if (!text) return suggestions;

  if (/^https?:\/\/\S+$/i.test(text)) {
    suggestions.push({
      toolId: 'qr-code',
      label: { en: 'Make QR Code from URL', id: 'Buat QR Code dari Link' },
      reason: { en: 'URL detected', id: 'Link terdeteksi' },
      payload: { text },
    });
    suggestions.push({
      toolId: 'quick-encode',
      label: { en: 'Inspect / Encode URL', id: 'Cek / Encode Link' },
      reason: { en: 'URL params & encoding', id: 'Parameter & encode URL' },
      payload: { text, subtab: 'url' },
    });
  }

  if (/^(?:#[0-9a-f]{3,8}|(?:rgb|hsl|oklch)\([^)]+\))$/i.test(text)) {
    suggestions.push({
      toolId: 'color-contrast',
      label: { en: 'Convert Color & Check Contrast', id: 'Konversi Warna & Cek Kontras' },
      reason: { en: 'CSS color detected', id: 'Kode warna terdeteksi' },
      payload: { text },
    });
  }

  if (/^eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/.test(text)) {
    suggestions.push({
      toolId: 'quick-encode',
      label: { en: 'Decode JWT Token', id: 'Buka Isi JWT Token' },
      reason: { en: 'JWT detected', id: 'Token JWT terdeteksi' },
      payload: { text, subtab: 'jwt' },
    });
  }

  if (/^(\S+\s+){4}\S+$/.test(text) && /^[\d*/,-]+(\s+[\d*/,-]+){4}$/.test(text)) {
    suggestions.push({
      toolId: 'cron-explainer',
      label: { en: 'Explain Cron Schedule', id: 'Baca Jadwal Cron' },
      reason: { en: '5-field cron detected', id: 'Format cron terdeteksi' },
      payload: { text },
    });
  }

  if ((text.startsWith('{') && text.endsWith('}')) || (text.startsWith('[') && text.endsWith(']'))) {
    suggestions.push({
      toolId: 'data-convert',
      label: { en: 'Format / Convert JSON', id: 'Rapikan / Ubah Format JSON' },
      reason: { en: 'JSON detected', id: 'Data JSON terdeteksi' },
      payload: { text },
    });
    suggestions.push({
      toolId: 'json-query',
      label: { en: 'Query with JSONPath', id: 'Filter JSONPath' },
      reason: { en: 'Extract JSON fields', id: 'Ambil data dari JSON' },
      payload: { text },
    });
  }

  if (text.startsWith('<svg') || text.includes('<svg ')) {
    suggestions.push({
      toolId: 'svg-tools',
      label: { en: 'Optimize / Export SVG', id: 'Optimasi / Export PNG SVG' },
      reason: { en: 'SVG markup detected', id: 'Kode SVG terdeteksi' },
      payload: { text },
    });
  }

  return suggestions;
}
