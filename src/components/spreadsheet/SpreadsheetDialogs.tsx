import React, { useState } from 'react';
import { Keyboard, Replace, Search, X } from 'lucide-react';

export const FindReplaceModal: React.FC<{
  open: boolean;
  readOnly: boolean;
  onFindNext: (query: string) => number;
  onReplaceOne: (query: string, replacement: string) => boolean;
  onReplaceAll: (query: string, replacement: string) => number;
  onClose: () => void;
}> = ({ open, readOnly, onFindNext, onReplaceOne, onReplaceAll, onClose }) => {
  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const [status, setStatus] = useState('');

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Find and Replace"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-4"
    >
      <div className="w-full max-w-md bg-[#f4f6f9] border border-slate-300 rounded-xl p-5 shadow-xl space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <Search className="w-4 h-4 text-teal-700" />
            Find &amp; Replace
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close find and replace"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-3">
          <div>
            <label htmlFor="find-input" className="block text-xs font-medium text-slate-700 mb-1">
              Find text or formula
            </label>
            <input
              id="find-input"
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search value..."
              className="w-full min-h-[40px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          {!readOnly && (
            <div>
              <label htmlFor="replace-input" className="block text-xs font-medium text-slate-700 mb-1">
                Replace with
              </label>
              <input
                id="replace-input"
                type="text"
                value={replacement}
                onChange={(e) => setReplacement(e.target.value)}
                placeholder="Replacement text..."
                className="w-full min-h-[40px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
          )}

          {status && <p className="text-xs font-medium text-teal-800">{status}</p>}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
          <button
            type="button"
            disabled={!query.trim()}
            onClick={() => {
              const count = onFindNext(query);
              setStatus(count > 0 ? `Found ${count} matching cell(s).` : 'No matching cells found.');
            }}
            className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-40"
          >
            Find Next
          </button>
          {!readOnly && (
            <>
              <button
                type="button"
                disabled={!query.trim()}
                onClick={() => {
                  const replaced = onReplaceOne(query, replacement);
                  setStatus(replaced ? 'Replaced active cell.' : 'No match in active cell.');
                }}
                className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-40"
              >
                Replace
              </button>
              <button
                type="button"
                disabled={!query.trim()}
                onClick={() => {
                  const total = onReplaceAll(query, replacement);
                  setStatus(`Replaced ${total} cell(s).`);
                }}
                className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold disabled:opacity-40"
              >
                <Replace className="w-3.5 h-3.5" />
                Replace All
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export const ShortcutsModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  if (!open) return null;

  const shortcuts = [
    ['Arrow Keys / Tab / Enter', 'Navigate between cells'],
    ['Shift + Arrow Keys', 'Extend multi-cell selection'],
    ['Enter / Double-click / F2', 'Edit active cell'],
    ['Ctrl / Cmd + C', 'Copy selected range (TSV)'],
    ['Ctrl / Cmd + X', 'Cut selected range'],
    ['Ctrl / Cmd + V', 'Paste cells with formula ref shifting'],
    ['Ctrl / Cmd + Z / Y', 'Undo / Redo'],
    ['Ctrl / Cmd + B / I / U', 'Bold / Italic / Underline'],
    ['Ctrl / Cmd + F / H', 'Find & Replace'],
    ['Delete / Backspace', 'Clear selected cells'],
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard Shortcuts"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-4"
    >
      <div className="w-full max-w-md bg-[#f4f6f9] border border-slate-300 rounded-xl p-5 shadow-xl space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <Keyboard className="w-4 h-4 text-teal-700" />
            Keyboard Shortcuts
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close shortcuts help"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <dl className="divide-y divide-slate-200 text-xs">
          {shortcuts.map(([keys, desc]) => (
            <div key={keys} className="py-2 flex items-center justify-between gap-4">
              <dt className="font-mono font-medium text-slate-900">{keys}</dt>
              <dd className="text-slate-600 text-right">{desc}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
};
