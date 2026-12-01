import { gql, useSubscription } from '@roviq/graphql';
import { useAbility } from '@roviq/ui';
import type {
  ResellerInstituteCreatedSubscription,
  ResellerInstituteSetupProgressSubscription,
  ResellerInstituteSetupProgressSubscriptionVariables,
  ResellerInstituteStatusChangedSubscription,
} from './use-institute-events.generated';

const INSTITUTE_CREATED = gql`
  subscription ResellerInstituteCreated {
    resellerInstituteCreated {
      id
    }
  }
`;

// The status is written into every row and page that shows this institute.
const INSTITUTE_STATUS_CHANGED = gql`
  subscription ResellerInstituteStatusChanged {
    resellerInstituteStatusChanged {
      id
      status
    }
  }
`;

/** Calls back when one of the reseller's institutes is added or changes its status. */
export function useResellerInstituteEvents(onEvent: () => void) {
  const ability = useAbility();
  const options = { skip: !ability.can('read', 'Institute'), onData: onEvent };
  useSubscription<ResellerInstituteCreatedSubscription>(INSTITUTE_CREATED, options);
  useSubscription<ResellerInstituteStatusChangedSubscription>(INSTITUTE_STATUS_CHANGED, options);
}

const SETUP_PROGRESS = gql`
  subscription ResellerInstituteSetupProgress($instituteId: ID!) {
    resellerInstituteSetupProgress(instituteId: $instituteId) {
      instituteId
      step
      status
      completedSteps
      totalSteps
    }
  }
`;

export type SetupProgressEvent =
  ResellerInstituteSetupProgressSubscription['resellerInstituteSetupProgress'];

export function useResellerSetupProgress(
  instituteId: string,
  onStep: (event: SetupProgressEvent) => void,
): SetupProgressEvent | undefined {
  const { data } = useSubscription<
    ResellerInstituteSetupProgressSubscription,
    ResellerInstituteSetupProgressSubscriptionVariables
  >(SETUP_PROGRESS, {
    variables: { instituteId },
    onData: ({ data: { data: event } }) => {
      if (event) onStep(event.resellerInstituteSetupProgress);
    },
  });
  return data?.resellerInstituteSetupProgress;
}
