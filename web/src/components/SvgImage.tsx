import { useEffect, useState } from 'react';

/**
 * Shows SVG source as an image. Browsers never run scripts or load outside files for an <img>,
 * so an SVG from an unknown source is safe to preview.
 */
export function SvgImage({ svg, alt, className }: { svg: string; alt: string; className?: string }) {
  const [url, setUrl] = useState<string>();

  useEffect(() => {
    const next = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [svg]);

  return url ? <img src={url} alt={alt} className={className} /> : null;
}
