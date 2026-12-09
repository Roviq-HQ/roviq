# Attendance, Leaves & Holidays

A single feature doc that covers the three tightly-coupled tenant modules: `attendance`, `leave`, and `holiday`. Roviq models each one as a first-class domain with its own schema, service, resolver, and events — but at run-time they form one pipeline: holidays block attendance sessions, approved leaves seed attendance entries, and attendance drives guardian notifications.

## 1. Overview

**Attendance** is the backbone of the daily roster. A teacher opens a session for `(section, date, period)` — the service creates one `attendance_sessions` row and auto-seeds one `attendance_entries` row per active student with status `PRESENT`. Teachers then flip absentees and latecomers, and can choose `DAILY` (whole-day, `period = NULL`) or `LECTURE_WISE` (per-period) mode. A past-day edit is refused with `ATTENDANCE_EDIT_WINDOW_CLOSED` unless an admin explicitly passes `overridePastDay: true`, which is audited.

**Leaves** are the upstream feed. Students and staff file leaves with a date range, type, reason, and optional file URLs. A PENDING leave has no attendance effect; once APPROVED, the attendance auto-seed picks it up — any student with an approved leave covering the session date is seeded `LEAVE` instead of `PRESENT`. Teachers still see the marks and can override if, say, the student actually showed up. REJECTED / CANCELLED leaves do nothing to attendance.

**Holidays** are the blocker. Institute admins publish single-day or range holidays on the institute calendar. When a teacher tries to open a session on a holiday-covered date, `openAttendanceSession` throws `ATTENDANCE_ON_HOLIDAY` and refuses to create the row. This is intentionally strict — there is no admin override — because the downstream integrity of reports depends on "holiday dates have zero sessions, period".

## 2. Backend

### Schema

| Table                 | Purpose                               | Key columns                                                                                                                                        | Tenant RLS                                                                                      |
| --------------------- | ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `attendance_sessions` | One row per `(section, date, period)` | `tenant_id`, `section_id`, `academic_year_id`, `date`, `period` (nullable), `subject_id` (nullable), `lecturer_id`, `override_check`               | `tenantPolicies('attendance_sessions')` — roviq_app / roviq_reseller / roviq_admin read + write |
| `attendance_entries`  | One row per student per session       | `tenant_id`, `session_id`, `student_id` (membership id), `status`, `mode`, `remarks`, `marked_at`                                                  | `tenantPolicies('attendance_entries')`                                                          |
| `leaves`              | Leave application                     | `tenant_id`, `user_id` (membership id — student or staff), `start_date`, `end_date`, `type`, `status`, `reason`, `file_urls` (JSONB), `decided_by` | `tenantPolicies('leaves')`                                                                      |
| `holidays`            | Institute holiday calendar            | `tenant_id`, `name` (i18n JSONB), `type`, `start_date`, `end_date`, `tags` (JSONB), `is_public`                                                    | `tenantPolicies('holidays')`                                                                    |

**Enums**

- `AttendanceStatus`: `PRESENT`, `ABSENT`, `LEAVE`, `LATE`
- `AttendanceMode`: `MANUAL`, `APP`, `BIOMETRIC`, `IMPORT`
- `LeaveType`: `MEDICAL`, `CASUAL`, `BEREAVEMENT`, `EXAM`, `OTHER`
- `LeaveStatus`: `PENDING`, `APPROVED`, `REJECTED`, `CANCELLED`
- `HolidayType`: see `libs/shared/common-types/src/lib/enums/holiday.ts`

All four tables carry `tenantColumns` (id/createdAt/updatedAt/createdBy/updatedBy/deletedAt/tenantId) and enforce tenant isolation through the common `tenantPolicies()` RLS helper.

### Modules

Each module is a self-contained NestJS feature under `apps/api-gateway/src/institute/`:

- **`attendance/`** — `attendance.resolver.ts`, `attendance.service.ts`, `repositories/attendance.repository.ts` + `attendance.drizzle-repository.ts`, DTOs, models. Imports `StudentModule`, `LeaveModule`, `HolidayModule` (for the auto-seed + holiday guard).
- **`leave/`** — `leave.resolver.ts`, `leave.service.ts`, repositories, DTOs, models. Self-contained.
- **`holiday/`** — `holiday.resolver.ts`, `holiday.service.ts`, repositories, DTOs, models. Self-contained.

### GraphQL surface

All three modules use `@UseGuards(GqlAuthGuard, InstituteScopeGuard, AbilityGuard)` at the resolver class level.

