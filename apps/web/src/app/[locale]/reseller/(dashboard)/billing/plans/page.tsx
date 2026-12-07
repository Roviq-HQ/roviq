'use client';

import { useFormatDate, useFormatNumber, useI18nField } from '@roviq/i18n';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Can,
  DataTable,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  useAbility,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { parseAsStringLiteral, useQueryState } from 'nuqs';
import * as React from 'react';
import { toast } from 'sonner';
import { useResellerBillingErrorMessage } from '../use-reseller-billing-error-message';
import { createPlanColumns, type PlanAction } from './plan-columns';
import { PlanFormDialog } from './plan-form-dialog';
import {
  PLAN_VIEWS,
  type SubscriptionPlanNode,
  useArchivePlan,
  useDeletePlan,
  useRestorePlan,
  useSubscriptionPlans,
} from './use-plans';

const { resellerBillingPlans: ids } = testIds;

export default function PlansPage() {
  const t = useTranslations('billing');
  // A role without the ability sends no plans query.
  if (!useAbility().can('read', 'SubscriptionPlan')) {
    return (
      <div className="flex h-[50vh] items-center justify-center">
        <p className="text-muted-foreground">{t('plans.accessDenied')}</p>
      </div>
    );
  }
  return <PlansContent />;
}

function PlansContent() {
  const t = useTranslations('billing');
  const errorMessage = useResellerBillingErrorMessage();
  const { format } = useFormatDate();
  const { currency } = useFormatNumber();
  const ti = useI18nField();
  const canDelete = useAbility().can('delete', 'SubscriptionPlan');
  const [view, setView] = useQueryState(
    'view',
    parseAsStringLiteral(PLAN_VIEWS).withDefault('active'),
  );
  // The trash holds deleted plans, which only a member who may delete plans sees.
  const shownView = view === 'trash' && !canDelete ? 'active' : view;
  const { plans, loading, error, refetch } = useSubscriptionPlans(shownView);

  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editingPlan, setEditingPlan] = React.useState<SubscriptionPlanNode | null>(null);
  const [confirmAction, setConfirmAction] = React.useState<PlanAction | null>(null);
  const [isExecuting, setIsExecuting] = React.useState(false);

  const [deletePlan] = useDeletePlan();
  const [archivePlan] = useArchivePlan();
  const [restorePlan] = useRestorePlan();

  const formatDate = React.useCallback((date: Date) => format(date, 'dd MMM yyyy'), [format]);

  const formatCurrency = React.useCallback((amount: number) => currency(amount), [currency]);

  const handleAction = React.useCallback((action: PlanAction) => {
    if (action.type === 'edit') {
      setEditingPlan(action.plan);
      setDialogOpen(true);
    } else {
      setConfirmAction(action);
    }
  }, []);

  const columns = React.useMemo(
    () => createPlanColumns(t, formatDate, formatCurrency, ti, handleAction),
    [t, formatDate, formatCurrency, ti, handleAction],
  );

  const handleCreate = () => {
    setEditingPlan(null);
    setDialogOpen(true);
  };

  const executeAction = async () => {
    if (!confirmAction) return;
    setIsExecuting(true);
    try {
      const id = confirmAction.plan.id;
      switch (confirmAction.type) {
        case 'archive':
          await archivePlan({ variables: { id } });
          toast.success(t('plans.actions.archiveSuccess'));
          break;
        case 'restore':
          await restorePlan({ variables: { id } });
          toast.success(t('plans.actions.restoreSuccess'));
          break;
        case 'delete':
          await deletePlan({ variables: { id } });
          toast.success(t('plans.actions.deleteSuccess'));
          break;
      }
    } catch (err) {
      const key = `plans.actions.${confirmAction.type}Error` as const;
      const fallback = t(key);
      toast.error(fallback, { description: errorMessage(err) });
    } finally {
      setIsExecuting(false);
      setConfirmAction(null);
    }
  };

  const confirmText = confirmAction
    ? {
        title: t(`plans.actions.${confirmAction.type}ConfirmTitle`),
        description: t(`plans.actions.${confirmAction.type}ConfirmDescription`, {
          name: ti(confirmAction.plan.name as Record<string, string>),
        }),
        confirm: t(`plans.actions.${confirmAction.type}Confirm`),
      }
    : null;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t('plans.title')}</h1>
          <p className="text-muted-foreground">{t('plans.description')}</p>
        </div>
        <Can I="create" a="SubscriptionPlan">
          <Button data-testid={ids.createBtn} onClick={handleCreate}>
            <Plus className="me-1 size-4" />
            {t('plans.createPlan')}
          </Button>
        </Can>
      </div>

      <Can I="read" a="SubscriptionPlan" passThrough>
        {({ isAllowed: allowed }) =>
          allowed ? (
            <>
              <Tabs
                value={shownView}
                onValueChange={(next) =>
                  void setView(PLAN_VIEWS.find((known) => known === next) ?? 'active')
                }
              >
                <TabsList>
                  {PLAN_VIEWS.filter((name) => name !== 'trash' || canDelete).map((name) => (
                    <TabsTrigger key={name} value={name} data-testid={ids.viewTab(name)}>
                      {t(`plans.views.${name}`)}
                    </TabsTrigger>
                  ))}
                </TabsList>
                <TabsContent value={shownView} className="mt-4">
                  {error && plans.length === 0 ? (
                    <div role="alert" className="space-y-2" data-testid={ids.loadError}>
                      <p className="text-destructive">
                        {errorMessage(error, t('plans.loadError'))}
                      </p>
                      <Button
                        variant="outline"
                        title={t('plans.retry')}
                        onClick={() => void refetch()}
                      >
                        {t('plans.retry')}
                      </Button>
                    </div>
                  ) : (
                    <DataTable
                      columns={columns}
                      data={plans}
                      isLoading={loading && plans.length === 0}
                      emptyMessage={t(`plans.emptyView.${shownView}`)}
                    />
                  )}
                </TabsContent>
              </Tabs>

              <PlanFormDialog open={dialogOpen} onOpenChange={setDialogOpen} plan={editingPlan} />

              <AlertDialog
                open={!!confirmAction}
                onOpenChange={(open) => {
                  if (!open) setConfirmAction(null);
                }}
              >
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>{confirmText?.title}</AlertDialogTitle>
                    <AlertDialogDescription>{confirmText?.description}</AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel disabled={isExecuting}>
                      {t('plans.actions.cancel')}
                    </AlertDialogCancel>
                    <AlertDialogAction
                      onClick={executeAction}
                      data-testid={ids.confirmBtn}
                      disabled={isExecuting}
                      className={
                        confirmAction?.type === 'delete'
                          ? 'bg-destructive text-destructive-foreground hover:bg-destructive/90'
                          : undefined
                      }
                    >
                      {isExecuting ? t('plans.actions.executing') : confirmText?.confirm}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </>
          ) : (
            <div className="flex h-[50vh] items-center justify-center">
              <p className="text-muted-foreground">{t('plans.accessDenied')}</p>
            </div>
          )
        }
      </Can>
    </div>
  );
}
