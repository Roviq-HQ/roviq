import assert from 'node:assert';
import { describe, expect, it } from 'vitest';
import { SEED_IDS, SEED_PHONES, SEED_SIGN_IN_CODE } from '../../shared/seed-fixtures';
import { gql } from './helpers/gql-client';

// The e2e stack sets SIGN_IN_TEST_CODE to SEED_SIGN_IN_CODE, so the code of every request is
// known. Each number is asked for once: a second request within 30 seconds is refused.
const REQUEST =
  'mutation E2eRequestSignInCode($n: String!) { requestSignInCode(mobileNumber: $n) { requestId } }';
const VERIFY = `mutation E2eVerifySignInCode($r: String!, $c: String!) {
  verifySignInCode(requestId: $r, code: $c) {
    login { accessToken user { id } }
    requiresAccountSelection
    selectionToken
    accounts { userId }
  }
}`;
const SELECT = `mutation E2eSelectSignInAccount($t: String!, $u: ID!) {
  selectSignInAccount(selectionToken: $t, userId: $u) { accessToken user { id } }
}`;

interface Verified {
  verifySignInCode: {
    login: { accessToken: string | null; user: { id: string } | null } | null;
    requiresAccountSelection: boolean | null;
    selectionToken: string | null;
    accounts: { userId: string }[] | null;
  };
}

async function requestCode(number: string): Promise<string> {
  const res = await gql<{ requestSignInCode: { requestId: string } }>(REQUEST, { n: number });
  expect(res.errors).toBeUndefined();
  assert(res.data);
  return res.data.requestSignInCode.requestId;
}

describe('Sign-in with a code E2E', () => {
  it('should sign the teacher in with the code, after a wrong code was refused', async () => {
    const requestId = await requestCode(SEED_PHONES.TEACHER.number);

    const wrong = await gql<Verified>(VERIFY, { r: requestId, c: '000000' });
    expect(wrong.errors?.[0]?.extensions?.code).toBe('SIGN_IN_CODE_INVALID');

    const right = await gql<Verified>(VERIFY, { r: requestId, c: SEED_SIGN_IN_CODE });
    expect(right.errors).toBeUndefined();
    expect(right.data?.verifySignInCode.login?.user?.id).toBe(SEED_IDS.USER_TEACHER);
    const token = right.data?.verifySignInCode.login?.accessToken;
    assert(token);

    const me = await gql<{ me: { id: string } }>('query E2eSignInCodeMe { me { id } }', {}, token);
    expect(me.data?.me.id).toBe(SEED_IDS.USER_TEACHER);
  });

  it('should list the guardian and the student on their shared number and sign in to the chosen one', async () => {
    const requestId = await requestCode(SEED_PHONES.FAMILY.number);

    const listed = await gql<Verified>(VERIFY, { r: requestId, c: SEED_SIGN_IN_CODE });
    expect(listed.errors).toBeUndefined();
    const data = listed.data?.verifySignInCode;
    expect(data?.login).toBeNull();
    expect(data?.requiresAccountSelection).toBe(true);
    expect(data?.accounts?.map((account) => account.userId).sort()).toEqual(
      [SEED_IDS.USER_GUARDIAN, SEED_IDS.USER_STUDENT].sort(),
    );
    assert(data?.selectionToken);

    const chosen = await gql<{
      selectSignInAccount: { accessToken: string; user: { id: string } };
    }>(SELECT, { t: data.selectionToken, u: SEED_IDS.USER_GUARDIAN });
    expect(chosen.errors).toBeUndefined();
    expect(chosen.data?.selectSignInAccount.user.id).toBe(SEED_IDS.USER_GUARDIAN);
  });
});
