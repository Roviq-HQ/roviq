import { useAppForm } from '@roviq/ui';
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../../../../../../../__test-utils__/render-with-providers';
import { BRANDING_COLOR_FIELDS, BrandingPreview } from '../branding-preview';

function Preview() {
  const form = useAppForm({ defaultValues: { primaryColor: '', secondaryColor: '' } });
  return (
    <BrandingPreview
      form={form}
      fields={BRANDING_COLOR_FIELDS}
      name="Saraswati Vidya Mandir"
      logoUrl={null}
    />
  );
}

describe('BrandingPreview', () => {
  it("should show the institute's own name", () => {
    renderWithProviders(<Preview />);

    expect(screen.getByText('Saraswati Vidya Mandir')).toBeInTheDocument();
    expect(screen.queryByText('Institute Name')).not.toBeInTheDocument();
  });

  it('should show the sample menu in the reader language', () => {
    renderWithProviders(<Preview />, { locale: 'hi' });

    expect(screen.getByText('स्टूडेंट')).toBeInTheDocument();
    expect(screen.queryByText('Students')).not.toBeInTheDocument();
  });
});
