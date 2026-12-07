import '@testing-library/jest-dom/vitest';
import { zodValidator } from '@roviq/i18n';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { Button } from '../../components/ui/button';
import { Field, FieldSet } from '../../components/ui/field';
import { useAppForm } from '../use-app-form';

// jsdom has no layout; a style sheet gives every field a computed height to hold.
const sheet = document.createElement('style');
sheet.textContent = '[data-slot=field], [data-slot=field-set] { height: 52.5px; }';
beforeAll(() => document.head.append(sheet));
afterAll(() => sheet.remove());

const schema = z.object({ code: z.string().regex(/^[A-Z0-9]*$/, 'Letters and digits only') });

function CodeForm({ onSubmit }: { onSubmit: (code: string) => void }) {
  const form = useAppForm({
    defaultValues: { code: '' },
    validators: { onBlur: zodValidator(schema) },
    onSubmit: ({ value }) => onSubmit(value.code),
  });
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <form.AppField name="code">{(field) => <field.TextField label="Code" />}</form.AppField>
      <form.AppForm>
        <form.SubmitButton>Save</form.SubmitButton>
      </form.AppForm>
    </form>
  );
}

describe('a field during a press', () => {
  it('keeps its height while the press clears its error, and lets go at the click', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<CodeForm onSubmit={onSubmit} />);
    const input = screen.getByRole('textbox', { name: 'Code' });
    await user.type(input, 'bad!');
    await user.tab();
    expect(await screen.findByRole('alert')).toHaveTextContent('Letters and digits only');

    await user.clear(input);
    await user.type(input, 'R12');
    const field = screen.getByRole('group');
    const save = screen.getByRole('button', { name: 'Save' });

    // Pressing the button blurs the input; the blur validation removes the error line.
    await user.pointer({ keys: '[MouseLeft>]', target: save });
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(field.style.height).toBe('52.5px');

    await user.pointer({ keys: '[/MouseLeft]', target: save });
    expect(field.style.height).toBe('');
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith('R12'));
  });

  it('keeps the error wiring of the field unchanged', async () => {
    const user = userEvent.setup();
    render(<CodeForm onSubmit={vi.fn()} />);
    const input = screen.getByRole('textbox', { name: 'Code' });
    await user.type(input, 'bad!');
    await user.pointer({ keys: '[MouseLeft>]', target: screen.getByRole('button') });
    const alert = await screen.findByRole('alert');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input.getAttribute('aria-describedby')).toContain(alert.id);
  });

  it('does not hold the field that is pressed, nor anything on a press of another button', () => {
    render(
      <>
        <Field aria-label="Name" />
        <FieldSet aria-label="Address" />
        <Field aria-label="Actions">
          <Button>Next</Button>
        </Field>
      </>,
    );
    const next = screen.getByRole('button', { name: 'Next' });

    fireEvent.mouseDown(next, { button: 2 });
    expect(screen.getByRole('group', { name: 'Name' }).style.height).toBe('');

    fireEvent.mouseDown(next, { button: 0 });
    expect(screen.getByRole('group', { name: 'Name' }).style.height).toBe('52.5px');
    expect(screen.getByRole('group', { name: 'Address' }).style.height).toBe('52.5px');
    expect(screen.getByRole('group', { name: 'Actions' }).style.height).toBe('');
  });

  it('lets go when the press ends without a click', async () => {
    render(
      <>
        <Field aria-label="Name" />
        <Button>Next</Button>
      </>,
    );
    const name = screen.getByRole('group', { name: 'Name' });

    fireEvent.mouseDown(screen.getByRole('button', { name: 'Next' }), { button: 0 });
    expect(name.style.height).toBe('52.5px');
    fireEvent.mouseUp(document.body, { button: 0 });
    await waitFor(() => expect(name.style.height).toBe(''));
  });
});
