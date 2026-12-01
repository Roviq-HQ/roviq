'use client';

import { zodValidator } from '@roviq/i18n';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  setFormSubmitError,
  useAbility,
  useAppForm,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { useErrorCopy } from '@web/hooks/use-error-copy';
import { useRoleName } from '@web/hooks/use-role-name';
import { UserCog } from 'lucide-react';
import { useTranslations } from 'next-intl';
import * as React from 'react';
import { toast } from 'sonner';
import { z } from 'zod';
import type { StaffDetailNode } from './use-staff';
import { useAssignableStaffRoles, useChangeStaffRole } from './use-staff-role';

const { instituteStaff } = testIds;

interface ChangeStaffRoleProps {
  staff: Pick<StaffDetailNode, 'id' | 'role'>;
  name: string;
}

/** Shown only when the server says the signed-in member may change this person's role. */
export function ChangeStaffRoleButton({ staff, name }: ChangeStaffRoleProps) {
  const t = useTranslations('staff.role');
  const ability = useAbility();
  const { roles } = useAssignableStaffRoles(staff.id, { skip: !ability.can('update', 'Staff') });
  const [open, setOpen] = React.useState(false);
  const others = roles.filter((role) => role.id !== staff.role?.id);
  if (others.length === 0) return null;

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="gap-1.5"
        title={t('changeFor', { name })}
        onClick={() => setOpen(true)}
        data-testid={instituteStaff.changeRoleBtn}
      >
        <UserCog aria-hidden="true" className="size-4" />
        {t('change')}
      </Button>
      {open && (
        <ChangeStaffRoleDialog
          staff={staff}
          name={name}
          roles={others}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function ChangeStaffRoleDialog({
  staff,
  name,
  roles,
  onClose,
}: ChangeStaffRoleProps & {
  roles: ReturnType<typeof useAssignableStaffRoles>['roles'];
  onClose: () => void;
}) {
  const t = useTranslations('staff.role');
  const errorCopy = useErrorCopy();
  const roleName = useRoleName();
  const [changeRole] = useChangeStaffRole();
  const schema = React.useMemo(() => z.object({ roleId: z.string().min(1, t('required')) }), [t]);

  const form = useAppForm({
    defaultValues: { roleId: '' },
    validators: { onSubmit: zodValidator(schema) },
    onSubmit: async ({ value }) => {
      try {
        await changeRole({ variables: { staffProfileId: staff.id, roleId: value.roleId } });
        const role = roles.find((candidate) => candidate.id === value.roleId);
        toast.success(t('changed', { name, role: roleName(role?.name) }));
        onClose();
      } catch (err) {
        setFormSubmitError(form, { title: t('failed'), description: errorCopy(err) });
      }
    },
  });

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent data-testid={instituteStaff.changeRoleDialog}>
        <form
          noValidate
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            void form.handleSubmit();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t('changeFor', { name })}</DialogTitle>
            <DialogDescription>
              {t('dialogDescription', {
                role: staff.role ? roleName(staff.role.name) : t('none'),
              })}
            </DialogDescription>
          </DialogHeader>
          <form.AppField name="roleId">
            {(field) => (
              <field.SelectField
                label={t('newRole')}
                placeholder={t('placeholder')}
                options={roles.map((role) => ({ value: role.id, label: roleName(role.name) }))}
                testId={instituteStaff.changeRoleSelect}
              />
            )}
          </form.AppField>
          <form.AppForm>
            <form.SubmitError />
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                title={t('cancel')}
                onClick={onClose}
                data-testid={instituteStaff.changeRoleCancelBtn}
              >
                {t('cancel')}
              </Button>
              <form.SubmitButton
                testId={instituteStaff.changeRoleSubmitBtn}
                submittingLabel={t('saving')}
              >
                {t('change')}
              </form.SubmitButton>
            </DialogFooter>
          </form.AppForm>
        </form>
      </DialogContent>
    </Dialog>
  );
}
