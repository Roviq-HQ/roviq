import { ErrorCode } from '@roviq/common-types';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  type RenderWithProvidersOptions,
  renderWithProviders,
} from '@web/__test-utils__/render-with-providers';
import { GraphQLError } from 'graphql';
import { toast } from 'sonner';
import { describe, expect, it, vi } from 'vitest';
import {
  REMOVE_STUDENT_IDENTIFIER,
  SET_STUDENT_IDENTIFIER,
  STUDENT_IDENTIFIERS,
  type StudentIdentifier,
} from '../[id]/student-identifier-queries';
import { StudentIdentifiersCard } from '../[id]/student-identifiers-card';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const { instituteStudentIdentifiers: ids } = testIds;
const AADHAAR = '234123412346';
type Rules = NonNullable<RenderWithProvidersOptions['abilityRules']>;
const CLERK: Rules = [{ action: 'manage', subject: 'Student' }];
/** The server's rule for a role that edits students without seeing Aadhaar and PAN. */
const VICE_PRINCIPAL: Rules = [
  { action: 'manage', subject: 'Student' },
  { action: 'read', subject: 'Student', fields: ['aadhaar', 'pan'], inverted: true },
];
const READER: Rules = [{ action: 'read', subject: 'Student' }];

const row = (extra: Partial<StudentIdentifier> = {}): StudentIdentifier => ({
  __typename: 'StudentIdentifierModel',
  id: 'i1',
  type: 'AADHAAR',
  displayValue: 'XXXX-XXXX-2346',
  issuingAuthority: 'UIDAI',
  updatedAt: '2026-11-30T06:00:00.000Z',
  ...extra,
});
const listMock = (rows: StudentIdentifier[], uses = 1) => ({
  request: { query: STUDENT_IDENTIFIERS, variables: { studentProfileId: 's1' } },
  result: { data: { listStudentIdentifiers: rows } },
  maxUsageCount: uses,
});
const setMock = (input: object, result: object) => ({
  request: {
    query: SET_STUDENT_IDENTIFIER,
    variables: { input: { studentProfileId: 's1', issuingAuthority: null, ...input } },
  },
  result,
});
const refused = (code: string) => ({
  errors: [new GraphQLError('server text', { extensions: { code } })],
});
const render = (apolloMocks: object[], abilityRules: Rules = CLERK) =>
  renderWithProviders(<StudentIdentifiersCard studentProfileId="s1" />, {
    apolloMocks: apolloMocks as RenderWithProvidersOptions['apolloMocks'],
    abilityRules,
  });

async function openAdd(type: string) {
  await userEvent.click(await screen.findByTestId(ids.addBtn));
  await userEvent.click(await screen.findByTestId(ids.typeSelect));
  await userEvent.click(await screen.findByRole('option', { name: type }));
}

