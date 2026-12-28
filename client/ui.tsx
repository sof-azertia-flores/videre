import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronDown, X } from 'lucide-react';
import type { Edition } from '../shared/model.ts';
import { follow } from './navigation.ts';

export function Brand() {
  return (
    <a className="brand" href="/" onClick={follow} aria-label="Videre home">
      <svg viewBox="0 0 36 32" width="36" height="32" fill="currentColor" aria-hidden="true">
        <path d="M17 29C13 24 7 22 1 22V6c6 0 13 3 16 8zM19 29c4-5 10-7 16-7V6c-6 0-13 3-16 8z" />
        <path d="M17 11C14 7 11 5 6 4V1c5 1 9 5 11 8zM19 11c3-4 6-6 11-7V1c-5 1-9 5-11 8zM1 24c6 .4 11 2 15 6C10 27 6 27 1 27zm34 0c-6 .4-11 2-15 6 6-3 10-3 15-3z" />
      </svg>
      <span>Videre</span>
    </a>
  );
}

export function Cover({ edition, small = false }: { edition: Edition; small?: boolean }) {
  const [failed, setFailed] = useState(false);
  const color = ['#1b4140', '#a5402a', '#283955', '#5a3846', '#65564a', '#826134'][
    edition.title.codePointAt(0)! % 6
  ];
  return (
    <div className={'cover' + (small ? ' small' : '')} aria-hidden="true">
      {edition.cover && !failed ? (
        <img src={edition.cover} alt="" onError={() => setFailed(true)} />
      ) : (
        <div className="type-cover" style={{ backgroundColor: color }}>
          <span className="type-ornament" />
          <strong>{edition.title}</strong>
          <i />
          <span>{edition.author}</span>
        </div>
      )}
    </div>
  );
}

export function Dialog({
  title,
  onClose,
  children,
  className = '',
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    const node = ref.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={heading}
      className={className}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === ref.current) {
          const box = ref.current.getBoundingClientRect();
          if (
            event.clientX < box.left ||
            event.clientX > box.right ||
            event.clientY < box.top ||
            event.clientY > box.bottom
          )
            onClose();
        }
      }}
    >
      <div className="dialog-head">
        <h2 id={heading}>{title}</h2>
        <button className="icon" onClick={onClose} aria-label="Close">
          <X />
        </button>
      </div>
      {children}
    </dialog>
  );
}

interface Option<T extends string> {
  label: string;
  value: T;
  count?: number;
}
export function Select<T extends string>({
  name,
  value,
  options,
  onChange,
  icon,
  compact = false,
}: {
  name: string;
  value: T;
  options: Option<T>[];
  onChange: (value: T) => void;
  icon?: ReactNode;
  compact?: boolean;
}) {
  const current = options.find((o) => o.value === value);
  return (
    <label className={'select' + (compact ? ' compact' : '')}>
      {icon}
      <span>{current?.label}</span>
      <ChevronDown size={15} />
      <select aria-label={name} value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
            {o.count === undefined ? '' : ' (' + o.count + ')'}
          </option>
        ))}
      </select>
    </label>
  );
}

export function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setManual(true);
    }
  }
  return manual ? (
    <input
      className="copy-value"
      aria-label={label}
      value={value}
      readOnly
      onFocus={(e) => e.target.select()}
      autoFocus
    />
  ) : (
    <button type="button" className="secondary slim" onClick={copy}>
      {copied ? (
        <>
          <Check size={15} />
          Copied
        </>
      ) : (
        label
      )}
    </button>
  );
}
