import { useId } from 'react';
import type { PaymentToken } from '../../api/types.ts';

const OUTCOMES: { token: PaymentToken; label: string; hint: string }[] = [
  { token: 'tok_approve', label: 'Approve payment', hint: 'The booking is confirmed.' },
  { token: 'tok_decline', label: 'Decline payment', hint: 'The tickets go back on sale.' },
  {
    token: 'tok_timeout',
    label: 'Payment provider does not respond',
    hint: 'The hold is kept so you can try again.',
  },
];

interface PaymentSimulatorProps {
  value: PaymentToken;
  onChange: (token: PaymentToken) => void;
  disabled: boolean;
}

/** No real payment provider is connected: the buyer picks how the simulated payment turns out. */
export function PaymentSimulator({ value, onChange, disabled }: PaymentSimulatorProps) {
  const name = useId();

  return (
    <fieldset disabled={disabled} className="space-y-2">
      <legend className="text-sm font-semibold text-slate-900">Simulated payment result</legend>
      {OUTCOMES.map((outcome) => (
        <label
          key={outcome.token}
          className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm transition ${
            value === outcome.token
              ? 'border-indigo-400 bg-indigo-50'
              : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <input
            type="radio"
            className="mt-0.5 accent-indigo-600"
            name={name}
            value={outcome.token}
            checked={value === outcome.token}
            aria-label={outcome.label}
            onChange={() => {
              onChange(outcome.token);
            }}
          />
          <span>
            <span className="block font-medium text-slate-900">{outcome.label}</span>
            <span className="block text-slate-600">{outcome.hint}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
