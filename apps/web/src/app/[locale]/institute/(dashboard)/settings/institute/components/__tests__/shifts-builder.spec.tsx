import '@testing-library/jest-dom/vitest';
import { zodValidator } from '@roviq/i18n';
import { useAppForm } from '@roviq/ui';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import { describe, expect, it, vi } from 'vitest';
import messages from '../../../../../../../../../messages/en/instituteSettings.json';
import { renderWithProviders } from '../../../../../../../../__test-utils__/render-with-providers';
import { buildInstituteConfigSchema, type InstituteConfigFormValues } from '../../schemas';
import { ShiftsBuilder } from '../shifts-builder';

const copy = messages.config;
const v = messages.validation;
type Shifts = InstituteConfigFormValues['shifts'];

const MORNING = { name: 'Morning', start: '07:30', end: '13:00' };

function Harness({ shifts, onSubmit }: { shifts: Shifts; onSubmit: (s: Shifts) => void }) {
  const t = useTranslations('instituteSettings');
  const schema = useMemo(() => buildInstituteConfigSchema(t).pick({ shifts: true }), [t]);
  const form = useAppForm({
    defaultValues: { shifts },
    validators: { onChange: zodValidator(schema), onSubmit: zodValidator(schema) },
    onSubmit: ({ value }) => onSubmit(schema.parse(value).shifts),
  });
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <ShiftsBuilder form={form} />
      <button type="submit">Submit harness</button>
    </form>
  );
}

function setup(shifts: Shifts = [MORNING]) {
  const onSubmit = vi.fn();
  renderWithProviders(<Harness shifts={shifts} onSubmit={onSubmit} />);
  return onSubmit;
}

async function submitted(onSubmit: ReturnType<typeof setup>): Promise<Shifts> {
  await userEvent.click(screen.getByRole('button', { name: 'Submit harness' }));
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  return onSubmit.mock.calls[0][0];
}

describe('ShiftsBuilder', () => {
  it('adds a shift with its name and times', async () => {
    const onSubmit = setup();
    await userEvent.click(screen.getByRole('button', { name: copy.addShift }));
    await userEvent.type(screen.getAllByLabelText(copy.shiftName)[1], 'Evening');
    await userEvent.type(screen.getAllByLabelText(copy.shiftStart)[1], '13:30');
    await userEvent.type(screen.getAllByLabelText(copy.shiftEnd)[1], '18:00');

    expect(await submitted(onSubmit)).toEqual([
      MORNING,
      { name: 'Evening', start: '13:30', end: '18:00' },
    ]);
  });

  it('renames a shift', async () => {
    const onSubmit = setup();
    await userEvent.clear(screen.getByLabelText(copy.shiftName));
    await userEvent.type(screen.getByLabelText(copy.shiftName), 'Day');

    expect(await submitted(onSubmit)).toEqual([{ ...MORNING, name: 'Day' }]);
  });

  it('removes a shift', async () => {
    const onSubmit = setup();
    await userEvent.click(screen.getByRole('button', { name: copy.removeShift }));

    expect(screen.queryByLabelText(copy.shiftName)).not.toBeInTheDocument();
    expect(await submitted(onSubmit)).toEqual([]);
  });

  it('asks for the name, start and end of a new shift', async () => {
    const onSubmit = setup([]);
    await userEvent.click(screen.getByRole('button', { name: copy.addShift }));
    await userEvent.click(screen.getByRole('button', { name: 'Submit harness' }));

    for (const message of [v.shiftNameRequired, v.shiftStartRequired, v.shiftEndRequired]) {
      expect(await screen.findByText(message)).toBeInTheDocument();
    }
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
