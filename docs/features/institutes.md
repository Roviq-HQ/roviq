# Institutes

The institute (the tenant) and its academic structure. Every operation is listed in [institutes-api.md](institutes-api.md).

## Overview

The Institute Service manages the tenant root entity and its academic structure. An institute is the tenant — every tenant-scoped table has `tenant_id` FK pointing to `institutes.id`.

## Database Schema

### Core Tables

| Table                      | Scope    | RLS                                                                                                                                                     | Description                                                                                       |
| -------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `institutes`               | Platform | Custom (an institute reads its row and edits its profile columns; a reseller reads its institutes and may clear `group_id`; the platform does the rest) | Tenant root entity                                                                                |
| `institute_branding`       | Tenant   | tenantPolicies                                                                                                                                          | One-to-one: logo, colors, theme                                                                   |
| `institute_configs`        | Tenant   | tenantPolicies                                                                                                                                          | One-to-one: attendance, shifts, norms, TC clearance departments ([Certificates](certificates.md)) |
| `institute_identifiers`    | Tenant   | tenantPolicies                                                                                                                                          | One-to-many: UDISE+, CBSE, BSEH codes                                                             |
| `institute_affiliations`   | Tenant   | tenantPolicies                                                                                                                                          | One-to-many: board affiliations                                                                   |
| `institute_groups`         | Platform | Custom (admin/reseller/app)                                                                                                                             | Informational grouping (trust/society)                                                            |
| `institute_group_branding` | Platform | Custom (admin writes; an institute reads its own group's row)                                                                                           | One-to-one with a group: logo, favicon, colors, theme                                             |

### Academic Structure Tables

| Table               | Scope  | Description                          |
| ------------------- | ------ | ------------------------------------ |
| `academic_years`    | Tenant | Academic year with term structure    |
| `standards`         | Tenant | Grade/class levels per academic year |
| `sections`          | Tenant | Divisions within standards (A, B, C) |
| `subjects`          | Tenant | Academic subjects per institute      |
| `standard_subjects` | Tenant | M:M junction: subject ↔ standard     |
| `section_subjects`  | Tenant | M:M junction: subject ↔ section      |

### Key Schema Features

- **Soft delete** via `entityColumns` (deletedAt, deletedBy, version) — visibility enforced via `<table>_live` security_invoker views (see `.claude/skills/drizzle-database/SKILL.md`); reads use `institutesLive`/`academicYearsLive`/`standardsLive`/`sectionsLive`/`subjectsLive`, writes target the base table.
- **Optimistic concurrency** on `updateInstituteInfo` via `WHERE version = expected`
- **FORCE ROW LEVEL SECURITY** on all tables (set by the migrations; `pnpm check:migrations` fails on a table without it)
- **Partial unique indexes** with `WHERE deleted_at IS NULL` on code, name, etc. — lets soft-deleted rows release uniqueness for restore
- **pgEnum types**: `InstituteStatus`, `AcademicYearStatus`, `EducationLevel`, `SetupStatus`, etc.
- **JSONB columns**: contact (phones/emails), address, stream config, section strength norms
- **Zod validation** for Contact and Address JSONB (`instituteContactSchema`, `instituteAddressSchema`)

## Institute Status Lifecycle

```
pending_approval → pending → active → inactive → active (reactivation)
                     ↓                   ↓
                   rejected         suspended → active (un-suspend)
```

| Status             | Meaning                                                                          |
| ------------------ | -------------------------------------------------------------------------------- |
| `PENDING_APPROVAL` | Reseller-created, awaiting platform admin review                                 |
| `PENDING`          | Approved, Temporal setup workflow running                                        |
| `ACTIVE`           | Operational, setup complete, logins enabled                                      |
| `INACTIVE`         | Voluntarily deactivated, data preserved                                          |
| `SUSPENDED`        | Blocked by the platform, the reseller or billing; `suspension_source` says which |
| `REJECTED`         | Terminal — admin denied the request; keeps the reason                            |

A suspension records its source in `institutes.suspension_source`: `PLATFORM` (`adminSuspendInstitute`), `RESELLER` (`resellerSuspendInstitute`) or `BILLING` (the daily lapse run, `ee/docs/billing.md` → "Suspension by billing"). A check in the database allows it on a `SUSPENDED` institute only, and every move out of `SUSPENDED` clears it. Billing lifts only its own suspension; a platform or reseller suspension of an institute billing suspended takes the suspension over. `resellerReactivateInstitute` lifts only a `RESELLER` suspension (any other answers `INVALID_STATE_TRANSITION`); the platform's `adminActivateInstitute` lifts any.

A rejection stores the reason (10 to 500 characters), the time and the person on the institute (`rejection_reason`, `rejected_at`, `rejected_by`). A check in the database allows them all three together and only on a `REJECTED` institute. `InstituteModel.rejection` gives the reason and the time to the platform and to the reseller of the institute, read as the caller's own role; it is null for anybody else. The admin and reseller institute pages show it, and the reseller's page offers a new request. No transition leaves `REJECTED`; the rejected institute keeps its slug and code.

## Academic Year Lifecycle

```
PLANNING → ACTIVE → COMPLETING → ARCHIVED
```

- Exactly one active per institute (partial unique index)
- CHECK constraint: `start_date < end_date`
- Overlap validation for `SCHOOL` institutes (`COACHING` is exempt)
- Activation deactivates current year in single transaction

## Three-Scope Resolver Architecture

### Platform Scope (`@PlatformScope()`, `withAdmin()`)

Located in `apps/api-gateway/src/admin/institute/`:

| Resolver                     | CASL Action                 | Description                                                          |
| ---------------------------- | --------------------------- | -------------------------------------------------------------------- |
| `adminCreateInstitute`       | `create:Institute`          | Creates with status=pending, triggers Temporal                       |
| `adminApproveInstitute`      | `approve:Institute`         | pending_approval → pending                                           |
| `adminActivateInstitute`     | `activate:Institute`        | pending/inactive/suspended → active                                  |
| `adminRejectInstitute`       | `reject:Institute`          | → rejected (terminal); the reason is required and kept               |
| `adminDeactivateInstitute`   | `deactivate:Institute`      | active → inactive                                                    |
| `adminSuspendInstitute`      | `suspend:Institute`         | any → suspended with optional reason                                 |
| `adminListInstitutes`        | `read:Institute`            | Full-text search + filters                                           |
| `adminGetInstitute`          | `read:Institute`            | Full detail with nested data                                         |
| `adminDeleteInstitute`       | `delete:Institute`          | Soft delete (platform admin only)                                    |
| `adminListDeletedInstitutes` | `restore:Institute`         | Deleted institutes, for the admin portal's Deleted institutes dialog |
| `adminRestoreInstitute`      | `restore:Institute`         | Restore from trash; clears the access block the deletion wrote       |
| `adminInstituteStatistics`   | `view_statistics:Institute` | Cross-tenant aggregate stats                                         |

### Reseller Scope (`@ResellerScope()`, `withReseller()`)

Located in `apps/api-gateway/src/reseller/institute/`:

| Resolver                         | CASL Action                 | Tier Required   |
| -------------------------------- | --------------------------- | --------------- |
| `resellerCreateInstituteRequest` | `create:Institute`          | full_management |
| `resellerListInstitutes`         | `read:Institute`            | all tiers       |
| `resellerGetInstitute`           | `read:Institute`            | all tiers       |
| `resellerInstituteAcademicTree`  | `read:Standard`             | full_management |
| `resellerSuspendInstitute`       | `suspend:Institute`         | full_management |
| `resellerReactivateInstitute`    | `activate:Institute`        | full_management |
| `resellerInstituteStatistics`    | `view_statistics:Institute` | all tiers       |

Reseller institute group resolvers in `apps/api-gateway/src/reseller/institute-group/`:

| Resolver                       | CASL Action             | Tier Required   |
| ------------------------------ | ----------------------- | --------------- |
| `resellerCreateInstituteGroup` | `create:InstituteGroup` | full_management |
| `resellerListInstituteGroups`  | `read:InstituteGroup`   | all tiers       |
| `resellerGetInstituteGroup`    | `read:InstituteGroup`   | all tiers       |

### Institute Scope (`@InstituteScope()`, `withTenant()`)

Located in `apps/api-gateway/src/institute/management/`:

| Resolver                  | CASL Action                 | Description                                                                                                                     |
| ------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `myInstitute`             | `read:Institute`            | Own institute with @ResolveField for branding/config/identifiers/affiliations                                                   |
| `updateInstituteInfo`     | `update_info:Institute`     | Name, contact, address, timezone, currency + optimistic concurrency. The code is assigned by the platform and not editable here |
| `updateInstituteBranding` | `update_branding:Institute` | Logo, colors, theme                                                                                                             |
| `updateInstituteConfig`   | `update_config:Institute`   | Attendance, shifts, grading, norms                                                                                              |

Academic structure resolvers in `apps/api-gateway/src/institute/`:

| Module           | Resolvers                                             |
| ---------------- | ----------------------------------------------------- |
| `standard/`      | CRUD + filter by level/department/year                |
| `section/`       | CRUD + `assignClassTeacher`                           |
| `subject/`       | CRUD + `assignToStandard` + `assignToSection`         |
| `academic-year/` | CRUD + `activateAcademicYear` + `archiveAcademicYear` |

## CASL Actions

Granular actions defined in `AppAction`:

| Action            | Used For                                           |
| ----------------- | -------------------------------------------------- |
| `update_info`     | Institute basic info (name, contact, address)      |
| `update_branding` | Visual branding (logo, colors)                     |
| `update_config`   | Operational config (attendance, shifts)            |
| `approve`         | Approve a pending entity (e.g. institute approval) |
| `activate`        | Academic year activation                           |
| `archive`         | Academic year archival                             |
| `assign_teacher`  | Section teacher assignment                         |
| `view_statistics` | Dashboard aggregate metrics                        |
| `restore`         | Restore soft-deleted entities                      |

## RLS & GRANTs

### Institute Tables

- `roviq_app`: SELECT on its own `institutes` row, and UPDATE of that row's profile and locale columns only (`name`, `contact`, `address`, `timezone`, `currency`, `supported_locales`, `default_locale`, with `version`, `updated_at`, `updated_by`). Status, setup status, reseller, group, slug, type, departments, settings, the demo flag and the first admin are never writable by an institute; it cannot insert or delete an institute
- `roviq_app`: Full CRUD on child tables (branding, configs, identifiers, affiliations)
- `roviq_reseller`: SELECT on its own `institutes` rows, and UPDATE of `group_id` only (taking an institute out of its own group). Creating an institute and changing its status run as the platform role after the service has checked the reseller
- `roviq_reseller`: SELECT only on child tables
- `roviq_admin`: Full access everywhere
- `audit_logs`: read-only for the institute and reseller roles; rows are inserted by the audit writer and the platform role
- FORCE ROW LEVEL SECURITY on every table

### Request Context

`RequestContext` (ALS) provides: `tenantId`, `resellerId`, `userId`, `scope`, `impersonatorId`, `correlationId`

## NATS Events

Published via `EventBusService` (NATS + GraphQL PubSub):

| Event                          | Payload                                            |
| ------------------------------ | -------------------------------------------------- |
| `INSTITUTE.created`            | instituteId, type                                  |
| `INSTITUTE.approved`           | instituteId, resellerId                            |
| `INSTITUTE.approval_requested` | instituteId, resellerId, requestedBy               |
| `INSTITUTE.activated`          | instituteId, previousStatus                        |
| `INSTITUTE.suspended`          | instituteId, reason, scope                         |
| `INSTITUTE.deleted`            | instituteId                                        |
| `INSTITUTE.restored`           | instituteId                                        |
| `INSTITUTE.branding_updated`   | instituteId, branding                              |
| `INSTITUTE.config_updated`     | instituteId, changedFields                         |
| `INSTITUTE.status_changed`     | instituteId, resellerId, previousStatus, newStatus |

Academic events: `ACADEMIC_YEAR.created/activated/archived`, `STANDARD.created/updated/deleted`, `SECTION.created/updated/deleted/teacher_assigned`, `SUBJECT.created/deleted/assigned_to_standard/assigned_to_section/removed_from_standard/removed_from_section`

## GraphQL Subscriptions

| Subscription                      | Scope     | Filter                                                            |
| --------------------------------- | --------- | ----------------------------------------------------------------- |
| `instituteUpdated`                | Institute | tenantId from JWT                                                 |
| `instituteBrandingUpdated`        | Institute | tenantId from JWT                                                 |
| `instituteConfigUpdated`          | Institute | tenantId from JWT                                                 |
| `instituteSetupProgress`          | Institute | tenantId from JWT                                                 |
| `resellerInstituteCreated`        | Reseller  | `read:Institute`; resellerId from JWT                             |
| `resellerInstituteStatusChanged`  | Reseller  | `read:Institute`; resellerId from JWT                             |
| `resellerInstituteSetupProgress`  | Reseller  | `read:Institute`; the named institute, while it is the reseller's |
| `adminInstituteApprovalRequested` | Platform  | no filter                                                         |
| `adminInstituteCreated`           | Platform  | no filter                                                         |

## Temporal Setup Workflow

`InstituteSetupWorkflow` — 5-phase provisioning pipeline:

1. **Identity** (sequential): Admin role + membership + system role via NATS stubs
2. **Infrastructure** (parallel): Storage bucket + wallets + default roles
3. **Configuration** (parallel): Notification config + institute config with board norms + first academic year
4. **Academic Structure**: Standards + sections + subjects from board catalog
5. **Demo Data** (conditional): Sample data if `isDemo=true`, notifications disabled

Timeout: 10 minutes. All activities idempotent. Progress via NATS → `instituteSetupProgress` subscription.

`isDemo` marks a test institute (the sandbox and the demo institute): it is never billed, institute counts on the platform and reseller dashboards leave it out, and its messages reach only the allow-listed addresses (`docs/deployment.md` → "Sandbox institute").

## Board Catalogs

JSON files in `apps/api-gateway/src/assets/board-catalogs/`, checked when they are first read (`apps/api-gateway/src/institute/subject/catalog/board-catalog.ts`):

- `cbse.json` — CBSE subjects with official board codes (041 Math, 042 Physics, etc.)
- `bseh.json` — BSEH subjects
- `rbse.json` — RBSE subjects

Each covers Classes 9–12 with subject names (English only), types, mark splits. ICSE has no catalog.

A person who may create subjects imports from them on a class's Subjects tab (`subjectCatalog`, `importCatalogSubjects`). The boards are those of the institute's affiliations, revoked ones left out, and the class is matched by its class level (`numeric_order`). Importing a subject the institute has already, by name (case and spaces aside) or by board code, adds that subject to the class and changes nothing on it; anything else is created with the catalog's marks. A code alone does not match a subject named like another entry of the board's catalog: CBSE gives 041 to both Mathematics Standard (Class 9 and 10) and Mathematics (Class 11 and 12). All chosen subjects are added or none, and the imports of one institute run one after another.

## Error Codes

Defined in `@roviq/common-types` `ErrorCode`:

| Code                             | HTTP | Domain                                               |
| -------------------------------- | ---- | ---------------------------------------------------- |
| `INSTITUTE_NOT_FOUND`            | 404  |                                                      |
| `INSTITUTE_CODE_DUPLICATE`       | 409  |                                                      |
| `SETUP_NOT_COMPLETE`             | 422  | Cannot activate before setup                         |
| `CONCURRENT_MODIFICATION`        | 409  | Version mismatch, or a status that changed meanwhile |
| `ACADEMIC_YEAR_OVERLAP`          | 400  |                                                      |
| `INVALID_DATE_RANGE`             | 400  | start >= end                                         |
| `YEAR_ALREADY_ACTIVE`            | 409  |                                                      |
| `ACADEMIC_YEAR_LABEL_DUPLICATE`  | 409  |                                                      |
| `STANDARD_NAME_DUPLICATE`        | 409  |                                                      |
| `STANDARD_ORDER_DUPLICATE`       | 409  |                                                      |
| `SECTION_NAME_DUPLICATE`         | 409  |                                                      |
| `STREAM_REQUIRED`                | 400  | Senior secondary                                     |
| `SECTION_CAPACITY_EXCEEDED`      | 422  |                                                      |
| `SECTION_EXEMPTIONS_NOT_ALLOWED` | 422  |                                                      |

## Code Patterns

### Service Layer

- Services ONLY talk to repositories — never import DB/Drizzle directly
- Return `Record` types (not GraphQL Model) — GraphQL handles mapping via `@ObjectType`
- Named domain mutations for status changes (`suspend()`, not `updateStatus('SUSPENDED')`)
- `EventBusService` for publishing (NATS + PubSub in one call)

### Repository Layer

- Abstract class → Drizzle implementation (DI via NestJS)
- `withAdmin()` / `withReseller()` / `withTenant()` wrappers
- Typed with pgEnum-derived types (`InstituteStatus`, `AcademicYearStatus`)
- Optimistic concurrency via `WHERE version = expected`
