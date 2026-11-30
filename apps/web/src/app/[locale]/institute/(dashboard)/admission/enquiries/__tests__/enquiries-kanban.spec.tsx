import { EnquiryStatus, ERASED_PHONE, ERASED_TEXT } from '@roviq/common-types';
import { renderWithProviders } from '@web/__test-utils__/render-with-providers';
import type { ComponentProps, ReactNode } from 'react';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EnquiryNode } from '../../use-admission';
import { EnquiriesKanban } from '../enquiries-kanban';

type Drop = { active: { id: string }; over: { id: string } };
const board = vi.hoisted(() => ({
  drop: async (_event: Drop): Promise<void> => {},
  update: vi.fn(async () => ({})),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@dnd-kit/core', async (importOriginal) => {
  const original = await importOriginal<typeof import('@dnd-kit/core')>();
  return {
    ...original,
    DndContext: ({
      onDragEnd,
      children,
    }: {
      onDragEnd: (event: Drop) => Promise<void>;
      children: ReactNode;
    }) => {
      board.drop = onDragEnd;
      return <original.DndContext>{children}</original.DndContext>;
    },
  };
});
vi.mock('../../use-admission', () => ({ useUpdateEnquiry: () => [board.update] }));

const enquiry = (row: Partial<EnquiryNode>): EnquiryNode => ({
  id: 'enq-1',
  tenantId: 'tenant-1',
  enquiryNumber: 'ENQ-000001',
  studentName: 'Aarav Sharma',
  dateOfBirth: null,
  gender: null,
  classRequested: 'Class 5',
  academicYearId: null,
  parentName: 'Rohan Sharma',
  parentPhone: '9876543210',
  parentEmail: null,
  parentRelation: null,
  source: 'WALK_IN',
  referredBy: null,
  previousSchool: null,
  previousBoard: null,
  siblingInSchool: false,
  siblingAdmissionNo: null,
  specialNeeds: null,
  notes: null,
  status: EnquiryStatus.LOST,
  followUpDate: null,
  lastContactedAt: null,
  assignedTo: null,
  assignee: null,
  convertedToApplicationId: null,
  isDuplicate: null,
  createdAt: '2026-04-01T00:00:00.000Z',
  updatedAt: '2026-04-01T00:00:00.000Z',
  ...row,
});
const ERASED = { studentName: ERASED_TEXT, parentName: ERASED_TEXT, parentPhone: ERASED_PHONE };
const render = (props: ComponentProps<typeof EnquiriesKanban>) =>
  renderWithProviders(<EnquiriesKanban {...props} />);
const dropOn = (status: string) => board.drop({ active: { id: 'enq-1' }, over: { id: status } });

beforeEach(() => vi.clearAllMocks());

describe('enquiries kanban', () => {
  it('does not open an erased enquiry again and says why', async () => {
    render({ enquiries: [enquiry(ERASED)] });
    await dropOn(EnquiryStatus.CONTACTED);
    expect(board.update).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(expect.any(String), {
      description: 'The details of this enquiry were erased. Create a new enquiry instead.',
    });
  });

  it.each([
    ['closes an erased enquiry', ERASED, EnquiryStatus.DROPPED],
    ['opens an enquiry that was not erased', {}, EnquiryStatus.CONTACTED],
  ])('%s', async (_label, row, status) => {
    render({ enquiries: [enquiry(row)] });
    await dropOn(status);
    expect(board.update).toHaveBeenCalledWith({
      variables: { id: 'enq-1', input: { status } },
    });
    expect(toast.error).not.toHaveBeenCalled();
  });
});
