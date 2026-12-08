/**
 * StudentAdmissionWorkflow (ROV-159).
 *
 * Temporal workflow: approved application → fully enrolled student.
 * Idempotent activity steps; the student's institute rows are written in one transaction. Timeout: 5 minutes.
 */
import { proxyActivities } from '@temporalio/workflow';
import type {
  StudentAdmissionActivities,
  StudentAdmissionInput,
  StudentAdmissionResult,
} from './student-admission.types.ts';

const activities = proxyActivities<StudentAdmissionActivities>({
  startToCloseTimeout: '2 minutes',
  retry: { maximumAttempts: 3 },
});

export async function StudentAdmissionWorkflow(
  input: StudentAdmissionInput,
): Promise<StudentAdmissionResult> {
  const { applicationId, tenantId, actorId } = input;

  // 1. Load application + enquiry data
  const { application } = await activities.loadApplicationData(applicationId, tenantId);

  // `application` is typed as ApplicationPayload — all fields are plain
  // JSON primitives so Temporal's serialiser round-trips them correctly.
  const { formData, standardId, sectionId, academicYearId, isRteApplication: isRte } = application;

  // 2. Validate section capacity
  if (sectionId) {
    await activities.validateSectionCapacity(tenantId, sectionId);
  }

  // 3. The student account, then every institute-side row in one transaction (ROV-275).
  // `applicationId` seeds the placeholder `admission-<id>@roviq.placeholder` so a retry finds
  // the account an earlier attempt made.
  const { membershipId, studentProfileId, admissionNumber } = await activities.admitStudent({
    tenantId,
    actorId,
    seed: applicationId,
    academicYearId,
    standardId,
    sectionId,
    formData,
    isRte,
    overrideReason: input.overrideReason ?? null,
  });

  // 4. Link guardians from parent info — applicationId seed keeps placeholder
  // guardian creation idempotent across retries.
  await activities.linkGuardians(tenantId, studentProfileId, formData, actorId, applicationId);

  // 5. Update application: status='enrolled', student_profile_id
  await activities.updateApplicationEnrolled(applicationId, tenantId, studentProfileId, actorId);

  // 6. Emit student.admitted
  if (sectionId) {
    await activities.emitStudentAdmittedEvent(
      tenantId,
      studentProfileId,
      membershipId,
      standardId,
      sectionId,
    );
  }

  // 7. Apply the TC data of the previous institute, if present
  await activities.applyPreviousSchoolData(tenantId, studentProfileId, formData, actorId);

  return { studentProfileId, admissionNumber, membershipId };
}
