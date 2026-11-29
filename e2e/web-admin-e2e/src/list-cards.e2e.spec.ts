import { testIds } from '@roviq/ui/testing/testid-registry';
import { defineListCardTests } from '../../shared/list-cards-tests';

const { adminInstitutes, adminResellers } = testIds;

defineListCardTests([
  {
    name: 'Institutes',
    path: '/en/institutes',
    title: adminInstitutes.title,
    table: adminInstitutes.table,
    detail: /\/institutes\/[0-9a-f-]{36}/,
  },
  {
    name: 'Resellers',
    path: '/en/resellers',
    title: adminResellers.title,
    table: adminResellers.table,
    detail: /\/resellers\/[0-9a-f-]{36}/,
  },
]);
