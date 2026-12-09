'use client';

import type { FeatureKey } from '@roviq/common-types';
import { gql, useQuery } from '@roviq/graphql';
import { Link as LocaleLink, useFormatNumber } from '@roviq/i18n';
import {
  Button,
  Can,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { Lock } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { FeatureOfferDocument, type FeatureOfferQuery } from './feature-locked.generated';

export const FEATURE_OFFER = gql`
  query FeatureOffer($feature: String!) {
    featureOffer(feature: $feature) {
      feature
      amountPaise
      currency
      interval
      trialDays
    }
  }
`;

const { features: ids } = testIds;

type Offer = NonNullable<FeatureOfferQuery['featureOffer']>;

/**
 * The screen of a paid feature the institute does not have: what it is, that saved data is
 * kept, and the one step to get it (open Billing, or whom to ask without the billing ability).
 */
export function FeatureLocked({ feature }: { feature: FeatureKey }) {
  const t = useTranslations('features');
  const { data } = useQuery(FeatureOfferDocument, { variables: { feature } });
  const name = t(`catalogue.${feature}.name`);
  const offer = data?.featureOffer ?? null;

  return (
    <Empty className="min-h-[400px] border" role="status" data-testid={ids.locked}>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Lock />
        </EmptyMedia>
        <EmptyTitle>{t('locked.title', { feature: name })}</EmptyTitle>
        <EmptyDescription>{t(`catalogue.${feature}.description`)}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="max-w-md gap-3">
        <p className="text-sm text-muted-foreground">
          {t('locked.whoIsAffected', { feature: name })}
        </p>
        <p className="text-sm text-muted-foreground">{t('locked.dataKept')}</p>
        <Can I="read" a="Subscription" passThrough>
          {({ isAllowed }) =>
            isAllowed ? (
              <BillingActions feature={name} offer={offer} />
            ) : (
              <p className="text-sm font-medium" data-testid={ids.lockedAskAdmin}>
                {t('locked.askAdmin', { feature: name })}
              </p>
            )
          }
        </Can>
        <p className="text-xs text-muted-foreground">{t('locked.whenItEnds')}</p>
      </EmptyContent>
    </Empty>
  );
}

function BillingActions({ feature, offer }: { feature: string; offer: Offer | null }) {
  const t = useTranslations('features');
  if (!offer) {
    return (
      <>
        <p className="text-sm">{t('locked.openBillingStep', { feature })}</p>
        <Button asChild title={t('locked.openBilling')}>
          <LocaleLink href="/billing" data-testid={ids.lockedBillingLink}>
            {t('locked.openBilling')}
          </LocaleLink>
        </Button>
      </>
    );
  }
  return (
    <>
      <OfferPrice offer={offer} />
      <div className="flex flex-wrap justify-center gap-2">
        <Button asChild title={t('locked.upgrade')}>
          <LocaleLink href="/billing" data-testid={ids.lockedUpgrade}>
            {t('locked.upgrade')}
          </LocaleLink>
        </Button>
        {offer.trialDays !== null && offer.trialDays > 0 && (
          <Button
            asChild
            variant="outline"
            title={t('locked.startTrial', { days: offer.trialDays })}
          >
            <LocaleLink href="/billing" data-testid={ids.lockedStartTrial}>
              {t('locked.startTrial', { days: offer.trialDays })}
            </LocaleLink>
          </Button>
        )}
      </div>
    </>
  );
}

function OfferPrice({ offer }: { offer: Offer }) {
  const t = useTranslations('features');
  const { currency } = useFormatNumber();
  if (offer.amountPaise === null) return null;
  const amount = currency(Number(BigInt(offer.amountPaise)) / 100, offer.currency ?? undefined);
  return (
    <p className="text-lg font-semibold" data-testid={ids.lockedPrice}>
      {offer.interval
        ? t('locked.pricePer', { amount, interval: offer.interval })
        : t('locked.price', { amount })}
    </p>
  );
}
