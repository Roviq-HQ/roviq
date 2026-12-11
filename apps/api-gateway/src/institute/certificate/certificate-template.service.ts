import { createMongoAbility } from '@casl/ability';
import { Injectable } from '@nestjs/common';
import {
  type AppAbility,
  BusinessException,
  CERTIFICATE_FIELD_KEY_PATTERN,
  type CertificateApprovalStep,
  type CertificateTemplateField,
  type CertificateTemplateType,
  certificatePlaceholders,
  ErrorCode,
  type InstituteContext,
  isCertificateSystemField,
  PRODUCT_NAME,
  RoleStatus,
} from '@roviq/common-types';
import type { I18nContent } from '@roviq/database';
import { CertificateRepository } from './repositories/certificate.repository.ts';
import type {
  CertificateRoleRow,
  CertificateTemplateRow,
  CertificateTemplateSummaryRow,
  CertificateTemplateWrite,
  TemplateWriteResult,
} from './repositories/certificate.types.ts';

/** A template as the editor reads it: each approval step with its role's name. */
export interface CertificateTemplateDetails
  extends Omit<CertificateTemplateRow, 'approvalChain' | 'fieldsSchema' | 'templateContent'> {
  templateContent: string;
  fields: CertificateTemplateField[];
  approvalChain: Array<{ roleId: string; roleName: I18nContent | null }>;
}

const NAME_MAX = 200;
const LABEL_MAX = 100;

/** Creating and editing the wording, fields and approval chain of certificate templates. */
@Injectable()
export class CertificateTemplateService {
  constructor(private readonly certificates: CertificateRepository) {}

  list(
    ctx: InstituteContext,
    filter: { type?: CertificateTemplateType; includeInactive?: boolean },
  ): Promise<CertificateTemplateSummaryRow[]> {
    return this.certificates.listTemplates(ctx, {
      type: filter.type,
      includeInactive: filter.includeInactive ?? false,
    });
  }

  /** The institute's roles that may be named in an approval chain. */
  async approverRoles(ctx: InstituteContext): Promise<Array<{ id: string; name: I18nContent }>> {
    const roles = await this.certificates.listRoles(ctx);
    return roles
      .filter(mayDecideEveryCertificate)
      .map((role) => ({ id: role.id, name: role.name }));
  }

  async findById(ctx: InstituteContext, id: string): Promise<CertificateTemplateDetails> {
    const row = await this.certificates.findTemplate(ctx, id);
    if (!row) throw notFound();
    return this.details(ctx, row);
  }

  async create(
    ctx: InstituteContext,
    input: CertificateTemplateWrite & { type: CertificateTemplateType },
  ): Promise<CertificateTemplateDetails> {
    const write = await this.validated(ctx, input);
    const row = await this.certificates.createTemplate(ctx, { ...write, type: input.type });
    return this.details(ctx, row);
  }

  async update(
    ctx: InstituteContext,
    id: string,
    version: number,
    input: CertificateTemplateWrite,
  ): Promise<CertificateTemplateDetails> {
    // Another institute's id answers like an unknown one, before the input is judged.
    if (!(await this.certificates.findTemplate(ctx, id))) throw notFound();
    const write = await this.validated(ctx, input);
    return this.written(ctx, await this.certificates.updateTemplate(ctx, id, version, write));
  }

  async activate(ctx: InstituteContext, id: string, version: number) {
    return this.written(ctx, await this.certificates.setTemplateActive(ctx, id, version, true));
  }

  async deactivate(ctx: InstituteContext, id: string, version: number) {
    return this.written(ctx, await this.certificates.setTemplateActive(ctx, id, version, false));
  }

  private async written(
    ctx: InstituteContext,
    result: TemplateWriteResult,
  ): Promise<CertificateTemplateDetails> {
    if (result.kind === 'not_found') throw notFound();
    if (result.kind === 'conflict') {
      throw new BusinessException(
        ErrorCode.CONCURRENT_MODIFICATION,
        'The template was changed by someone else; reload it and make the change again',
      );
    }
    return this.details(ctx, result.row);
  }

  private async details(
    ctx: InstituteContext,
    row: CertificateTemplateRow,
  ): Promise<CertificateTemplateDetails> {
    const roles = await this.certificates.findRoles(
      ctx,
      row.approvalChain.map((step) => step.roleId),
    );
    const { fieldsSchema, approvalChain, templateContent, ...rest } = row;
    return {
      ...rest,
      templateContent: templateContent ?? '',
      fields: fieldsSchema.fields ?? [],
      approvalChain: approvalChain.map((step) => ({
        roleId: step.roleId,
        roleName: roles.find((role) => role.id === step.roleId)?.name ?? null,
      })),
    };
  }

