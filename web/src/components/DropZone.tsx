import { Upload } from 'lucide-react';
import React, { useRef, useState } from 'react';
import { useI18n } from '../i18n/context';

export function DropZone({
  onFiles,
  accept,
  multiple = false,
  hint,
  compact = false,
  children,
}: {
  onFiles: (files: File[]) => void;
  accept?: string;
  multiple?: boolean;
  hint?: string;
  compact?: boolean;
  children?: React.ReactNode;
}) {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const list = Array.from(e.dataTransfer.files);
    if (list.length > 0) {
      onFiles(multiple ? list : [list[0]]);
    }
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
      onClick={() => inputRef.current?.click()}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          inputRef.current?.click();
        }
      }}
      className={`rounded-lg border border-dashed transition-colors cursor-pointer select-none flex flex-col items-center justify-center text-center ${
        compact ? 'px-4 py-4' : 'px-6 py-8'
      } ${
        dragging
          ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
          : 'border-[var(--border-strong)] bg-[var(--surface-subtle)]/50 hover:border-[var(--accent)] hover:bg-[var(--surface-subtle)]'
      }`}
    >
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        className="hidden"
        onChange={(e) => {
          const list = Array.from(e.target.files ?? []);
          if (list.length > 0) {
            onFiles(multiple ? list : [list[0]]);
          }
          e.target.value = '';
        }}
      />
      {children ?? (
        <>
          <Upload className="w-5 h-5 text-[var(--text-muted)] mb-2" />
          <p className="text-sm font-medium text-[var(--text)]">
            {hint ?? (multiple ? t('dropHintMulti') : t('dropHint'))}
          </p>
        </>
      )}
    </div>
  );
}
