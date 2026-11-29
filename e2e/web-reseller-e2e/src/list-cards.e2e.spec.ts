import { testIds } from '@roviq/ui/testing/testid-registry';
import { defineListCardTests } from '../../shared/list-cards-tests';

const { resellerInstitutes } = testIds;

defineListCardTests([
  {
    name: 'Institutes',
    path: '/en/institutes',
    title: resellerInstitutes.title,
    table: resellerInstitutes.table,
    detail: /\/institutes\/[0-9a-f-]{36}/,
  },
]);
