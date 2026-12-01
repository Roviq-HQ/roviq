import '@testing-library/jest-dom/vitest';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { act, screen, waitFor } from '@testing-library/react';
import { controlledLink } from '@web/__test-utils__/controlled-link';
import { renderWithProviders } from '@web/__test-utils__/render-with-providers';
import { describe, expect, it, vi } from 'vitest';
import messages from '../../../../../../../../messages/en/resellerInstitutes.json';
import { SetupProgress } from '../setup-progress';

const copy = messages.setup;
const PROGRESS = 'ResellerInstituteSetupProgress';
const box = () => screen.getByTestId(testIds.resellerInstituteDetail.setupProgress);

function setup(setupStatus: 'PENDING' | 'COMPLETED' | 'FAILED' = 'PENDING') {
  const server = controlledLink();
  const onEnd = vi.fn();
  renderWithProviders(<SetupProgress instituteId="i1" setupStatus={setupStatus} onEnd={onEnd} />, {
    apolloLink: server.link,
  });
  const step = (step: string, status: string, completedSteps: number) =>
    act(() =>
      server.deliver(PROGRESS, {
        resellerInstituteSetupProgress: {
          __typename: 'SetupProgressModel',
          instituteId: 'i1',
          step,
          status,
          completedSteps,
          totalSteps: 5,
        },
      }),
    );
  return { server, onEnd, step };
}

describe('SetupProgress of a reseller (ROV-190)', () => {
  it('waits, then follows each step in words', async () => {
    const { server, step, onEnd } = setup();
    expect(box()).toHaveTextContent(copy.waiting);
    await waitFor(() => expect(server.count(PROGRESS)).toBe(1));

    step('configuration', 'IN_PROGRESS', 2);

    await waitFor(() => expect(box()).toHaveTextContent('2 of 5 steps done'));
    expect(box()).toHaveTextContent(copy.steps.configuration);
    expect(screen.getByRole('progressbar', { name: copy.running })).toBeInTheDocument();
    expect(onEnd).not.toHaveBeenCalled();
  });

  it('shows a step it has no words for by its number', async () => {
    const { server, step } = setup();
    await waitFor(() => expect(server.count(PROGRESS)).toBe(1));

    step('brand_new_step', 'IN_PROGRESS', 3);

    await waitFor(() => expect(box()).toHaveTextContent('3 of 5 steps done'));
    expect(box()).not.toHaveTextContent('brand_new_step');
  });

  it.each([
    ['complete', 'COMPLETED'],
    ['infrastructure', 'FAILED'],
  ])('reads the institute again after %s %s', async (name, status) => {
    const { server, step, onEnd } = setup();
    await waitFor(() => expect(server.count(PROGRESS)).toBe(1));

    step(name, status, 5);

    await waitFor(() => expect(onEnd).toHaveBeenCalledTimes(1));
  });

  it.each([
    ['COMPLETED', copy.completed],
    ['FAILED', copy.failed],
  ] as const)('says what a stored %s means', (status, title) => {
    setup(status);

    expect(box()).toHaveTextContent(title);
  });
});
