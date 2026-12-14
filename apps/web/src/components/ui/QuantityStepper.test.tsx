import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { QuantityStepper } from './QuantityStepper.tsx';

function setup(props: { value: number; max: number }) {
  const onChange = vi.fn<(value: number) => void>();
  render(<QuantityStepper label="VIP" value={props.value} max={props.max} onChange={onChange} />);
  return {
    onChange,
    add: screen.getByRole('button', { name: 'Add one VIP ticket' }),
    remove: screen.getByRole('button', { name: 'Remove one VIP ticket' }),
  };
}

describe('QuantityStepper', () => {
  it('shows the current quantity', () => {
    setup({ value: 3, max: 8 });

    expect(screen.getByRole('status')).toHaveTextContent('3');
  });

  it('asks for one more when Add is pressed', async () => {
    const { onChange, add } = setup({ value: 3, max: 8 });

    await userEvent.click(add);

    expect(onChange).toHaveBeenCalledExactlyOnceWith(4);
  });

  it('asks for one fewer when Remove is pressed', async () => {
    const { onChange, remove } = setup({ value: 3, max: 8 });

    await userEvent.click(remove);

    expect(onChange).toHaveBeenCalledExactlyOnceWith(2);
  });

  it('cannot go below zero', () => {
    const { remove, add } = setup({ value: 0, max: 8 });

    expect(remove).toBeDisabled();
    expect(add).toBeEnabled();
  });

  it('cannot go above the maximum', () => {
    const { remove, add } = setup({ value: 8, max: 8 });

    expect(add).toBeDisabled();
    expect(remove).toBeEnabled();
  });

  it('is fully disabled when nothing can be selected', () => {
    const { remove, add } = setup({ value: 0, max: 0 });

    expect(add).toBeDisabled();
    expect(remove).toBeDisabled();
  });
});