| Module       | Queries                                                                                                                                                                                                                                                                                     | Mutations                                                                                                               |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `attendance` | `attendanceSession`, `attendanceSessionsForSection`, `attendanceEntries`, `attendanceCounts`, `attendanceCountsForDate`, `attendanceAbsenteesReport`, `attendanceSectionDailyBreakdown`, `attendanceStudentHistory`, `myAttendanceTasks`, `attendanceRegister`, `attendanceStudentsOnLeave` | `openAttendanceSession`, `overrideAttendanceSession`, `markAttendance`, `bulkMarkAttendance`, `deleteAttendanceSession` |
| `leave`      | `leaves`, `leave`                                                                                                                                                                                                                                                                           | `applyLeave`, `updateLeave`, `approveLeave`, `rejectLeave`, `cancelLeave`, `deleteLeave`                                |
| `holiday`    | `holidays`, `holiday`, `holidaysOnDate`                                                                                                                                                                                                                                                     | `createHoliday`, `updateHoliday`, `deleteHoliday`                                                                       |

`attendanceAbsenteesReport` and `attendanceSectionDailyBreakdown` return the names the reports show: each student's name and admission number, and the lecturer's name, joined from the institute's own profile copies. A name the institute can no longer read comes back null, and the screen shows "Unknown student".

`myAttendanceTasks(date)` lists what the caller can take attendance in: one task per section of the active academic year the caller may open a session in (`create Attendance`), with the section's whole-day session on that date, whether another lecturer opened it, its counts and the section's enrolled count, in one statement. It is empty on a holiday. An institute whose `attendanceType` is `LECTURE_WISE` is refused with `UNPROCESSABLE_ENTITY`: no rule ties a timetable period to a session's `period`.

`attendanceRegister(sectionId, startDate, endDate, period)` returns every mark of a section's sessions in at most 31 days (`VALIDATION_FAILED` beyond), for one period or, without `period`, the whole-day sessions. A section the caller may not read answers `SECTION_NOT_FOUND`, as a section of no row does.

`attendanceStudentsOnLeave(sectionId, date)` returns the membership ids of the section's students with an approved leave covering the date: the students a session opened for that day starts as `LEAVE`. A client that creates the session only when the marks are saved uses it to show those students as on leave before that. It needs `create` on `Attendance` for the section, so it answers only someone who may open the section's day, and it returns ids only, nothing of the leave itself. Any other section answers `SECTION_NOT_FOUND`.

