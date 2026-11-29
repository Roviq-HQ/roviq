import { testIds } from '@roviq/ui/testing/testid-registry';
import { defineListCardTests } from '../../shared/list-cards-tests';

const {
  instituteAdmissionApplications,
  instituteAdmissionEnquiries,
  instituteGuardians,
  instituteStaff,
  instituteStudents,
} = testIds;

defineListCardTests([
  {
    name: 'Students',
    path: '/en/people/students',
    title: instituteStudents.title,
    table: instituteStudents.table,
    detail: /\/people\/students\/[0-9a-f-]{36}/,
  },
  {
    name: 'Staff',
    path: '/en/people/staff',
    title: instituteStaff.title,
    table: instituteStaff.table,
    detail: /\/people\/staff\/[0-9a-f-]{36}/,
  },
  {
    name: 'Guardians',
    path: '/en/people/guardians',
    title: instituteGuardians.title,
    table: instituteGuardians.table,
    detail: /\/people\/guardians\/[0-9a-f-]{36}/,
  },
  {
    name: 'Enquiries',
    path: '/en/admission/enquiries',
    title: instituteAdmissionEnquiries.title,
    table: instituteAdmissionEnquiries.table,
  },
  {
    name: 'Applications',
    path: '/en/admission/applications',
    title: instituteAdmissionApplications.title,
    table: instituteAdmissionApplications.table,
  },
]);
