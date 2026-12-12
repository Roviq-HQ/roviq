import { Field, ID, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import {
  MessageTemplateCategory,
  MessageTemplateStatus,
  MessagingAccountAlert,
  MessagingCanaryCheckState,
  MessagingSenderStatus,
} from '@roviq/common-types';
import { DateTimeScalar } from '@roviq/nestjs-graphql';

registerEnumType(MessagingSenderStatus, {
  name: 'MessagingSenderStatus',
  description: 'State of a WhatsApp sender. Only an ACTIVE sender sends.',
});
registerEnumType(MessageTemplateStatus, {
  name: 'MessageTemplateStatus',
  description: 'Where a WhatsApp template stands at the provider. Only APPROVED is sent.',
});
registerEnumType(MessageTemplateCategory, {
  name: 'MessageTemplateCategory',
  description: "The provider's price class of a message template.",
});

registerEnumType(MessagingAccountAlert, {
  name: 'MessagingAccountAlert',
  description: 'Why an event of a provider account alerted the platform.',
});

@ObjectType({
  description: 'Something the provider reported about an account or one of its numbers (ROV-334).',
})
export class AdminMessagingAccountEvent {
  @Field({ description: 'The webhook field it came under.' })
  field!: string;

  @Field({ description: "The provider's code word for what happened." })
  kind!: string;

  @Field(() => MessagingAccountAlert, { nullable: true, description: 'Null when only kept.' })
  alert!: MessagingAccountAlert | null;

  @Field(() => DateTimeScalar)
  receivedAt!: Date;
}

registerEnumType(MessagingCanaryCheckState, {
  name: 'MessagingCanaryCheckState',
  description: 'Where the last delivery check of a sender and template category stands.',
});

@ObjectType({
  description:
    "The last delivery check (a test message to the platform's own number) of one template category.",
})
export class AdminMessagingCanaryCheck {
  @Field(() => String, {
    nullable: true,
    description:
      'The template category: UTILITY or AUTHENTICATION; null for a check sent without a template.',
  })
  category!: string | null;

  @Field(() => DateTimeScalar, { description: 'When the provider accepted it.' })
  sentAt!: Date;

  @Field(() => MessagingCanaryCheckState, {
    description:
      'DELIVERED or FAILED once the provider reports; WAITING until then; UNCONFIRMED when no report came in time (2 minutes for AUTHENTICATION, 15 for the others).',
  })
  state!: MessagingCanaryCheckState;

  @Field(() => String, {
    nullable: true,
    description:
      "The failure's code when FAILED, with the provider's own number when it is not a known one (WA_REJECTED_131049).",
  })
  failureCode!: string | null;
}

@ObjectType({ description: "Whether a sender's WhatsApp messages arrive." })
export class AdminMessagingDeliveryHealth {
  @Field(() => Int, {
    description:
      'Messages of the last 24 hours the provider accepted and never reported delivered or failed, counted once they are older than 2 minutes (AUTHENTICATION) or 15 minutes (others).',
  })
  unconfirmedLast24h!: number;

  @Field(() => String, {
    nullable: true,
    description:
      'The code of the last failure the provider reported for this sender; null when none.',
  })
  lastFailureCode!: string | null;

  @Field(() => DateTimeScalar, { nullable: true })
  lastFailureAt!: Date | null;

  @Field(() => [AdminMessagingCanaryCheck], {
    description: 'The last delivery check of each template category; empty when none was sent.',
  })
  canaryChecks!: AdminMessagingCanaryCheck[];
}

@ObjectType({
  description:
    "A WhatsApp number messages are sent from: the platform's, or one institute's own. Its access token is never returned.",
})
export class AdminMessagingSender {
  @Field(() => ID)
  id!: string;

  @Field({ description: "'platform' or 'institute'." })
  scope!: string;

  @Field(() => ID, {
    nullable: true,
    description: "The institute; null for the platform's sender.",
  })
  tenantId!: string | null;

  @Field({ description: "The provider's id of the number; inbound webhooks are matched by it." })
  providerNumberId!: string;

  @Field(() => String, {
    nullable: true,
    description:
      'The provider account the number belongs to; its WhatsApp templates are registered there. Null for a sender registered before accounts were recorded.',
  })
  providerAccountId!: string | null;

  @Field({ description: 'The number as people see it, E.164 with a leading +.' })
  displayNumber!: string;

  @Field(() => MessagingSenderStatus)
  status!: MessagingSenderStatus;

  @Field(() => Int, { description: 'Messages the sender may send in any 24 hours.' })
  dailyCap!: number;

  @Field(() => Int, {
    nullable: true,
    description:
      "On the platform's sender: what one institute may use of dailyCap. Null means no share limit; always null on an institute's sender.",
  })
  instituteDailyCap!: number | null;

  @Field(() => String, {
    nullable: true,
    description:
      "What the provider last reported about the number's quality, in its own words; null when it reported nothing or a low quality ended.",
  })
  qualityRating!: string | null;

  @Field(() => Int, {
    nullable: true,
    description:
      'Messages the provider allows in 24 hours; null when unlimited or not reported. The sender sends up to the lower of this and dailyCap.',
  })
  providerDailyLimit!: number | null;

  @Field(() => Int, {
    description:
      'Messages the sender hands the provider per second, over every notification service instance (1 to 1000).',
  })
  messagesPerSecond!: number;

  @Field(() => DateTimeScalar)
  createdAt!: Date;

  @Field(() => DateTimeScalar)
  updatedAt!: Date;
}

@ObjectType({
  description:
    'WhatsApp messages the provider accepted (status SENT) in one month, per institute and template category.',
})
export class AdminWhatsAppUsageRow {
  @Field(() => ID, {
    nullable: true,
    description: 'The institute; null for platform-scope messages.',
  })
  tenantId!: string | null;

  @Field(() => MessageTemplateCategory, {
    nullable: true,
    description: 'Null for messages sent without a recorded category.',
  })
  templateCategory!: MessageTemplateCategory | null;

  @Field(() => Int)
  sentCount!: number;
}

@ObjectType({
  description:
    'SMS messages the provider accepted (status SENT) in one month, per institute and notification type.',
})
export class AdminSmsUsageRow {
  @Field(() => ID, {
    nullable: true,
    description: 'The institute; null for platform-scope messages.',
  })
  tenantId!: string | null;

  @Field({ description: 'The notification type key, such as FEE_REMINDER.' })
  type!: string;

  @Field(() => Int)
  sentCount!: number;
}

@ObjectType({
  description:
    "One code-defined WhatsApp template in one language at a sender's provider account (ROV-333).",
})
export class AdminMessagingTemplate {
  @Field({ description: 'The template name, version included (attendance_absent_v1).' })
  name!: string;

  @Field({ description: "'en' or 'hi'." })
  language!: string;

  @Field(() => MessageTemplateStatus)
  status!: MessageTemplateStatus;

  @Field({ description: 'The category the code declares.' })
  declaredCategory!: string;

  @Field(() => String, {
    nullable: true,
    description:
      'The category the provider approved it under; null until reviewed. When it differs from declaredCategory the template is not sent.',
  })
  approvedCategory!: string | null;

  @Field(() => String, { nullable: true, description: "The provider's reason for a rejection." })
  rejectedReason!: string | null;

  @Field(() => String, { nullable: true, description: "The provider's quality score." })
  quality!: string | null;

  @Field(() => String, {
    nullable: true,
    description: 'A category the provider suggests on its own review; shown, never applied.',
  })
  suggestedCategory!: string | null;

  @Field({
    description:
      "True when the provider's text no longer matches the code's definition (edited at the provider).",
  })
  outOfStep!: boolean;

  @Field({ description: 'APPROVED under the declared category: messages using it are sent.' })
  sendable!: boolean;

  @Field(() => DateTimeScalar)
  updatedAt!: Date;
}

@ObjectType({
  description:
    'A WhatsApp number an access token may send from, found at the provider for registering a sender.',
})
export class AdminMessagingSenderCandidate {
  @Field({ description: "The provider's account the number belongs to." })
  providerAccountId!: string;

  @Field(() => String, { nullable: true, description: "The account's name at the provider." })
  accountName!: string | null;

  @Field({ description: "The provider's id of the number." })
  providerNumberId!: string;

  @Field({ description: 'E.164 with a leading +.' })
  displayNumber!: string;

  @Field(() => String, {
    nullable: true,
    description: 'The name the provider shows for the number.',
  })
  verifiedName!: string | null;

  @Field({ description: 'A live sender with this number id exists already.' })
  alreadyRegistered!: boolean;
}
