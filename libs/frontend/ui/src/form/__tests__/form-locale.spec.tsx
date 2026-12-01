import '@testing-library/jest-dom/vitest';
import { zodValidator } from '@roviq/i18n';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { FormLocaleProvider } from '../form-locale';
import { useAppForm } from '../use-app-form';

const REQUIRED: Record<string, string> = { en: 'Name is required', hi: 'नाम ज़रूरी है' };

function Harness({ locale, onSubmit }: { locale: string; onSubmit: () => void }) {
  const schema = z.object({ name: z.string().min(1, REQUIRED[locale]), other: z.string() });
  const form = useAppForm({
    defaultValues: { name: '', other: '' },
    validators: { onChange: zodValidator(schema), onSubmit: zodValidator(schema) },
    onSubmit,
  });
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <form.AppField name="name">
        {(field) => <field.TextField label="Name" testId="name" errorTestId="name-error" />}
      </form.AppField>
      <form.AppField name="other">
        {(field) => <field.TextField label="Other" testId="other" />}
      </form.AppField>
      <button type="submit">Save</button>
    </form>
  );
}

function page(locale: string, onSubmit = vi.fn()) {
  return (
    <FormLocaleProvider value={locale}>
      <Harness locale={locale} onSubmit={onSubmit} />
    </FormLocaleProvider>
  );
}

describe('a form when the language of the page changes', () => {
  it('should show the errors of a refused submit in the new language, without submitting', async () => {
    const onSubmit = vi.fn();
    const { rerender } = render(page('en', onSubmit));
    await userEvent.click(screen.getByText('Save'));
    expect(screen.getByTestId('name-error')).toHaveTextContent(REQUIRED.en);

    rerender(page('hi', onSubmit));

    expect(await screen.findByText(REQUIRED.hi)).toBeInTheDocument();
    expect(screen.queryByText(REQUIRED.en)).not.toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('should refuse a later submit in the new language', async () => {
    const { rerender } = render(page('en'));
    await userEvent.type(screen.getByTestId('other'), 'x');

    rerender(page('hi'));
    await userEvent.click(screen.getByText('Save'));

    expect(await screen.findByText(REQUIRED.hi)).toBeInTheDocument();
  });

  it('should show no error on a form nobody touched', () => {
    const { rerender } = render(page('en'));

    rerender(page('hi'));

    expect(screen.queryByTestId('name-error')).not.toBeInTheDocument();
  });
});
