import React from 'react';
import { Minus, Plus } from 'lucide-react';
import { quantityStep, roundQuantity } from '../utils/stockUnits';

interface Props {
  /** Item name, for screen readers. */
  label: string;
  /** null shows an empty field. */
  value: number | null;
  unit: string;
  /** `typed` is true for keyboard input, false for a tap on +/-. */
  onChange: (value: number | null, typed: boolean) => void;
  /** The number field was left, or Enter was pressed. */
  onCommit?: () => void;
  disabled?: boolean;
  large?: boolean;
}

/** [-] number [+], with a number field that can also be typed in. */
const QuantityStepper: React.FC<Props> = ({ label, value, unit, onChange, onCommit, disabled, large }) => {
  const step = (direction: 1 | -1) =>
    onChange(Math.max(0, roundQuantity((value ?? 0) + direction * quantityStep(unit))), false);
  const button = `${large ? 'w-14 h-14' : 'w-11 h-11'} flex-shrink-0 flex items-center justify-center text-[#37352f] hover:bg-[#f7f6f3] active:bg-[#e9e9e7] disabled:opacity-30`;

  return (
    <div className={`flex items-center border rounded-lg bg-white overflow-hidden ${value === null ? 'border-[#e0a458]' : 'border-[#e9e9e7]'}`}>
      <button type="button" onClick={() => step(-1)} disabled={disabled || !value} aria-label={`Less ${label}`} className={button}>
        <Minus className="w-5 h-5" />
      </button>
      <input
        type="number"
        inputMode="decimal"
        min="0"
        step="any"
        aria-label={`${label} quantity`}
        value={value ?? ''}
        disabled={disabled}
        onFocus={e => e.target.select()}
        onChange={e => {
          const next = parseFloat(e.target.value);
          onChange(Number.isFinite(next) ? Math.max(0, next) : null, true);
        }}
        onBlur={onCommit}
        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
        className={`min-w-0 flex-1 text-center font-bold text-[#37352f] bg-transparent focus:outline-none focus:bg-[#f7f6f3] [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none ${large ? 'h-14 text-3xl' : 'h-11 text-lg'}`}
      />
      <button type="button" onClick={() => step(1)} disabled={disabled} aria-label={`More ${label}`} className={button}>
        <Plus className="w-5 h-5" />
      </button>
    </div>
  );
};

export default QuantityStepper;