  /** Trimmed input, or the first rule it breaks. */
  private async validated(
    ctx: InstituteContext,
    input: CertificateTemplateWrite,
  ): Promise<CertificateTemplateWrite> {
    const name = trimmedText(input.name, NAME_MAX);
    if (!name.en) {
      throw new BusinessException(
        ErrorCode.VALIDATION_FAILED,
        'The template needs an English name',
      );
    }

    const fields = input.fields.map((field) => ({
      key: field.key,
      label: trimmedText(field.label, LABEL_MAX),
      required: field.required,
    }));
    const keys = new Set<string>();
    for (const field of fields) {
      if (
        !CERTIFICATE_FIELD_KEY_PATTERN.test(field.key) ||
        isCertificateSystemField(field.key) ||
        keys.has(field.key) ||
        !field.label.en
      ) {
        throw new BusinessException(
          ErrorCode.CERTIFICATE_TEMPLATE_FIELD_INVALID,
          `Field "${field.key}" needs a camelCase key of its own, not a ${PRODUCT_NAME} field, and an English label`,
        );
      }
      keys.add(field.key);
    }

    const content = input.templateContent.trim();
    const unknown = certificatePlaceholders(content).filter(
      (name) => !isCertificateSystemField(name) && !keys.has(name),
    );
    if (unknown.length > 0) {
      throw new BusinessException(
        ErrorCode.CERTIFICATE_TEMPLATE_UNKNOWN_PLACEHOLDER,
        `The text uses placeholders that are neither ${PRODUCT_NAME} fields nor template fields: ${unknown.join(', ')}`,
      );
    }

    const approvalChain = await this.approvalChain(ctx, input.approvalChain);
    return { name, templateContent: content, fields, approvalChain };
  }

  /** Every step names one of the institute's roles, once, that may approve certificates. */
  private async approvalChain(
    ctx: InstituteContext,
    steps: readonly CertificateApprovalStep[],
  ): Promise<CertificateApprovalStep[]> {
    const ids = steps.map((step) => step.roleId);
    if (new Set(ids).size !== ids.length) {
      throw new BusinessException(
        ErrorCode.VALIDATION_FAILED,
        'A role may approve only one step of the chain',
      );
    }
    const roles = await this.certificates.findRoles(ctx, ids);
    for (const id of ids) {
      const role = roles.find((r) => r.id === id);
      if (!role) {
        throw new BusinessException(
          ErrorCode.CERTIFICATE_APPROVER_ROLE_NOT_FOUND,
          'An approval step names a role this institute does not have',
        );
      }
      if (!mayDecideEveryCertificate(role)) {
        throw new BusinessException(
          ErrorCode.CERTIFICATE_APPROVER_ROLE_CANNOT_APPROVE,
          'An approval step names a role that may not approve and reject every certificate',
        );
      }
    }
    return ids.map((roleId) => ({ roleId }));
  }
}

/**
 * An active role whose deciding rule for approve and for reject Certificate allows every
 * certificate: a rule with a condition would let the role approve only some of them.
 */
function mayDecideEveryCertificate(role: CertificateRoleRow): boolean {
  if (role.status !== RoleStatus.ACTIVE) return false;
  const ability = createMongoAbility<AppAbility>(role.abilities);
  return (['approve', 'reject'] as const).every((action) => {
    const [rule] = ability.rulesFor(action, 'Certificate');
    return rule !== undefined && !rule.inverted && !rule.conditions;
  });
}

function notFound(): BusinessException {
  return new BusinessException(
    ErrorCode.CERTIFICATE_TEMPLATE_NOT_FOUND,
    'Certificate template not found',
  );
}

/** Each locale's text trimmed, empty locales dropped; a text over `max` is refused. */
function trimmedText(value: I18nContent, max: number): I18nContent {
  const out: I18nContent = {};
  for (const [locale, text] of Object.entries(value ?? {})) {
    // The rules of i18nTextSchema: a locale code of 2 to 5 characters and a string value.
    if (!/^[a-z]{2}(-[A-Z]{2})?$/.test(locale) || typeof text !== 'string') {
      throw new BusinessException(ErrorCode.VALIDATION_FAILED, 'A name or label is not valid');
    }
    const trimmed = text.trim();
    if (trimmed.length > max) {
      throw new BusinessException(
        ErrorCode.VALIDATION_FAILED,
        `A name or label is longer than ${max} characters`,
      );
    }
    if (trimmed) out[locale] = trimmed;
  }
  return out;
}
