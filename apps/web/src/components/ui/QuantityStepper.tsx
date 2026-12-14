interface QuantityStepperProps {
  /** What is being counted, used in the button labels: "Add one VIP ticket". */
  label: string;
  value: number;
  max: number;
  onChange: (value: number) => void;
}

const buttonClass =
  'grid size-9 place-items-center rounded-full border border-slate-300 bg-white text-lg font-medium ' +
  'text-slate-700 transition hover:border-indigo-500 hover:text-indigo-600 ' +
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 ' +
  'disabled:cursor-not-allowed disabled:border-slate-200 disabled:text-slate-300';

export function QuantityStepper({ label, value, max, onChange }: QuantityStepperProps) {
  return (
    <div className="inline-flex items-center gap-2" role="group" aria-label={`${label} quantity`}>
      <button
        type="button"
        className={buttonClass}
        aria-label={`Remove one ${label} ticket`}
        disabled={value <= 0}
        onClick={() => {
          onChange(value - 1);
        }}
      >
        <span aria-hidden="true">−</span>
      </button>
      <output className="w-6 text-center text-base font-semibold tabular-nums text-slate-900">
        {value}
      </output>
      <button
        type="button"
        className={buttonClass}
        aria-label={`Add one ${label} ticket`}
        disabled={value >= max}
        onClick={() => {
          onChange(value + 1);
        }}
      >
        <span aria-hidden="true">+</span>
      </button>
    </div>
  );
}
