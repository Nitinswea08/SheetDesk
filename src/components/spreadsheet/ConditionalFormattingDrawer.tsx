import React, { useState } from 'react';
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2, X } from 'lucide-react';
import type { ConditionalFormatRule, ConditionalRuleType } from '../../types/index.ts';

interface ConditionalFormattingDrawerProps {
  open: boolean;
  rules: ConditionalFormatRule[];
  defaultRange: string;
  readOnly: boolean;
  onChangeRules: (rules: ConditionalFormatRule[]) => void;
  onClose: () => void;
}

const RULE_TYPE_LABELS: Record<ConditionalRuleType, string> = {
  greater_than: 'Greater than',
  less_than: 'Less than',
  equal_to: 'Equal to',
  between: 'Between',
  contains_text: 'Contains text',
  starts_with: 'Starts with',
  duplicate_values: 'Duplicate values',
  is_blank: 'Is blank',
  is_not_blank: 'Is not blank',
  formula: 'Custom formula',
  color_scale: 'Color scale (3-point)',
  data_bar: 'Data bars',
};

function needsValue1(t: ConditionalRuleType): boolean {
  return ['greater_than', 'less_than', 'equal_to', 'between', 'contains_text', 'starts_with'].includes(t);
}

export const ConditionalFormattingDrawer: React.FC<ConditionalFormattingDrawerProps> = ({
  open,
  rules,
  defaultRange,
  readOnly,
  onChangeRules,
  onClose,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);

  const [name, setName] = useState('');
  const [range, setRange] = useState(defaultRange || 'A1:H20');
  const [type, setType] = useState<ConditionalRuleType>('greater_than');
  const [value1, setValue1] = useState('100');
  const [value2, setValue2] = useState('500');
  const [formula, setFormula] = useState('=B>100');
  const [applyToRow, setApplyToRow] = useState(false);
  const [textColor, setTextColor] = useState('#065f46');
  const [backgroundColor, setBackgroundColor] = useState('#d1fae5');
  const [bold, setBold] = useState(true);
  const [italic, setItalic] = useState(false);
  const [barColor, setBarColor] = useState('#0d9488');

  if (!open) return null;

  const openNewForm = () => {
    setEditingId(null);
    setName('');
    setRange(defaultRange || 'A1:H20');
    setType('greater_than');
    setValue1('100');
    setValue2('500');
    setFormula('=B>100');
    setApplyToRow(false);
    setTextColor('#065f46');
    setBackgroundColor('#d1fae5');
    setBold(true);
    setItalic(false);
    setBarColor('#0d9488');
    setShowForm(true);
  };

  const openEditForm = (rule: ConditionalFormatRule) => {
    setEditingId(rule.id);
    setName(rule.name);
    setRange(rule.range);
    setType(rule.type);
    setValue1(rule.value1 || '');
    setValue2(rule.value2 || '');
    setFormula(rule.formula || '');
    setApplyToRow(rule.applyToRow);
    setTextColor(rule.textColor || '#065f46');
    setBackgroundColor(rule.backgroundColor || '#d1fae5');
    setBold(Boolean(rule.bold));
    setItalic(Boolean(rule.italic));
    setBarColor(rule.barColor || '#0d9488');
    setShowForm(true);
  };

  const handleSaveRule = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanRange = range.trim().toUpperCase() || 'A1:H20';
    const nextRule: ConditionalFormatRule = {
      id: editingId || `cf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: name.trim() || `${RULE_TYPE_LABELS[type]} (${cleanRange})`,
      range: cleanRange,
      applyToRow: type === 'color_scale' || type === 'data_bar' ? false : applyToRow,
      type,
      value1: needsValue1(type) ? value1 : undefined,
      value2: type === 'between' ? value2 : undefined,
      formula: type === 'formula' ? formula : undefined,
      textColor: type === 'color_scale' || type === 'data_bar' ? undefined : textColor,
      backgroundColor: type === 'color_scale' || type === 'data_bar' ? undefined : backgroundColor,
      bold: type === 'color_scale' || type === 'data_bar' ? false : bold,
      italic: type === 'color_scale' || type === 'data_bar' ? false : italic,
      barColor: type === 'data_bar' ? barColor : undefined,
      scaleMinColor: type === 'color_scale' ? '#fecaca' : undefined,
      scaleMidColor: type === 'color_scale' ? '#fef08a' : undefined,
      scaleMaxColor: type === 'color_scale' ? '#bbf7d0' : undefined,
      priority: editingId
        ? rules.find((r) => r.id === editingId)?.priority ?? rules.length + 1
        : rules.length + 1,
      enabled: true,
    };

    if (editingId) {
      onChangeRules(rules.map((r) => (r.id === editingId ? nextRule : r)));
    } else {
      onChangeRules([...rules, nextRule]);
    }
    setShowForm(false);
    setEditingId(null);
  };

  const movePriority = (index: number, delta: -1 | 1) => {
    const sorted = [...rules].sort((a, b) => a.priority - b.priority);
    const target = index + delta;
    if (target < 0 || target >= sorted.length) return;
    [sorted[index], sorted[target]] = [sorted[target], sorted[index]];
    onChangeRules(sorted.map((r, i) => ({ ...r, priority: i + 1 })));
  };

  const sortedRules = [...rules].sort((a, b) => a.priority - b.priority);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Conditional Formatting Rules"
      className="fixed inset-0 z-50 flex items-end md:items-stretch md:justify-end bg-slate-900/45 backdrop-blur-xs"
    >
      <div className="w-full md:w-[420px] max-h-[85vh] md:max-h-full bg-[#f4f6f9] border-t md:border-t-0 md:border-l border-slate-300 rounded-t-2xl md:rounded-none flex flex-col shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-300 shrink-0">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Conditional Formatting
            </h2>
            <p className="text-xs text-slate-600">
              {rules.length} {rules.length === 1 ? 'rule' : 'rules'} · Lower priority number wins
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close conditional formatting"
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {showForm ? (
            <form onSubmit={handleSaveRule} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-800 mb-1">
                  Rule Label
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. High Margin Rows"
                  className="w-full min-h-[40px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm text-slate-900"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-800 mb-1">
                    Apply to Range
                  </label>
                  <input
                    type="text"
                    required
                    value={range}
                    onChange={(e) => setRange(e.target.value)}
                    placeholder="A1:E20"
                    className="w-full min-h-[40px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm font-mono text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-800 mb-1">
                    Condition Type
                  </label>
                  <select
                    value={type}
                    onChange={(e) => setType(e.target.value as ConditionalRuleType)}
                    className="w-full min-h-[40px] px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-sm text-slate-900"
                  >
                    {Object.entries(RULE_TYPE_LABELS).map(([k, lbl]) => (
                      <option key={k} value={k}>
                        {lbl}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {needsValue1(type) && (
                <div className={type === 'between' ? 'grid grid-cols-2 gap-3' : ''}>
                  <div>
                    <label className="block text-xs font-medium text-slate-800 mb-1">
                      {type === 'between' ? 'Minimum Value' : 'Value'}
                    </label>
                    <input
                      type="text"
                      required
                      value={value1}
                      onChange={(e) => setValue1(e.target.value)}
                      className="w-full min-h-[40px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm text-slate-900"
                    />
                  </div>
                  {type === 'between' && (
                    <div>
                      <label className="block text-xs font-medium text-slate-800 mb-1">
                        Maximum Value
                      </label>
                      <input
                        type="text"
                        required
                        value={value2}
                        onChange={(e) => setValue2(e.target.value)}
                        className="w-full min-h-[40px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm text-slate-900"
                      />
                    </div>
                  )}
                </div>
              )}

              {type === 'formula' && (
                <div>
                  <label className="block text-xs font-medium text-slate-800 mb-1">
                    Formula Condition (e.g. =C&gt;100 or =B=&quot;Paid&quot;)
                  </label>
                  <input
                    type="text"
                    required
                    value={formula}
                    onChange={(e) => setFormula(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm font-mono text-slate-900"
                  />
                </div>
              )}

              {type !== 'color_scale' && type !== 'data_bar' && (
                <>
                  <label className="flex items-center gap-2.5 text-sm text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={applyToRow}
                      onChange={(e) => setApplyToRow(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                    />
                    <span>Highlight entire row when condition matches</span>
                  </label>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-800 mb-1">
                        Text Color
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={textColor}
                          onChange={(e) => setTextColor(e.target.value)}
                          className="w-9 h-9 rounded border border-slate-300 cursor-pointer"
                        />
                        <span className="text-xs font-mono text-slate-600">
                          {textColor}
                        </span>
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-800 mb-1">
                        Fill Color
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={backgroundColor}
                          onChange={(e) => setBackgroundColor(e.target.value)}
                          className="w-9 h-9 rounded border border-slate-300 cursor-pointer"
                        />
                        <span className="text-xs font-mono text-slate-600">
                          {backgroundColor}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-4">
                    <label className="flex items-center gap-2 text-sm text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={bold}
                        onChange={(e) => setBold(e.target.checked)}
                        className="w-4 h-4 rounded border-slate-300 text-teal-700"
                      />
                      <span className="font-bold">Bold</span>
                    </label>
                    <label className="flex items-center gap-2 text-sm text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={italic}
                        onChange={(e) => setItalic(e.target.checked)}
                        className="w-4 h-4 rounded border-slate-300 text-teal-700"
                      />
                      <span className="italic">Italic</span>
                    </label>
                  </div>

                  <div
                    className="rounded-lg border border-slate-300 px-3 py-2 text-xs text-center"
                    style={{
                      backgroundColor,
                      color: textColor,
                      fontWeight: bold ? 700 : 400,
                      fontStyle: italic ? 'italic' : 'normal',
                    }}
                  >
                    Preview formatted cell
                  </div>
                </>
              )}

              {type === 'data_bar' && (
                <div>
                  <label className="block text-xs font-medium text-slate-800 mb-1">
                    Data Bar Accent Color
                  </label>
                  <input
                    type="color"
                    value={barColor}
                    onChange={(e) => setBarColor(e.target.value)}
                    className="w-10 h-9 rounded border border-slate-300 cursor-pointer"
                  />
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowForm(false);
                    setEditingId(null);
                  }}
                  className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold"
                >
                  {editingId ? 'Update Rule' : 'Save Rule'}
                </button>
              </div>
            </form>
          ) : (
            <>
              {!readOnly && (
                <button
                  type="button"
                  onClick={openNewForm}
                  className="w-full inline-flex items-center justify-center gap-2 min-h-[42px] px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  Add Formatting Rule
                </button>
              )}

              {sortedRules.length === 0 ? (
                <p className="text-sm text-slate-600 text-center py-8">
                  No conditional formatting rules on this worksheet yet.
                </p>
              ) : (
                <div className="space-y-3">
                  {sortedRules.map((rule, idx) => (
                    <div
                      key={rule.id}
                      className="rounded-lg border border-slate-300 p-3.5 space-y-2.5 bg-white"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900 truncate">
                            {idx + 1}. {rule.name}
                          </p>
                          <p className="text-xs text-slate-600 font-mono">
                            {rule.range} · {RULE_TYPE_LABELS[rule.type]}
                            {rule.applyToRow ? ' · Entire Row' : ''}
                          </p>
                        </div>
                        <div
                          className="w-6 h-6 rounded border border-slate-300 shrink-0"
                          style={{
                            backgroundColor:
                              rule.backgroundColor || rule.barColor || '#bbf7d0',
                          }}
                        />
                      </div>

                      {!readOnly && (
                        <div className="flex items-center justify-between pt-2 border-t border-slate-200">
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => movePriority(idx, -1)}
                              aria-label="Move rule higher priority"
                              className="p-1.5 rounded text-slate-600 hover:bg-slate-200 disabled:opacity-30"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === sortedRules.length - 1}
                              onClick={() => movePriority(idx, 1)}
                              aria-label="Move rule lower priority"
                              className="p-1.5 rounded text-slate-600 hover:bg-slate-200 disabled:opacity-30"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditForm(rule)}
                              aria-label={`Edit rule ${rule.name}`}
                              className="p-1.5 rounded text-slate-600 hover:bg-slate-200"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onChangeRules(
                                  sortedRules
                                    .filter((r) => r.id !== rule.id)
                                    .map((r, i) => ({ ...r, priority: i + 1 }))
                                )
                              }
                              aria-label={`Delete rule ${rule.name}`}
                              className="p-1.5 rounded text-slate-600 hover:text-red-700 hover:bg-red-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
