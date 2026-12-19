'use client';

import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

/**
 * A short piece of text a person has to give before something sensitive: a refusal reason, a void reason, the name of a
 * new column. The browser's own prompt() cannot be styled, cannot refuse an empty answer before it closes, and on a
 * phone it arrives as a strip at the top of the screen that is easy to miss and easy to dismiss by accident. This is the
 * same dialog every other form in the console uses, with the same Escape and click-outside behaviour.
 */
export default function PromptModal({ title, label, hint, confirmLabel = 'تأكيد', minLength = 1, maxLength = 200, initial = '', multiline = false, onCancel, onSubmit }: {
  title: string;
  label: string;
  hint?: string;
  confirmLabel?: string;
  minLength?: number;
  maxLength?: number;
  initial?: string;
  multiline?: boolean;
  onCancel: () => void;
  onSubmit: (value: string) => void;
}) {
  const [value, setValue] = useState(initial);
  const field = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const tooShort = value.trim().length < minLength;

  useEffect(() => {
    field.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); onCancel(); } };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onCancel]);

  const submit = () => { if (!tooShort) onSubmit(value.trim()); };

  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
    <div className="form-modal" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" className="modal-close" onClick={onCancel} aria-label="إغلاق"><X size={18}/></button>
      <h2>{title}</h2>
      <form onSubmit={(event) => { event.preventDefault(); submit(); }}>
        <label className="form-field"><span>{label}</span>
          {multiline
            ? <textarea ref={(node) => { field.current = node; }} rows={3} maxLength={maxLength} value={value} onChange={(event) => setValue(event.target.value)} />
            : <input ref={(node) => { field.current = node; }} maxLength={maxLength} value={value} onChange={(event) => setValue(event.target.value)} />}
        </label>
        {hint && <p className="form-hint">{hint}</p>}
        <div className="model-row-actions">
          <button type="submit" className="primary-action" disabled={tooShort}>{confirmLabel}</button>
          <button type="button" className="secondary-action" onClick={onCancel}>إلغاء</button>
        </div>
      </form>
    </div>
  </div>;
}
