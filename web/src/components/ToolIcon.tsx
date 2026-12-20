import {
  AppWindow,
  Archive,
  ArrowLeftRight,
  Binary,
  CalendarClock,
  Clock,
  Columns2,
  FileCode2,
  FileDiff,
  FileSpreadsheet,
  FileText,
  GitFork,
  ImageDown,
  KeyRound,
  Palette,
  QrCode,
  ScanEye,
  SearchCode,
  Shapes,
  ShieldAlert,
  Type,
  Wrench,
} from 'lucide-react';
import type { LucideProps } from 'lucide-react';

const ICON_MAP: Record<string, React.ComponentType<LucideProps>> = {
  QrCode,
  ImageDown,
  FileText,
  Palette,
  ArrowLeftRight,
  GitFork,
  AppWindow,
  KeyRound,
  ScanEye,
  Columns2,
  Shapes,
  FileDiff,
  SearchCode,
  Type,
  ShieldAlert,
  Binary,
  FileCode2,
  FileSpreadsheet,
  Archive,
  CalendarClock,
  Clock,
};

export function ToolIcon({ name, className = 'w-4 h-4' }: { name: string; className?: string }) {
  const Icon = ICON_MAP[name] ?? Wrench;
  return <Icon className={className} />;
}
