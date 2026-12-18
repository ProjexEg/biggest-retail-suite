'use client';
import { useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

/**
 * A panel whose body is closed until someone asks for it. The console grew screens where the form above the table
 * pushed the table off the screen; a form is a thing you open when you have a document to write, not a header you
 * scroll past every time you come to look at the list.
 */
export function CollapsibleBox({ title, sub, children, defaultOpen = false, openLabel = 'إجراء جديد', className = 'data-panel mb-16', bodyClassName = 'pad-16' }: {
  title: string; sub?: string; children: ReactNode; defaultOpen?: boolean; openLabel?: string; className?: string; bodyClassName?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return <section className={className}>
    <div className="panel-heading">
      <div><b>{title}</b>{sub && <small>{sub}</small>}</div>
      <button type="button" className="collapse-toggle" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        {open ? 'إخفاء' : openLabel}
        <ChevronDown size={15} className={open ? 'chev open' : 'chev'}/>
      </button>
    </div>
    {open && <div className={bodyClassName}>{children}</div>}
  </section>;
}
