'use client';

// The button every screen uses for printing and reprinting. It keeps its own count so the label can say «إعادة طباعة»
// after the first copy, and the screen never has to remember how many times the document went to the printer.
import { useEffect, useState } from 'react';
import { Printer } from 'lucide-react';
import { printDocument, printCount, type PrintKind } from '@/lib/print-document';

export default function PrintAction({ db, kind, reference, meta, firstLabel, className = 'secondary-action', disabled = false, onPrinted }: {
  db: any; kind: PrintKind; reference: string; meta?: Record<string, unknown>;
  firstLabel?: string; className?: string; disabled?: boolean; onPrinted?: (count: number) => void;
}) {
  const [count, setCount] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void printCount(db, kind, reference).then(n => { if (live) setCount(n); });
    return () => { live = false; };
  }, [db, kind, reference]);

  const reprint = (count || 0) > 0;
  return <span className="print-action">
    <button type="button" className={className} disabled={disabled || busy}
      onClick={async () => {
        setBusy(true);
        try {
          await printDocument(db, kind, reference, meta || {});
          const n = await printCount(db, kind, reference);
          setCount(n); onPrinted?.(n);
        } finally { setBusy(false); }
      }}>
      <Printer size={15} /> {reprint ? `إعادة طباعة ${firstLabel || 'المستند'}` : (firstLabel || 'طباعة')}
    </button>
    {count !== null && count > 0 && <span className="print-count">طُبعت {count} مرة</span>}
  </span>;
}
