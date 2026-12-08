import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { hi } from 'react-day-picker/locale/hi';
import { describe, expect, it } from 'vitest';
import { Calendar } from '../calendar';

const month = new Date(2026, 11, 1);
const day = new Date(2026, 11, 15);

// The Hindi locale writes the 15th in Devanagari digits.
function dayButton(name: RegExp = /15/): HTMLElement {
  return screen.getByRole('button', { name });
}

describe('Calendar', () => {
  it('keeps the same day buttons when its parent renders again', () => {
    const { rerender } = render(<Calendar mode="single" month={month} selected={undefined} />);
    const before = dayButton();

    rerender(<Calendar mode="single" month={month} selected={day} />);

    expect(dayButton()).toBe(before);
  });

  it('dates each day button in the locale it is given', () => {
    render(<Calendar mode="single" month={month} locale={hi} />);

    expect(dayButton(/१५/)).toHaveAttribute('data-day', day.toLocaleDateString(hi.code));
  });
});