Platform admin also exposes one cross-tenant query (see [Admin cross-tenant view](#admin-cross-tenant-view)).

### Events

Services emit NATS JetStream events through the private `emitEvent(pattern, data)` helper on each service. Domain events are UPPERCASE-prefixed; notification triggers use the `NOTIFICATION.*` prefix.

| Pattern                                                                                                       | Emitted by                                              | Purpose                                         |
| ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | ----------------------------------------------- |
| `ATTENDANCE_SESSION.opened`                                                                                   | `AttendanceService.openSession`                         | Downstream reporting, audit                     |
| `ATTENDANCE_SESSION.overridden`                                                                               | `AttendanceService.overrideSession`                     | Teacher substitution audit                      |
| `ATTENDANCE_SESSION.bulk_marked`                                                                              | `AttendanceService.bulkMark`                            | Bulk-mark audit                                 |
| `ATTENDANCE_SESSION.past_day_bulk_edited`                                                                     | `AttendanceService.bulkMark` (override path)            | Admin override audit                            |
| `ATTENDANCE_SESSION.deleted`                                                                                  | `AttendanceService.deleteSession`                       | Soft-delete audit                               |
| `ATTENDANCE_ENTRY.marked`                                                                                     | `AttendanceService.markAttendance`                      | Single-mark audit                               |
| `ATTENDANCE_ENTRY.past_day_edited`                                                                            | `AttendanceService.markAttendance` (override path)      | Admin override audit                            |
| `NOTIFICATION.attendance.absent`                                                                              | `AttendanceService.markAttendance` (when status=ABSENT) | Fan-out to the `ATTENDANCE_ABSENT` notification |
| `LEAVE.applied` / `LEAVE.updated` / `LEAVE.approved` / `LEAVE.rejected` / `LEAVE.cancelled` / `LEAVE.deleted` | `LeaveService`                                          | Audit + downstream reporting                    |
| `NOTIFICATION.leave.decided`                                                                                  | `LeaveService.approve` / `.reject`                      | Fan-out to the `LEAVE_DECIDED` notification     |
| `HOLIDAY.created` / `HOLIDAY.updated` / `HOLIDAY.deleted`                                                     | `HolidayService`                                        | Calendar cache invalidation                     |

## 3. Frontend

Pages map 1:1 to modules, all under `apps/web/src/app/[locale]/`.

| Route                           | Purpose                                                                                      |
| ------------------------------- | -------------------------------------------------------------------------------------------- |
| `/attendance`                   | Teacher's daily roster — open a session, mark the section                                    |
| `/attendance/reports`           | Absentee and section reports                                                                 |
| `/attendance/history`           | Per-student history over a date range; each row links to "Who was notified" for that session |
| `/leave`                        | Leaves list + filters (staff-scoped or all, based on ability)                                |
| `/leave/apply`                  | Submit a new leave                                                                           |
| `/leave/[id]`                   | Leave detail + approve/reject actions                                                        |
| `/holiday`                      | Holiday calendar — list + range picker                                                       |
| `/holiday/new`                  | Publish a new holiday                                                                        |
| `/holiday/[id]`                 | Edit / delete a holiday                                                                      |
| `/attendance` (platform portal) | Platform-admin cross-tenant attendance roll-up for a single date                             |

Admin attendance uses `useAdminAttendanceSummary(date)` (in `apps/web/src/app/[locale]/admin/(dashboard)/attendance/use-admin-attendance.ts`) to fetch the roll-up. The DataTable row click routes to `/admin/institutes/{instituteId}` for drill-down.

## 4. Integrations

Below is the exact flow that ties the three modules together.

**Auto-seed from the student roster.** When `openAttendanceSession` succeeds (holiday check passes, idempotence check passes), `AttendanceService.seedPresentEntries` pages through `StudentService.list({ sectionId, academicStatus: ENROLLED })` in batches of 1 000 and inserts one `attendance_entries` row per student. Default status is `PRESENT`. This removes the "blank roster" problem on the teacher's screen — they only flip absentees/latecomers.

**One leave at a time.** A person cannot have two leaves that share a day while both are `PENDING` or `APPROVED`: filing or moving one answers `LEAVE_OVERLAP`, and so does approving a leave while another approved one shares a day. Rejected, cancelled and deleted leaves do not count. The repository takes an advisory lock per person before it checks and writes, so two requests cannot both pass.

**Who may act on a leave.** Each leave carries `viewerCan` (`approve`, `reject`, `cancel`, `withdraw`), computed with the same rules and status machine the mutations apply; the screens show exactly those buttons. `decider` names who decided it.

**LEAVE → session seed precedence.** Before the bulk insert, the service calls `LeaveService.approvedOnDate(date, membershipIds)` and collects the student membership ids whose APPROVED leave range covers the session date. Those students are seeded with `LEAVE` instead of `PRESENT`. PENDING / REJECTED / CANCELLED leaves have no effect. A teacher can still override the mark post-seed.

**HOLIDAY → session-creation blocker.** `openAttendanceSession` calls `HolidayService.onDate(date)` before inserting. If any holiday row spans the date, the service throws `ATTENDANCE_ON_HOLIDAY: <names>` and the transaction short-circuits. This is intentionally strict — there is no per-session override, because downstream reports assume holiday dates have zero sessions. The check runs _after_ the idempotence check so re-opening a session that predates a later-added holiday still returns the existing record.

**Notification fan-out.** The backend emits `NOTIFICATION.*` events on significant domain transitions. `apps/notification-service` consumes them via NATS listeners and sends notifications:

| Event                                   | Notification type                                                                     |
| --------------------------------------- | ------------------------------------------------------------------------------------- |
| `NOTIFICATION.attendance.absent`        | `ATTENDANCE_ABSENT`                                                                   |
| `NOTIFICATION.leave.decided`            | `LEAVE_DECIDED`                                                                       |
| `NOTIFICATION.section.capacity_warning` | `SECTION_CAPACITY_WARNING` (`docs/features/students.md` → "Section capacity warning") |

The channels of each type and their order are its flow: `docs/architecture.md` → "Notifications". Who received an alert, and what happened on each channel, is on the institute's "Notification delivery" page (`/institute/settings/notifications/delivery`).

## 5. Permissions matrix

Defaults come from `DEFAULT_ROLE_ABILITIES` in `libs/shared/common-types/src/lib/common-types.ts`. A tenant's `institute_admin` seed role gets `manage:all` and therefore has `manage` on every subject.

| Role              | Attendance                                         | Leave                                                            | Holiday  |
| ----------------- | -------------------------------------------------- | ---------------------------------------------------------------- | -------- |
| `institute_admin` | `manage` (via `manage:all`)                        | `manage`                                                         | `manage` |
| `principal`       | `manage`                                           | `manage`                                                         | `manage` |
| `vice_principal`  | `manage`                                           | `manage`                                                         | `manage` |
| `class_teacher`   | `manage` where `sectionId ∈ user.assignedSections` | `read`                                                           | `read`   |
| `subject_teacher` | —                                                  | `create`, `read` and (while pending) `withdraw`, own leaves only | `read`   |
| `admin_clerk`     | —                                                  | `create`, `read`                                                 | `read`   |
| `student`         | `read` where `studentId = ${user.id}`              | `create`, `read` where `userId = $user.sub`                      | `read`   |
| `parent`          | `read`                                             | `read`                                                           | `read`   |

Guard enforcement order: `GqlAuthGuard` → `InstituteScopeGuard` (or `PlatformScopeGuard` for admin) → `AbilityGuard` (reads the `@CheckAbility` metadata). Field-level restrictions (e.g. Aadhaar visibility on Student) do not apply to Attendance/Leave/Holiday.

## 6. Operational notes

**The student id is a membership id.** `markAttendance` and `bulkMarkAttendance` take the student's membership id in the institute, not the student profile id. An id that is not a membership enrolled in the session's section (another section's student, another institute's, a profile id, an id of no row) answers `STUDENT_NOT_FOUND`, the same for all four, and nothing is written.

**Same-day-only edit window.** `markAttendance` and `bulkMarkAttendance` refuse to update an entry whose parent session is older than today with `ATTENDANCE_EDIT_WINDOW_CLOSED`. The window is evaluated against the session's `date` — not the entry's `markedAt` — and "today" is the calendar day in the institute's `timezone`, so the window closes at the institute's midnight. The same date decides when opening, reassigning or deleting a session needs the `AttendanceOverride` permission. This is a business-rule guard, not an RLS concern.

**Earlier days.** Both mutations accept `overridePastDay: boolean` and `overrideReason: string`. With the flag, the service checks the caller's `AttendanceOverride` rule on the session's section: `update` to mark, `create` to open a session for an earlier day, `manage` to reassign or delete one. A class teacher holds `create` and `update` for their assigned sections, so they can take a day they missed and correct a mark; reassigning or deleting a past register stays with a role that manages everything (the institute admin). A caller without the rule gets `ATTENDANCE_OVERRIDE_FORBIDDEN`. Each such write emits its own audit event (`ATTENDANCE_ENTRY.past_day_edited` for one mark, `ATTENDANCE_SESSION.past_day_bulk_edited` for a batch), so the audit log shows who changed an earlier day and when.

**Holiday strictness.** `ATTENDANCE_ON_HOLIDAY` has no override path at the service layer. If an institute publishes a holiday, attendance cannot be recorded for that day. The only recourse is to delete/shrink the holiday, then re-open the session.

**Working days.** `openAttendanceSession` refuses a date whose weekday the institute does not work with `ATTENDANCE_NOT_WORKING_DAY`. The working days are those of the ACTIVE timetable of the session's academic year; a year without one works Monday to Saturday (`DEFAULT_WORKING_DAYS`). As with a holiday there is no override, also not for the admin: the days are changed in the timetable. A session that already exists on such a day is still returned and can be marked. `myAttendanceTasks` is empty on such a day, and `attendanceWorkingDays` returns the days of the active year so a screen can leave the others out. An integration spec that opens attendance calls `createEveryDayTimetables()` so that it passes on every day of the week.

**Audit pipeline.** Every write goes through the standard audit listener (see `docs/features/audit-logging.md`). Field diffs are recorded; past-day overrides additionally set `metadata.overrideReason`.

**Admin cross-tenant view.** `adminAttendanceSummary(date)` aggregates every tenant's sessions via `withAdmin(db, tx => tx.execute(sql\`…\`))`— bypassing RLS is intentional for platform-admin reporting. The query joins`attendance_sessions`→`attendance_entries`→`institutes`and groups by`tenant_id + name`, emitting one row per institute with per-status counts + `sessionCount`. See `apps/api-gateway/src/admin/attendance/` for the implementation.

## 7. Current limits

- **Half-Day status.** `AttendanceStatus` is a four-value enum (`PRESENT / ABSENT / LEAVE / LATE`). A `HALF_DAY` status — common in Indian institutes — would require (a) an enum migration, (b) UI affordance on the teacher roster, (c) a new report bucket, and (d) a notification rule (is half-day an absent? both?). Deferred.
- **Leave attachments.** Uploaded through `<FileUpload>` with purpose `LEAVE_ATTACHMENT` (PDF, JPG, PNG, WebP, 10 MB each, up to 10) and linked through `leave_files`. No virus scan yet (ROV-303).
- **Parent portal surface.** Parents have `read:Attendance` and `read:Leave` by default, but there is no `/parent/...` route that renders their children's attendance / leaves today. The API is ready; the page is not.
