import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DataCard, type DataCardProps } from '../data-card';

afterEach(cleanup);

function renderCard(props: Partial<DataCardProps> = {}) {
  render(
    <NextIntlClientProvider locale="hi" messages={{}}>
      <DataCard title="Asha Rao" {...props} />
    </NextIntlClientProvider>,
  );
}

describe('DataCard', () => {
  it('opens the row in the current language from its title', () => {
    renderCard({ href: '/people/staff/s1' });
    expect(screen.getByRole('link', { name: 'Asha Rao' })).toHaveAttribute(
      'href',
      '/hi/people/staff/s1',
    );
  });

  it('is no link without a target', () => {
    renderCard();
    expect(screen.getByText('Asha Rao')).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('names each field', () => {
    renderCard({ fields: [{ label: 'Code', value: 'A-1' }], subtitle: 'EMP-7', badge: 'Active' });
    expect(screen.getByRole('term')).toHaveTextContent('Code');
    expect(screen.getByRole('definition')).toHaveTextContent('A-1');
    expect(screen.getByText('EMP-7')).toBeInTheDocument();
    expect(screen.getByText('Active')).toBeInTheDocument();
  });

  it('keeps the checkbox and the actions outside the link', async () => {
    const onAction = vi.fn();
    renderCard({
      href: '/people/staff/s1',
      selection: <input type="checkbox" aria-label="Select" />,
      actions: (
        <button type="button" onClick={onAction}>
          Enrol
        </button>
      ),
    });
    const link = within(screen.getByRole('link'));
    expect(link.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(link.queryByRole('button')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Enrol' }));
    expect(onAction).toHaveBeenCalledTimes(1);
  });
});
