'use client';

import { gql } from '@roviq/graphql';

export const ADMIN_NOTIFICATION_HEALTH = gql`
  query AdminNotificationHealth {
    adminNotificationHealth {
      checkedAt
      channels {
        channel
        sent24h
        failed24h
      }
      canary {
        channel
        lastSuccessAt
      }
      canaryExpectedSince
    }
  }
`;

export const ADMIN_MONITORING_SENDERS = gql`
  query AdminMonitoringSenders {
    adminMessagingSenders {
      id
      scope
      tenantId
      displayNumber
      status
      messagesPerSecond
      dailyCap
      providerDailyLimit
      qualityRating
      providerAccountId
      latestAccountEvent {
        field
        kind
        alert
        receivedAt
      }
      deliveryHealth {
        unconfirmedLast24h
        lastFailureCode
        lastFailureAt
        canaryChecks {
          category
          sentAt
          state
          failureCode
        }
      }
    }
  }
`;

export const ADMIN_UPDATE_SENDER_RATE = gql`
  mutation AdminUpdateSenderRate($id: ID!, $messagesPerSecond: Int!) {
    adminUpdateMessagingSender(id: $id, input: { messagesPerSecond: $messagesPerSecond }) {
      id
      messagesPerSecond
    }
  }
`;

export const ADMIN_MESSAGING_TEMPLATES = gql`
  query AdminMessagingTemplates($senderId: ID!) {
    adminMessagingTemplates(senderId: $senderId) {
      name
      language
      status
      declaredCategory
      approvedCategory
      rejectedReason
      outOfStep
      sendable
    }
  }
`;

export const ADMIN_SYNC_WHATSAPP_TEMPLATES = gql`
  mutation AdminSyncWhatsAppTemplates($senderId: ID!) {
    adminSyncWhatsAppTemplates(senderId: $senderId)
  }
`;

export const ADMIN_FIND_MESSAGING_SENDER_NUMBERS = gql`
  mutation AdminFindMessagingSenderNumbers($input: FindMessagingSenderNumbersInput!) {
    adminFindMessagingSenderNumbers(input: $input) {
      providerAccountId
      accountName
      providerNumberId
      displayNumber
      verifiedName
      alreadyRegistered
    }
  }
`;

export const ADMIN_REGISTER_MESSAGING_SENDER = gql`
  mutation AdminRegisterMessagingSender($input: RegisterMessagingSenderInput!) {
    adminRegisterMessagingSender(input: $input) {
      id
      displayNumber
    }
  }
`;
