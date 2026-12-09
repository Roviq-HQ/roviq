import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.ts';
import { AcademicYearModule } from './academic-year/academic-year.module.ts';
import { AdmissionModule } from './admission/admission.module.ts';
import { AttendanceModule } from './attendance/attendance.module.ts';
import { InstituteAuditResolver } from './audit/institute-audit.resolver.ts';
import { BotModule } from './bot/bot.module.ts';
import { CertificateModule } from './certificate/certificate.module.ts';
import { ConsentModule } from './consent/consent.module.ts';
import { DataErasureModule } from './data-erasure/data-erasure.module.ts';
import { ExaminationModule } from './examination/examination.module.ts';
import { FeatureModule } from './feature/feature.module.ts';
import { InstituteFileModule } from './file/institute-file.module.ts';
import { GroupModule } from './group/group.module.ts';
import { GuardianModule } from './guardian/guardian.module.ts';
import { HolidayModule } from './holiday/holiday.module.ts';
import { InstituteImpersonationModule } from './impersonation/institute-impersonation.module.ts';
import { InstituteGroupModule } from './institute-group/institute-group.module.ts';
import { LeaveModule } from './leave/leave.module.ts';
import { InstituteModule } from './management/institute.module.ts';
import { NotificationConfigModule } from './notification-config/notification-config.module.ts';
import { NotificationDeliveryModule } from './notification-delivery/notification-delivery.module.ts';
import { PrivacyModule } from './privacy/privacy.module.ts';
import { PrivacyNoticeModule } from './privacy-notice/privacy-notice.module.ts';
import { ProfilePhotoModule } from './profile-photo/profile-photo.module.ts';
import { SectionModule } from './section/section.module.ts';
import { StaffModule } from './staff/staff.module.ts';
import { StandardModule } from './standard/standard.module.ts';
import { StudentModule } from './student/student.module.ts';
import { SubjectModule } from './subject/subject.module.ts';
import { TimetableModule } from './timetable/timetable.module.ts';
import { ProfileModule } from './user/profile.module.ts';

@Module({
  imports: [
    AuditModule,
    AcademicYearModule,
    AdmissionModule,
    AttendanceModule,
    BotModule,
    CertificateModule,
    ConsentModule,
    DataErasureModule,
    ExaminationModule,
    FeatureModule,
    InstituteFileModule,
    GroupModule,
    GuardianModule,
    HolidayModule,
    InstituteImpersonationModule,
    InstituteModule,
    InstituteGroupModule,
    LeaveModule,
    NotificationConfigModule,
    NotificationDeliveryModule,
    PrivacyModule,
    PrivacyNoticeModule,
    ProfileModule,
    ProfilePhotoModule,
    SectionModule,
    StaffModule,
    StandardModule,
    StudentModule,
    SubjectModule,
    TimetableModule,
  ],
  providers: [InstituteAuditResolver],
})
export class InstituteScopeModule {}
