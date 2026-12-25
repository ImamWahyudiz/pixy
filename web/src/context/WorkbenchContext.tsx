import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { readTextFile } from '../lib/download';
import type { HandoffPayload } from '../lib/smart-detect';

interface WorkbenchContextValue {
  recentToolIds: string[];
  recordRecent: (toolId: string) => void;
  setHandoff: (payload: HandoffPayload | null) => void;
  consumeHandoff: () => HandoffPayload | null;
}

const WorkbenchContext = createContext<WorkbenchContextValue | null>(null);

function loadRecent(): string[] {
  try {
    const raw = localStorage.getItem('pixy-recent');
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string').slice(0, 6) : [];
  } catch {
    return [];
  }
}

export function WorkbenchProvider({ children }: { children: React.ReactNode }) {
  const [recentToolIds, setRecentToolIds] = useState<string[]>(loadRecent);
  const handoffRef = useRef<HandoffPayload | null>(null);

  const recordRecent = useCallback((toolId: string) => {
    setRecentToolIds((prev) => {
      const next = [toolId, ...prev.filter((id) => id !== toolId)].slice(0, 6);
      try {
        localStorage.setItem('pixy-recent', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const setHandoff = useCallback((payload: HandoffPayload | null) => {
    handoffRef.current = payload;
  }, []);

  const consumeHandoff = useCallback(() => {
    const p = handoffRef.current;
    handoffRef.current = null;
    return p;
  }, []);

  return (
    <WorkbenchContext.Provider value={{ recentToolIds, recordRecent, setHandoff, consumeHandoff }}>
      {children}
    </WorkbenchContext.Provider>
  );
}

export function useWorkbench(): WorkbenchContextValue {
  const ctx = useContext(WorkbenchContext);
  if (!ctx) throw new Error('useWorkbench must be used within WorkbenchProvider');
  return ctx;
}

/** Passes text that was pasted or dropped on the home page to a tool. `name` is the file name, if any. */
export function useTextHandoff(onText: (text: string, name?: string) => void): void {
  const { consumeHandoff } = useWorkbench();
  const callback = useRef(onText);
  callback.current = onText;

  useEffect(() => {
    const handoff = consumeHandoff();
    const file = handoff?.files?.[0];
    if (handoff?.text) callback.current(handoff.text);
    else if (file) void readTextFile(file).then((text) => callback.current(text, file.name));
  }, [consumeHandoff]);
}