describe('student identity numbers card', () => {
  it('shows the masked number with who issued it', async () => {
    render([listMock([row()])]);
    expect(await screen.findByTestId(ids.value('AADHAAR'))).toHaveTextContent('XXXX-XXXX-2346');
    expect(screen.getByTestId(ids.row('AADHAAR'))).toHaveTextContent('Issued by UIDAI');
  });

  it('shows nothing to a role that cannot add while there is no number', async () => {
    const answered = vi.fn(() => ({ data: { listStudentIdentifiers: [] } }));
    render([{ ...listMock([]), result: answered }], READER);
    await waitFor(() => expect(answered).toHaveBeenCalled());
    expect(screen.queryByTestId(ids.card)).not.toBeInTheDocument();
  });

  it('shows the numbers to a reader without a way to change them', async () => {
    render([listMock([row({ type: 'APAAR', displayValue: '123456789012' })])], READER);
    expect(await screen.findByTestId(ids.value('APAAR'))).toHaveTextContent('123456789012');
    for (const id of [ids.addBtn, ids.replaceBtn('APAAR'), ids.removeBtn('APAAR')]) {
      expect(screen.queryByTestId(id)).not.toBeInTheDocument();
    }
  });

  it('does not offer Aadhaar and PAN to a role that may not see them', async () => {
    render([listMock([])], VICE_PRINCIPAL);
    await userEvent.click(await screen.findByTestId(ids.addBtn));
    await userEvent.click(await screen.findByTestId(ids.typeSelect));
    expect(await screen.findByRole('option', { name: 'APAAR ID' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Aadhaar' })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'PAN' })).not.toBeInTheDocument();
  });

  it('does not offer a type that is recorded already', async () => {
    render([listMock([row()])]);
    await userEvent.click(await screen.findByTestId(ids.addBtn));
    await userEvent.click(await screen.findByTestId(ids.typeSelect));
    expect(await screen.findByRole('option', { name: 'PAN' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Aadhaar' })).not.toBeInTheDocument();
  });

  it.each([
    [
      'cannot update the field',
      {
        action: 'update' as const,
        subject: 'Student' as const,
        fields: ['aadhaar'],
        inverted: true,
      },
    ],
  ])('does not offer Aadhaar to a role that %s', async (_case, rule) => {
    render([listMock([])], [{ action: 'manage', subject: 'Student' }, rule]);
    await userEvent.click(await screen.findByTestId(ids.addBtn));
    await userEvent.click(await screen.findByTestId(ids.typeSelect));
    expect(await screen.findByRole('option', { name: 'PAN' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Aadhaar' })).not.toBeInTheDocument();
  });

  it('neither asks for the numbers nor shows the card without the identifiers field', async () => {
    const answered = vi.fn(() => ({ data: { listStudentIdentifiers: [row()] } }));
    render(
      [{ ...listMock([]), result: answered }],
      [{ action: 'read', subject: 'Student', fields: ['id', 'firstName'] }],
    );
    await expect(screen.findByTestId(ids.card, undefined, { timeout: 300 })).rejects.toThrow();
    expect(answered).not.toHaveBeenCalled();
  });

  it('hides the card when the server refuses this student', async () => {
    const answered = vi.fn(() => refused(ErrorCode.FORBIDDEN));
    render([{ ...listMock([]), result: answered }]);
    await waitFor(() => expect(answered).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByTestId(ids.card)).not.toBeInTheDocument());
  });

  it('gives every row button a name of its own', async () => {
    render([listMock([row(), row({ id: 'i2', type: 'PAN', displayValue: 'XXXXXX234F' })])]);
    for (const name of ['Replace Aadhaar', 'Replace PAN', 'Remove Aadhaar', 'Remove PAN']) {
      expect(await screen.findByRole('button', { name })).toBeInTheDocument();
    }
  });

  it('refuses an Aadhaar number typed as another type or in who issued it', async () => {
    render([listMock([])]);
    await openAdd('PEN');
    await userEvent.type(screen.getByTestId(ids.numberInput), '2341 2341 2346');
    await userEvent.type(screen.getByTestId(ids.authorityInput), 'ABCDE1234F');
    await userEvent.click(screen.getByTestId(ids.saveBtn));
    expect(await screen.findByTestId(ids.authorityError)).toHaveTextContent(
      'Aadhaar or PAN number',
    );
    await userEvent.clear(screen.getByTestId(ids.authorityInput));
    await userEvent.click(screen.getByTestId(ids.saveBtn));
    expect(await screen.findByTestId(ids.numberError)).toHaveTextContent('Aadhaar or PAN number');
  });

  it('refuses a wrong check digit and a wrong format before asking the server', async () => {
    render([listMock([])]);
    await openAdd('Aadhaar');
    await userEvent.type(screen.getByTestId(ids.numberInput), '234123412345');
    await userEvent.click(screen.getByTestId(ids.saveBtn));
    expect(await screen.findByTestId(ids.numberError)).toHaveTextContent('typing mistake');
    await userEvent.clear(screen.getByTestId(ids.numberInput));
    await userEvent.type(screen.getByTestId(ids.numberInput), '123');
    await userEvent.click(screen.getByTestId(ids.saveBtn));
    await waitFor(() => expect(screen.getByTestId(ids.numberError)).toHaveTextContent('12 digits'));
  });

  it('saves a number, shows the mask and starts empty the next time', async () => {
    render([
      listMock([]),
      setMock(
        { type: 'AADHAAR', identityNumber: AADHAAR },
        { data: { setStudentIdentifier: row({ issuingAuthority: null }) } },
      ),
      // No second list answer: a refetch would fail, and a saved number must not read as unsaved.
    ]);
    await openAdd('Aadhaar');
    await userEvent.type(screen.getByTestId(ids.numberInput), AADHAAR);
    await userEvent.click(screen.getByTestId(ids.saveBtn));
    expect(await screen.findByTestId(ids.value('AADHAAR'))).toHaveTextContent('XXXX-XXXX-2346');
    expect(toast.success).toHaveBeenCalledWith('Aadhaar saved');
    expect(screen.queryByTestId(ids.dialog)).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain(AADHAAR);

    await userEvent.click(screen.getByTestId(ids.replaceBtn('AADHAAR')));
    expect(await screen.findByTestId(ids.numberInput)).toHaveValue('');
    expect(screen.queryByTestId(ids.typeSelect)).not.toBeInTheDocument();
  });

  it.each([
    [ErrorCode.IDENTIFIER_INVALID, 'right format'],
    [ErrorCode.IDENTIFIER_CHECKSUM_INVALID, 'check digit'],
    [ErrorCode.IDENTIFIER_HOLDS_SENSITIVE, 'Aadhaar or PAN number'],
    [ErrorCode.IDENTIFIER_ALREADY_USED, 'restore that student'],
  ])('shows %s under the number', async (code, copy) => {
    render([listMock([]), setMock({ type: 'PAN', identityNumber: 'ABCDE1234F' }, refused(code))]);
    await openAdd('PAN');
    await userEvent.type(screen.getByTestId(ids.numberInput), 'ABCDE1234F');
    await userEvent.click(screen.getByTestId(ids.saveBtn));
    expect(await screen.findByTestId(ids.numberError)).toHaveTextContent(copy);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it.each([
    ['AADHAAR', 'Aadhaar', AADHAAR, 'Check that APAAR ID first'],
    ['APAAR', 'APAAR ID', AADHAAR, 'Check the APAAR ID you typed'],
  ])(
    'says which value to check when %s is the same number as the other',
    async (type, label, identityNumber, copy) => {
      render([
        listMock([]),
        setMock({ type, identityNumber }, refused(ErrorCode.IDENTIFIER_HOLDS_SENSITIVE)),
      ]);
      await openAdd(label);
      await userEvent.type(screen.getByTestId(ids.numberInput), identityNumber);
      await userEvent.click(screen.getByTestId(ids.saveBtn));
      expect(await screen.findByTestId(ids.numberError)).toHaveTextContent(copy);
    },
  );

  it('tells a member of staff who is family to ask a colleague', async () => {
    render([
      listMock([]),
      setMock(
        { type: 'PAN', identityNumber: 'ABCDE1234F' },
        refused(ErrorCode.IDENTIFIER_OWN_FAMILY),
      ),
    ]);
    await openAdd('PAN');
    await userEvent.type(screen.getByTestId(ids.numberInput), 'ABCDE1234F');
    await userEvent.click(screen.getByTestId(ids.saveBtn));
    expect(await screen.findByTestId(testIds.form.submitError)).toHaveTextContent(
      'Ask a colleague',
    );
  });

  it('shows another refusal above the save button', async () => {
    render([
      listMock([]),
      setMock({ type: 'PAN', identityNumber: 'ABCDE1234F' }, refused(ErrorCode.FORBIDDEN)),
    ]);
    await openAdd('PAN');
    await userEvent.type(screen.getByTestId(ids.numberInput), 'ABCDE1234F');
    await userEvent.click(screen.getByTestId(ids.saveBtn));
    expect(await screen.findByTestId(testIds.form.submitError)).toHaveTextContent(
      'The number was not saved',
    );
    expect(screen.queryByTestId(ids.numberError)).not.toBeInTheDocument();
  });

  it('removes a number after a confirmation', async () => {
    render([
      listMock([row()]),
      {
        request: {
          query: REMOVE_STUDENT_IDENTIFIER,
          variables: { studentProfileId: 's1', type: 'AADHAAR' },
        },
        result: { data: { removeStudentIdentifier: true } },
      },
    ]);
    await userEvent.click(await screen.findByTestId(ids.removeBtn('AADHAAR')));
    const dialog = await screen.findByTestId(ids.removeDialog);
    expect(dialog).toHaveTextContent('Remove Aadhaar?');
    await userEvent.click(within(dialog).getByTestId(ids.removeConfirmBtn));
    expect(await screen.findByTestId(ids.empty)).toBeInTheDocument();
    expect(toast.success).toHaveBeenCalledWith('Aadhaar removed');
  });

  it('drops a number that was removed elsewhere', async () => {
    render([
      listMock([row()]),
      {
        request: {
          query: REMOVE_STUDENT_IDENTIFIER,
          variables: { studentProfileId: 's1', type: 'AADHAAR' },
        },
        result: refused(ErrorCode.IDENTIFIER_NOT_FOUND),
      },
      listMock([]),
    ]);
    await userEvent.click(await screen.findByTestId(ids.removeBtn('AADHAAR')));
    await userEvent.click(await screen.findByTestId(ids.removeConfirmBtn));
    expect(await screen.findByTestId(ids.empty)).toBeInTheDocument();
    expect(toast.error).toHaveBeenCalledWith('This number was already removed.');
  });

  it('offers a reader to load again too', async () => {
    render(
      [
        {
          request: { query: STUDENT_IDENTIFIERS, variables: { studentProfileId: 's1' } },
          error: new Error('offline'),
        },
      ],
      READER,
    );
    expect(await screen.findByTestId(ids.loadError)).toBeInTheDocument();
  });

  it('offers to load again when the numbers could not be loaded', async () => {
    render([
      {
        request: { query: STUDENT_IDENTIFIERS, variables: { studentProfileId: 's1' } },
        error: new Error('offline'),
      },
      listMock([row()]),
    ]);
    const problem = await screen.findByTestId(ids.loadError);
    expect(screen.queryByTestId(ids.addBtn)).not.toBeInTheDocument();
    await userEvent.click(within(problem).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId(ids.value('AADHAAR'))).toBeInTheDocument();
  });
});
