import { type Schema, Validator } from '@cfworker/json-schema';
import { parseJsonText } from '@pixy-lib/lossless-json';
import { find as jsonPathFind } from 'padvinder';
import { useMemo, useState } from 'react';
import { CopyButton } from '../components/CopyButton';
import { SplitPane } from '../components/SplitPane';
import { useTextHandoff } from '../context/WorkbenchContext';
import { useI18n } from '../i18n/context';

export default function JsonQueryTool() {
  const { lang } = useI18n();

  const [tab, setTab] = useState<'path' | 'schema'>('path');
  const [jsonIn, setJsonIn] = useState('{\n  "users": [\n    { "name": "Adi", "role": "admin" },\n    { "name": "Budi", "role": "user" }\n  ]\n}');
  const [expr, setExpr] = useState('$.users[*].name');
  const [schemaIn, setSchemaIn] = useState('{\n  "type": "object",\n  "required": ["users"],\n  "properties": {\n    "users": { "type": "array" }\n  }\n}');

  useTextHandoff(setJsonIn);

  const pathResult = useMemo(() => {
    if (tab !== 'path') return { out: '', error: '' };
    try {
      const matches = jsonPathFind(expr, parseJsonText(jsonIn, 'exact-integers').value);
      return { out: JSON.stringify(matches, null, 2), error: '' };
    } catch (e) {
      return { out: '', error: e instanceof Error ? e.message : String(e) };
    }
  }, [tab, jsonIn, expr]);

  const schemaResult = useMemo(() => {
    if (tab !== 'schema') return null;
    try {
      const data = parseJsonText(jsonIn).value;
      const schema = parseJsonText(schemaIn).value as Schema;
      const validator = new Validator(schema);
      const res = validator.validate(data);
      return { valid: res.valid, errors: res.errors, parseError: '' };
    } catch (e) {
      return { valid: false, errors: [], parseError: e instanceof Error ? e.message : String(e) };
    }
  }, [tab, jsonIn, schemaIn]);

  return (
    <SplitPane
      left={
        <>
          <div className="flex gap-1 p-1 rounded-lg bg-[var(--surface-subtle)] border border-[var(--border)]">
            <button
              type="button"
              onClick={() => setTab('path')}
              className={`flex-1 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                tab === 'path' ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs' : 'text-[var(--text-muted)]'
              }`}
            >
              JSONPath Query
            </button>
            <button
              type="button"
              onClick={() => setTab('schema')}
              className={`flex-1 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                tab === 'schema' ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs' : 'text-[var(--text-muted)]'
              }`}
            >
              JSON Schema Check
            </button>
          </div>
          <textarea
            rows={13}
            aria-label="JSON"
            value={jsonIn}
            onChange={(e) => setJsonIn(e.target.value)}
            spellCheck={false}
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-xs font-mono outline-none focus:border-[var(--accent)]"
          />
        </>
      }
      right={
        tab === 'path' ? (
          <>
            <div>
              <label htmlFor="json-query-field-1" className="text-xs font-medium text-[var(--text-muted)] block mb-1">JSONPath</label>
              <input id="json-query-field-1"
                value={expr}
                onChange={(e) => setExpr(e.target.value)}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-xs font-mono outline-none focus:border-[var(--accent)]"
              />
            </div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[var(--text-muted)]">Result</span>
              <CopyButton text={pathResult.out} size="xs" />
            </div>
            {pathResult.error ? (
              <div className="p-3 rounded-lg bg-[var(--danger-soft)] text-[var(--danger)] text-xs font-mono">{pathResult.error}</div>
            ) : (
              <pre className="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-xs font-mono max-h-80 overflow-auto">
                {pathResult.out}
              </pre>
            )}
          </>
        ) : (
          <>
            <div>
              <label htmlFor="json-query-field-2" className="text-xs font-medium text-[var(--text-muted)] block mb-1">JSON Schema</label>
              <textarea id="json-query-field-2"
                rows={8}
                value={schemaIn}
                onChange={(e) => setSchemaIn(e.target.value)}
                spellCheck={false}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-xs font-mono outline-none focus:border-[var(--accent)]"
              />
            </div>
            {schemaResult?.parseError ? (
              <div className="p-3 rounded-lg bg-[var(--danger-soft)] text-[var(--danger)] text-xs font-mono">
                {schemaResult.parseError}
              </div>
            ) : schemaResult?.valid ? (
              <div className="p-3 rounded-lg bg-[var(--success-soft)] text-[var(--success)] text-xs font-semibold">
                {lang === 'id' ? 'Valid! JSON sesuai dengan schema.' : 'Valid! JSON matches the schema.'}
              </div>
            ) : (
              <div className="flex flex-col gap-1.5">
                {schemaResult?.errors.map((err, i) => (
                  <div key={i} className="p-2.5 rounded-lg bg-[var(--danger-soft)] text-[var(--danger)] text-xs font-mono">
                    {err.instanceLocation || '$'}: {err.error}
                  </div>
                ))}
              </div>
            )}
          </>
        )
      }
    />
  );
}
