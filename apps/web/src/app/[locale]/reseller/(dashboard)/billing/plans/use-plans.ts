'use client';

import { gql, useMutation, useQuery } from '@roviq/graphql';
import type {
  CreateSubscriptionPlanMutation,
  CreateSubscriptionPlanMutationVariables,
  SubscriptionPlansQuery,
  SubscriptionPlansQueryVariables,
  UpdateSubscriptionPlanMutation,
  UpdateSubscriptionPlanMutationVariables,
} from './use-plans.generated';

export type SubscriptionPlanNode = SubscriptionPlansQuery['subscriptionPlans'][number];

const SUBSCRIPTION_PLANS_QUERY = gql`
  query SubscriptionPlans($status: [PlanStatus!], $includeDeleted: Boolean) {
    subscriptionPlans(status: $status, includeDeleted: $includeDeleted, first: 100) {
      id
      name
      description
      amount
      currency
      interval
      trialDays
      sortOrder
      entitlements
      status
      subscriberCount
      activeSubscriberCount
      deletedAt
      version
      createdAt
      updatedAt
    }
  }
`;

const CREATE_PLAN_MUTATION = gql`
  mutation CreateSubscriptionPlan($input: CreatePlanInput!) {
    createSubscriptionPlan(input: $input) {
      id
      name
      description
      amount
      currency
      interval
      trialDays
      sortOrder
      entitlements
      status
      createdAt
      updatedAt
    }
  }
`;

const UPDATE_PLAN_MUTATION = gql`
  mutation UpdateSubscriptionPlan($id: ID!, $input: UpdatePlanInput!) {
    updateSubscriptionPlan(id: $id, input: $input) {
      id
      name
      description
      amount
      currency
      interval
      trialDays
      sortOrder
      entitlements
      status
      createdAt
      updatedAt
    }
  }
`;

export const PLAN_VIEWS = ['active', 'archived', 'trash'] as const;
export type PlanView = (typeof PLAN_VIEWS)[number];

const VIEW_VARIABLES: Record<PlanView, SubscriptionPlansQueryVariables> = {
  active: { status: ['ACTIVE'] },
  archived: { status: ['INACTIVE'] },
  trash: { status: ['ACTIVE', 'INACTIVE'], includeDeleted: true },
};

/** The plans of one view: the active ones, which can be assigned, unless another is named. */
export function useSubscriptionPlans(view: PlanView = 'active') {
  const { data, loading, error, refetch } = useQuery<
    SubscriptionPlansQuery,
    SubscriptionPlansQueryVariables
  >(SUBSCRIPTION_PLANS_QUERY, {
    variables: VIEW_VARIABLES[view],
    // An action moves a plan between views, and refetches only the view on screen.
    fetchPolicy: 'cache-and-network',
  });
  const plans = data?.subscriptionPlans ?? ([] as SubscriptionPlanNode[]);

  return {
    plans: view === 'trash' ? plans.filter((plan) => plan.deletedAt !== null) : plans,
    loading,
    error,
    refetch,
  };
}

export function useCreatePlan() {
  return useMutation<CreateSubscriptionPlanMutation, CreateSubscriptionPlanMutationVariables>(
    CREATE_PLAN_MUTATION,
    { refetchQueries: ['SubscriptionPlans'] },
  );
}

export function useUpdatePlan() {
  return useMutation<UpdateSubscriptionPlanMutation, UpdateSubscriptionPlanMutationVariables>(
    UPDATE_PLAN_MUTATION,
    { refetchQueries: ['SubscriptionPlans'] },
  );
}

const DELETE_PLAN_MUTATION = gql`
  mutation DeletePlan($id: ID!) { deletePlan(id: $id) }
`;

export function useDeletePlan() {
  return useMutation(DELETE_PLAN_MUTATION, { refetchQueries: ['SubscriptionPlans'] });
}

const ARCHIVE_PLAN_MUTATION = gql`
  mutation ArchivePlan($id: ID!) { archivePlan(id: $id) { id status } }
`;

export function useArchivePlan() {
  return useMutation(ARCHIVE_PLAN_MUTATION, { refetchQueries: ['SubscriptionPlans'] });
}

const RESTORE_PLAN_MUTATION = gql`
  mutation RestorePlan($id: ID!) { restorePlan(id: $id) { id status } }
`;

export function useRestorePlan() {
  return useMutation(RESTORE_PLAN_MUTATION, { refetchQueries: ['SubscriptionPlans'] });
}
