import { CombinedGraphQLErrors } from '@apollo/client/errors';
import '@testing-library/jest-dom/vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const createPlanMock = vi.fn();
const updatePlanMock = vi.fn();

vi.mock('../use-plans', () => ({
  useCreatePlan: () => [createPlanMock, { loading: false }],
  useUpdatePlan: () => [updatePlanMock, { loading: false }],
}));

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

import billingMessages from '../../../../../../../../messages/en/billing.json';
import commonMessages from '../../../../../../../../messages/en/common.json';
import { renderWithProviders } from '../../../../../../../__test-utils__/render-with-providers';
import { PlanFormDialog } from '../plan-form-dialog';

const messages = { billing: billingMessages, common: commonMessages };

describe('PlanFormDialog', () => {
  beforeEach(() => {
    window.localStorage.clear();
    createPlanMock.mockReset();
    updatePlanMock.mockReset();
  });

  afterEach(() => {
    window.localStorage.clear();
  });

  it('renders create-mode title and key sections when opened', () => {
    renderWithProviders(<PlanFormDialog open={true} onOpenChange={() => {}} plan={null} />, {
      messages,
    });

    expect(screen.getByRole('heading', { name: /create plan/i })).toBeInTheDocument();
    expect(screen.getByText(/basic information/i)).toBeInTheDocument();
  });

  it('renders at least one FieldInfoPopover trigger — regression guard for contextual help', async () => {
    renderWithProviders(<PlanFormDialog open={true} onOpenChange={() => {}} plan={null} />, {
      messages,
    });
    const triggers = document.querySelectorAll('[data-slot="field-info-trigger"]');
    expect(triggers.length).toBeGreaterThan(0);

    await userEvent.click(triggers[0] as HTMLElement);
    await waitFor(() => {
      expect(document.querySelector('[data-slot="field-info-content"]')).not.toBeNull();
    });
  });

  it('opens without crashing or "Maximum update depth exceeded" (regression)', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const { rerender } = renderWithProviders(
      <PlanFormDialog open={false} onOpenChange={() => {}} plan={null} />,
      { messages },
    );

    // Open the dialog — this is what previously triggered the loop.
    rerender(<PlanFormDialog open={true} onOpenChange={() => {}} plan={null} />);

    // waitFor polls until the form's effects have settled; any
    // "Maximum update depth exceeded" error is logged synchronously by React
    // during an infinite render loop, so if the assertion holds across the
    // poll window we know no loop occurred.
    await waitFor(() => {
      const updateLoopCalls = consoleErrorSpy.mock.calls.filter((call) =>
        String(call[0] ?? '').includes('Maximum update depth exceeded'),
      );
      expect(updateLoopCalls).toHaveLength(0);
      // Also assert the dialog is fully mounted so we know effects have run.
      expect(screen.getByRole('heading', { name: /create plan/i })).toBeInTheDocument();
    });

    consoleErrorSpy.mockRestore();
  });

  it('reopening the dialog does not trigger the update-depth loop', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const { rerender } = renderWithProviders(
      <PlanFormDialog open={true} onOpenChange={() => {}} plan={null} />,
      { messages },
    );
    rerender(<PlanFormDialog open={false} onOpenChange={() => {}} plan={null} />);
    rerender(<PlanFormDialog open={true} onOpenChange={() => {}} plan={null} />);

    await waitFor(() => {
      const updateLoopCalls = consoleErrorSpy.mock.calls.filter((call) =>
        String(call[0] ?? '').includes('Maximum update depth exceeded'),
      );
      expect(updateLoopCalls).toHaveLength(0);
      expect(screen.getByRole('heading', { name: /create plan/i })).toBeInTheDocument();
    });
    consoleErrorSpy.mockRestore();
  });

  it('renders a currency preview once the amount field has a value (HVJED)', async () => {
    // Regression guard for the missing `billing-plan-price-display` element
    // that caused the reseller UI e2e spec to fail — a component test here
    // catches the contract between the amount field and the preview without
    // needing a full browser.
    renderWithProviders(<PlanFormDialog open={true} onOpenChange={() => {}} plan={null} />, {
      messages,
    });

    // Preview is only rendered when amount > 0 — starts absent.
    expect(screen.queryByTestId('billing-plan-price-display')).not.toBeInTheDocument();

    const amount = screen.getByTestId('billing-plan-amount-input');
    await userEvent.clear(amount);
    await userEvent.type(amount, '99900');

    // `useFormatNumber().currency` renders ₹ + Indian numbering (99,900 not 99900).
    await waitFor(() => {
      const preview = screen.getByTestId('billing-plan-price-display');
      expect(preview).toBeInTheDocument();
      expect(preview).toHaveTextContent(/₹\s?99,900/);
    });
  });

  it('shows validation errors and does not call createPlan when blank', async () => {
    renderWithProviders(<PlanFormDialog open={true} onOpenChange={() => {}} plan={null} />, {
      messages,
    });

    // Submit button: "Create Plan" appears in the heading too, so prefer the
    // form's submit button. The dialog form ends with a Save/Submit button.
    const submitButtons = screen
      .getAllByRole('button', { name: /create plan/i })
      .filter((b) => (b as HTMLButtonElement).type === 'submit');
    expect(submitButtons.length).toBeGreaterThan(0);
    const submit = submitButtons[0];
    if (!submit) throw new Error('submit button missing');
    await userEvent.click(submit);

    // Validation should mark the EN name input as invalid (a11y) and block
    // the mutation. We don't pin the exact wording because the I18nInput
    // surfaces it via FieldError nested under each locale, and the exact
    // message belongs to the production i18nTextSchema.
    await waitFor(() => {
      const nameInputs = screen.getAllByPlaceholderText(/e\.g\. pro plan/i);
      const anyInvalid = nameInputs.some((el) => el.getAttribute('aria-invalid') === 'true');
      expect(anyInvalid).toBe(true);
    });
    expect(createPlanMock).not.toHaveBeenCalled();
  });

  it('makes a code from the English name when the code is left blank', async () => {
    createPlanMock.mockResolvedValue({ data: { createPlan: { id: 'p1' } } });
    renderWithProviders(<PlanFormDialog open={true} onOpenChange={() => {}} plan={null} />, {
      messages,
    });

    const [nameEn] = screen.getAllByPlaceholderText(/e\.g\. pro plan/i);
    await userEvent.type(nameEn as HTMLElement, 'Pro plan 2026');
    await userEvent.click(screen.getByTestId('billing-plan-submit-btn'));

    await waitFor(() => expect(createPlanMock).toHaveBeenCalledTimes(1));
    expect(createPlanMock.mock.calls[0][0].variables.input.code).toBe('PRO_PLAN_2026');
  });

  it('shows the code it made when that code is taken', async () => {
    createPlanMock.mockRejectedValue(
      new CombinedGraphQLErrors({
        data: null,
        errors: [{ message: 'rejected', extensions: { code: 'PLAN_CODE_DUPLICATE' } }],
      }),
    );
    renderWithProviders(<PlanFormDialog open={true} onOpenChange={() => {}} plan={null} />, {
      messages,
    });

    const [nameEn] = screen.getAllByPlaceholderText(/e\.g\. pro plan/i);
    await userEvent.type(nameEn as HTMLElement, 'Pro');
    await userEvent.click(screen.getByTestId('billing-plan-submit-btn'));

    expect(await screen.findByTestId('billing-plan-code-error')).toHaveTextContent(
      billingMessages.errors.PLAN_CODE_DUPLICATE,
    );
    expect(screen.getByTestId('billing-plan-code-input')).toHaveValue('PRO');
  });

  describe('server rejection on create', () => {
    function rejection(code: string) {
      return new CombinedGraphQLErrors({
        data: null,
        errors: [{ message: 'rejected', extensions: { code } }],
      });
    }

    async function submitFilledForm() {
      const [nameEn] = screen.getAllByPlaceholderText(/e\.g\. pro plan/i);
      if (!nameEn) throw new Error('name input missing');
      await userEvent.type(nameEn, 'Pro');
      await userEvent.type(screen.getByTestId('billing-plan-code-input'), 'PRO');
      const submit = screen
        .getAllByRole('button', { name: /create plan/i })
        .find((b) => (b as HTMLButtonElement).type === 'submit');
      if (!submit) throw new Error('submit button missing');
      await userEvent.click(submit);
    }

    beforeEach(() => vi.mocked(toast.error).mockClear());

    it('shows a duplicate plan code under the code field, focuses it and keeps the dialog open', async () => {
      createPlanMock.mockRejectedValue(rejection('PLAN_CODE_DUPLICATE'));
      const onOpenChange = vi.fn();
      renderWithProviders(<PlanFormDialog open={true} onOpenChange={onOpenChange} plan={null} />, {
        messages,
      });

      await submitFilledForm();

      const codeInput = screen.getByTestId('billing-plan-code-input');
      const error = await screen.findByTestId('billing-plan-code-error');
      expect(error).toHaveTextContent(billingMessages.errors.PLAN_CODE_DUPLICATE);
      expect(codeInput).toHaveAttribute('aria-invalid', 'true');
      expect(codeInput).toHaveFocus();
      expect(codeInput).toHaveValue('PRO');
      expect(toast.error).not.toHaveBeenCalled();
      expect(onOpenChange).not.toHaveBeenCalled();

      await userEvent.type(codeInput, '2');
      await waitFor(() =>
        expect(screen.queryByTestId('billing-plan-code-error')).not.toBeInTheDocument(),
      );
      createPlanMock.mockResolvedValue({ data: { createPlan: { id: 'p1' } } });
      await userEvent.click(screen.getByTestId('billing-plan-submit-btn'));
      await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    });

    it('keeps the error toast for any other failure', async () => {
      createPlanMock.mockRejectedValue(rejection('INTERNAL_SERVER_ERROR'));
      renderWithProviders(<PlanFormDialog open={true} onOpenChange={() => {}} plan={null} />, {
        messages,
      });

      await submitFilledForm();

      await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
      expect(screen.queryByTestId('billing-plan-code-error')).not.toBeInTheDocument();
    });
  });
});
