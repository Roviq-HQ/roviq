import '@testing-library/jest-dom/vitest';
import { zodValidator } from '@roviq/i18n';
import { useAppForm } from '@roviq/ui';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import { describe, expect, it, vi } from 'vitest';
import messages from '../../../../../../../../../messages/en/instituteSettings.json';
import { renderWithProviders } from '../../../../../../../../__test-utils__/render-with-providers';
import { buildInstituteConfigSchema, type InstituteConfigFormValues } from '../../schemas';
import { TermStructureBuilder } from '../term-structure-builder';

const copy = messages.config;
const v = messages.validation;
type Terms = InstituteConfigFormValues['termStructure'];

const TERM_1 = { label: 'Term 1', startDate: '2026-04-01', endDate: '2026-09-30' };

function Harness({ terms, onSubmit }: { terms: Terms; onSubmit: (t: Terms) => void }) {
  const t = useTranslations('instituteSettings');
  const schema = useMemo(() => buildInstituteConfigSchema(t).pick({ termStructure: true }), [t]);
  const form = useAppForm({
    defaultValues: { termStructure: terms },
    validators: { onChange: zodValidator(schema), onSubmit: zodValidator(schema) },
    onSubmit: ({ value }) => onSubmit(schema.parse(value).termStructure),
  });
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <TermStructureBuilder form={form} />
      <button type="submit">Submit harness</button>
    </form>
  );
}

function setup(terms: Terms = [TERM_1]) {
  const onSubmit = vi.fn();
  renderWithProviders(<Harness terms={terms} onSubmit={onSubmit} />);
  return onSubmit;
}

const submit = () => userEvent.click(screen.getByRole('button', { name: 'Submit harness' }));

async function submitted(onSubmit: ReturnType<typeof setup>): Promise<Terms> {
  await submit();
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  return onSubmit.mock.calls[0][0];
}

// A date input takes its value whole, as the browser's date picker sets it.
function pickDate(input: HTMLElement, value: string) {
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
}

describe('TermStructureBuilder', () => {
  it('adds a term with its name and dates', async () => {
    const onSubmit = setup();
    await userEvent.click(screen.getByRole('button', { name: copy.addTerm }));
    await userEvent.type(screen.getAllByLabelText(copy.termLabel)[1], 'Term 2');
    pickDate(screen.getAllByLabelText(copy.termStartDate)[1], '2026-10-01');
    pickDate(screen.getAllByLabelText(copy.termEndDate)[1], '2027-03-31');

    expect(await submitted(onSubmit)).toEqual([
      TERM_1,
      { label: 'Term 2', startDate: '2026-10-01', endDate: '2027-03-31' },
    ]);
  });

  it('changes the end of a term', async () => {
    const onSubmit = setup();
    pickDate(screen.getByLabelText(copy.termEndDate), '2026-10-15');

    expect(await submitted(onSubmit)).toEqual([{ ...TERM_1, endDate: '2026-10-15' }]);
  });

  it('removes a term', async () => {
    const onSubmit = setup();
    await userEvent.click(screen.getByRole('button', { name: copy.removeTerm }));

    expect(screen.queryByLabelText(copy.termLabel)).not.toBeInTheDocument();
    expect(await submitted(onSubmit)).toEqual([]);
  });

  it('asks for the name and both dates of a new term', async () => {
    const onSubmit = setup([]);
    await userEvent.click(screen.getByRole('button', { name: copy.addTerm }));
    await submit();

    for (const message of [v.termNameRequired, v.termStartRequired, v.termEndRequired]) {
      expect(await screen.findByText(message)).toBeInTheDocument();
    }
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('refuses a term that ends before it starts', async () => {
    const onSubmit = setup();
    pickDate(screen.getByLabelText(copy.termEndDate), '2026-03-31');
    await submit();

    expect(await screen.findByText(v.termEndBeforeStart)).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
