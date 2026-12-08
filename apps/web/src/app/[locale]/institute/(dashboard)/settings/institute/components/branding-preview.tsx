'use client';

import { withFieldGroup } from '@roviq/ui';
import { useStore } from '@tanstack/react-form';
import Image from 'next/image';
import { useTranslations } from 'next-intl';

interface BrandingColors {
  primaryColor?: string | null;
  secondaryColor?: string | null;
}

const NO_COLORS: BrandingColors = {};

const PREVIEW_PROPS = {
  /** The institute's name in the reader's language. */
  name: '',
  /** Logo as it will look after saving: the newly picked one, the saved one, or none. */
  logoUrl: null as string | null,
};

/** Where the colours are in a form that keeps them at its top level. */
export const BRANDING_COLOR_FIELDS = {
  primaryColor: 'primaryColor',
  secondaryColor: 'secondaryColor',
} as const;

/** A sample header and menu in the form's colours. */
export const BrandingPreview = withFieldGroup({
  defaultValues: NO_COLORS,
  props: PREVIEW_PROPS,
  render: function BrandingPreview({ group, name, logoUrl }) {
    const t = useTranslations('instituteSettings.branding');

    const menu = [
      { key: 'dashboard', label: t('previewSample.dashboard') },
      { key: 'students', label: t('previewSample.students') },
      { key: 'staff', label: t('previewSample.staff') },
      { key: 'settings', label: t('previewSample.settings'), active: true },
    ];

    const primaryColor = useStore(group.store, (state) => state.values.primaryColor || '#1e40af');
    const secondaryColor = useStore(
      group.store,
      (state) => state.values.secondaryColor || '#e2e8f0',
    );

    return (
      <div className="overflow-hidden rounded-lg border">
        <div className="p-3">
          <p className="mb-2 text-xs font-medium text-muted-foreground">{t('preview')}</p>
        </div>

        {/* Mini header preview */}
        <div
          className="flex items-center gap-3 px-4 py-3"
          style={{ backgroundColor: primaryColor }}
        >
          {logoUrl ? (
            <Image
              src={logoUrl}
              alt=""
              width={32}
              height={32}
              className="rounded object-contain"
              unoptimized
            />
          ) : (
            <div
              className="flex size-8 items-center justify-center rounded text-xs font-bold text-white"
              style={{ backgroundColor: secondaryColor }}
            >
              {name.charAt(0)}
            </div>
          )}
          <span className="text-sm font-semibold text-white">{name}</span>
        </div>

        {/* Mini sidebar preview */}
        <div className="flex">
          <div className="w-48 space-y-1 p-3" style={{ backgroundColor: secondaryColor }}>
            {menu.map((item) => (
              <div
                key={item.key}
                className="rounded px-3 py-1.5 text-xs"
                style={{
                  backgroundColor: item.active ? primaryColor : 'transparent',
                  color: item.active ? '#ffffff' : '#374151',
                }}
              >
                {item.label}
              </div>
            ))}
          </div>
          <div className="flex-1 bg-background p-4">
            <div className="h-2 w-24 rounded bg-muted" />
            <div className="mt-2 h-2 w-32 rounded bg-muted" />
            <div className="mt-2 h-2 w-20 rounded bg-muted" />
          </div>
        </div>
      </div>
    );
  },
});
