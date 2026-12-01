'use client';

import type { PlanStatus as PlanStatusType } from '@roviq/graphql/generated';
import {
  Badge,
  Button,
  Can,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import type { ColumnDef } from '@tanstack/react-table';
import { Archive, MoreHorizontal, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import type { SubscriptionPlanNode } from './use-plans';

const { resellerBillingPlans: ids } = testIds;

export type PlanAction =
  | { type: 'edit'; plan: SubscriptionPlanNode }
  | { type: 'archive'; plan: SubscriptionPlanNode }
  | { type: 'restore'; plan: SubscriptionPlanNode }
  | { type: 'delete'; plan: SubscriptionPlanNode };

export function createPlanColumns(
  t: (key: string, values?: Record<string, number>) => string,
  formatDate: (date: Date) => string,
  formatCurrency: (amount: number) => string,
  ti: (field: Record<string, string> | string | null | undefined) => string,
  onAction?: (action: PlanAction) => void,
): ColumnDef<SubscriptionPlanNode, unknown>[] {
  return [
    {
      accessorKey: 'name',
      header: t('plans.columns.name'),
      cell: ({ row }) => <span className="font-medium">{ti(row.getValue('name'))}</span>,
    },
    {
      accessorKey: 'amount',
      header: t('plans.columns.amount'),
      cell: ({ row }) => (
        <span className="whitespace-nowrap">
          {formatCurrency(row.getValue<number>('amount') / 100)}
        </span>
      ),
    },
    {
      accessorKey: 'interval',
      header: t('plans.columns.interval'),
      cell: ({ row }) => {
        const interval = row.getValue<string>('interval');
        return <span>{t(`plans.intervals.${interval}`)}</span>;
      },
    },
    {
      accessorKey: 'status',
      header: t('plans.columns.status'),
      cell: ({ row }) => {
        const status = row.getValue<PlanStatusType>('status');
        const isDeleted = row.original.deletedAt !== null;
        const isActive = status === 'ACTIVE' && !isDeleted;
        return (
          <Badge variant={isActive ? 'default' : 'secondary'}>
            {t(isDeleted ? 'plans.deleted' : `plans.statuses.${status}`)}
          </Badge>
        );
      },
    },
    {
      accessorKey: 'subscriberCount',
      header: t('plans.columns.subscriberCount'),
      cell: ({ row }) => (
        <span className="text-sm">
          {t('plans.subscribers', {
            active: row.original.activeSubscriberCount ?? 0,
            total: row.original.subscriberCount ?? 0,
          })}
        </span>
      ),
    },
    {
      accessorKey: 'createdAt',
      header: t('plans.columns.createdAt'),
      cell: ({ row }) => (
        <span className="whitespace-nowrap text-xs">
          {formatDate(new Date(row.getValue('createdAt')))}
        </span>
      ),
    },
    {
      id: 'actions',
      cell: ({ row }) => {
        const plan = row.original;
        if (plan.deletedAt) return null;
        const isArchived = plan.status === 'INACTIVE';
        const hasHistory = (plan.subscriberCount ?? 0) > 0;
        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-8"
                title={t('plans.actions.menu')}
                data-testid={ids.rowMenuBtn(plan.id)}
                onClick={(e) => e.stopPropagation()}
              >
                <MoreHorizontal className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <Can I="update" a="SubscriptionPlan">
                <DropdownMenuItem onClick={() => onAction?.({ type: 'edit', plan })}>
                  <Pencil className="me-2 size-4" />
                  {t('plans.actions.edit')}
                </DropdownMenuItem>
                {isArchived ? (
                  <DropdownMenuItem
                    data-testid={ids.restoreItem}
                    onClick={() => onAction?.({ type: 'restore', plan })}
                  >
                    <RotateCcw className="me-2 size-4" />
                    {t('plans.actions.restore')}
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem
                    data-testid={ids.archiveItem}
                    onClick={() => onAction?.({ type: 'archive', plan })}
                  >
                    <Archive className="me-2 size-4" />
                    {t('plans.actions.archive')}
                  </DropdownMenuItem>
                )}
              </Can>
              <Can I="delete" a="SubscriptionPlan">
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-destructive"
                  disabled={hasHistory}
                  data-testid={ids.deleteItem}
                  onClick={() => onAction?.({ type: 'delete', plan })}
                >
                  <Trash2 className="me-2 size-4" />
                  {t('plans.actions.delete')}
                </DropdownMenuItem>
                {hasHistory && (
                  <p className="max-w-56 px-2 pb-1.5 text-xs text-muted-foreground">
                    {t('plans.actions.deleteHasHistory')}
                  </p>
                )}
              </Can>
            </DropdownMenuContent>
          </DropdownMenu>
        );
      },
    },
  ];
}
