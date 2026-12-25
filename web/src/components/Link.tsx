import React from 'react';

/** A real link, so that middle-click, "copy link" and "open in new tab" work on every tool card. */
export function Link({
  to,
  onNavigate,
  ...rest
}: { to: string; onNavigate: (path: string) => void } & Omit<React.ComponentProps<'a'>, 'href' | 'onClick'>) {
  return (
    <a
      {...rest}
      href={to}
      onClick={(e) => {
        if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        onNavigate(to);
      }}
    />
  );
}
