'use client';

import { INDIAN_STATE_VALUES, type IndianState } from '@roviq/common-types';
import {
  Button,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLabelWithInfo,
  FieldSet,
  fieldErrorMessages,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Spinner,
  withFieldGroup,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { useStore } from '@tanstack/react-form';
import { addressHelp } from '@web/help/institute-settings/address.help';
import { Check, ChevronsUpDown, MapPin } from 'lucide-react';
import { useTranslations } from 'next-intl';
import * as React from 'react';
import { PIN_CODE_LOOKUP_URL } from '../../../../../../../security/external-origins';

const { instituteSettings } = testIds;

/** Shape of one PIN lookup result from api.postalpincode.in. */
interface PostOffice {
  Name: string;
  District: string;
  State: string;
  Country: string;
}

interface PincodeApiResponse {
  Status: 'Success' | 'Error' | '404';
  Message: string;
  PostOffice: PostOffice[] | null;
}

interface PincodeLookupResult {
  city: string;
  district: string;
  state: string;
}

/**
 * Look up an Indian 6-digit PIN code via api.postalpincode.in.
 * Returns null if not found or on network failure — caller decides UX.
 */
async function lookupPincode(
  pin: string,
  signal: AbortSignal,
): Promise<PincodeLookupResult | null> {
  try {
    const res = await fetch(`${PIN_CODE_LOOKUP_URL}/${pin}`, {
      signal,
      // Public, anonymous endpoint — no credentials.
      credentials: 'omit',
    });
    if (!res.ok) return null;
    const payload = (await res.json()) as PincodeApiResponse[];
    const first = payload[0];
    if (first?.Status !== 'Success' || !first.PostOffice?.length) {
      return null;
    }
    const office = first.PostOffice[0];
    if (!office) return null;
    return {
      city: office.Name,
      district: office.District,
      state: office.State,
    };
  } catch {
    return null;
  }
}

function isIndianState(value: string): value is IndianState {
  return (INDIAN_STATE_VALUES as readonly string[]).includes(value);
}

/** Normalise a human-readable API state name to an `IndianState` UPPER_SNAKE value. */
function matchIndianState(apiState: string): IndianState | null {
  const key = apiState
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '_')
    .replace(/&/g, 'AND')
    .replace(/__+/g, '_')
    .replace(/_$/g, '') as IndianState;
  return INDIAN_STATE_VALUES.includes(key) ? key : null;
}

interface AddressShape {
  line1?: string;
  line2?: string;
  line3?: string;
  city?: string;
  district?: string;
  state?: string;
  postalCode?: string;
  coordinates?: { lat?: unknown; lng?: unknown };
}

const NO_ADDRESS: AddressShape = {};

const NO_PROPS: { allowedStates?: readonly IndianState[] } = {};

/**
 * A postal address with PIN lookup: `<AddressForm form={form} fields="address" />`.
 * `allowedStates` narrows the state list, e.g. to Rajasthan for RBSE (rule [HBCFO]); all Indian
 * states and union territories by default.
 */
export const AddressForm = withFieldGroup({
  defaultValues: NO_ADDRESS,
  props: NO_PROPS,
  render: function AddressForm({ group, allowedStates }) {
    const t = useTranslations('instituteSettings.info');
    const tGeo = useTranslations('geography');

    // Subscribe to address values so the preview, PIN lookup, and state
    // synchronisation effects re-run when fields change.
    const address = useStore(group.store, (state) => state.values);
    const currentState = address.state ?? '';
    const currentCity = address.city ?? '';
    const currentDistrict = address.district ?? '';
    const line1 = address.line1 ?? '';
    const line2 = address.line2 ?? '';
    const line3 = address.line3 ?? '';
    const postalCode = address.postalCode ?? '';

    const [statePopoverOpen, setStatePopoverOpen] = React.useState(false);
    const [isLookingUpPin, setIsLookingUpPin] = React.useState(false);
    const [pinLookupError, setPinLookupError] = React.useState<string | null>(null);
    const lookupAbortRef = React.useRef<AbortController | null>(null);

    const visibleStates = React.useMemo<readonly IndianState[]>(
      () => allowedStates ?? INDIAN_STATE_VALUES,
      [allowedStates],
    );

    // Ensure the currently-selected state is still valid when the allowed
    // list narrows (e.g. user switches board). Reset if not.
    React.useEffect(() => {
      if (!currentState) return;
      const stillAllowed = visibleStates.some((s) => s === currentState);
      if (!stillAllowed) {
        group.setFieldValue('state', '');
      }
    }, [currentState, visibleStates, group]);

    async function handlePincodeBlur(value: string) {
      // Validate shape via the form first.
      await group.validateField('postalCode', 'blur');
      if (!/^\d{6}$/.test(value)) return;

      // Cancel in-flight lookup.
      lookupAbortRef.current?.abort();
      const controller = new AbortController();
      lookupAbortRef.current = controller;

      setIsLookingUpPin(true);
      setPinLookupError(null);
      const result = await lookupPincode(value, controller.signal);
      if (controller.signal.aborted) return;
      setIsLookingUpPin(false);

      if (!result) {
        setPinLookupError(t('pinLookupNotFound'));
        return;
      }

      // Only auto-fill empty fields — never overwrite user input.
      if (!currentCity) {
        group.setFieldValue('city', result.city);
      }
      if (!currentDistrict) {
        group.setFieldValue('district', result.district);
      }
      if (!currentState) {
        const matched = matchIndianState(result.state);
        if (matched && visibleStates.includes(matched)) {
          group.setFieldValue('state', matched);
        }
      }
    }

    // Abort any in-flight PIN lookup on unmount to avoid state updates on
    // unmounted components.
    React.useEffect(() => {
      return () => {
        lookupAbortRef.current?.abort();
      };
    }, []);

    // Formatted address preview (see [HBCFO]).
    const previewLines = [
      line1,
      line2,
      line3,
      [currentCity, currentDistrict].filter(Boolean).join(', '),
      [isIndianState(currentState) ? tGeo(`states.${currentState}`) : currentState, postalCode]
        .filter(Boolean)
        .join(' - '),
      tGeo('india'),
    ].filter((l) => l && l.trim().length > 0);

    return (
      <FieldSet className="space-y-6">
        <FieldGroup>
          <group.Field name="line1">
            {(field) => {
              const errors = fieldErrorMessages(field);
              const invalid = errors.length > 0;
              const value = typeof field.state.value === 'string' ? field.state.value : '';
              return (
                <Field data-invalid={invalid || undefined}>
                  <FieldLabel htmlFor="address-line1">{t('line1')}</FieldLabel>
                  <Input
                    id="address-line1"
                    data-testid={instituteSettings.addressLine1Input}
                    name={field.name}
                    value={value}
                    onChange={(e) => field.handleChange(e.target.value)}
                    onBlur={field.handleBlur}
                    placeholder={t('line1Placeholder')}
                    aria-invalid={invalid || undefined}
                    aria-describedby={describedBy('address-line1', invalid)}
                    autoComplete="address-line1"
                  />
                  <FieldDescription id="address-line1-desc">
                    {t('line1Description')}
                  </FieldDescription>
                  {invalid && (
                    <FieldError
                      id="address-line1-error"
                      data-testid={instituteSettings.addressLine1Error}
                      errors={errors}
                    />
                  )}
                </Field>
              );
            }}
          </group.Field>

          <group.Field name="line2">
            {(field) => {
              const value = typeof field.state.value === 'string' ? field.state.value : '';
              return (
                <Field>
                  <FieldLabel htmlFor="address-line2">{t('line2')}</FieldLabel>
                  <Input
                    id="address-line2"
                    data-testid={instituteSettings.addressLine2Input}
                    name={field.name}
                    value={value}
                    onChange={(e) => field.handleChange(e.target.value)}
                    onBlur={field.handleBlur}
                    placeholder={t('line2Placeholder')}
                    autoComplete="address-line2"
                  />
                  <FieldDescription>{t('line2Description')}</FieldDescription>
                </Field>
              );
            }}
          </group.Field>

          <group.Field name="line3">
            {(field) => {
              const value = typeof field.state.value === 'string' ? field.state.value : '';
              return (
                <Field>
                  <FieldLabel htmlFor="address-line3">{t('line3')}</FieldLabel>
                  <Input
                    id="address-line3"
                    data-testid={instituteSettings.addressLine3Input}
                    name={field.name}
                    value={value}
                    onChange={(e) => field.handleChange(e.target.value)}
                    onBlur={field.handleBlur}
                    placeholder={t('line3Placeholder')}
                    autoComplete="address-line3"
                  />
                  <FieldDescription>{t('line3Description')}</FieldDescription>
                </Field>
              );
            }}
          </group.Field>

          <div className="grid grid-cols-1 gap-4 @md/field-group:grid-cols-2">
            <group.Field name="postalCode">
              {(field) => {
                const errors = fieldErrorMessages(field);
                const invalid = errors.length > 0;
                const value = typeof field.state.value === 'string' ? field.state.value : '';
                return (
                  <Field data-invalid={invalid || undefined}>
                    <FieldLabelWithInfo htmlFor="address-postal-code" help={addressHelp.postalCode}>
                      {t('postalCode')}
                    </FieldLabelWithInfo>
                    <Input
                      id="address-postal-code"
                      data-testid={instituteSettings.addressPostalCodeInput}
                      name={field.name}
                      value={value}
                      onChange={(e) => field.handleChange(e.target.value)}
                      onBlur={async (e) => {
                        field.handleBlur();
                        await handlePincodeBlur(e.target.value.trim());
                      }}
                      placeholder={t('postalCodePlaceholder')}
                      inputMode="numeric"
                      pattern="\d{6}"
                      maxLength={6}
                      autoComplete="postal-code"
                      aria-invalid={invalid || undefined}
                      aria-busy={isLookingUpPin}
                      aria-describedby={describedBy('address-postal-code', invalid)}
                    />
                    <FieldDescription id="address-postal-code-desc">
                      {isLookingUpPin ? (
                        <span className="inline-flex items-center gap-1.5">
                          <Spinner className="size-3" aria-hidden="true" />
                          {t('pinLookupLoading')}
                        </span>
                      ) : (
                        t('postalCodeDescription')
                      )}
                    </FieldDescription>
                    {invalid && (
                      <FieldError
                        id="address-postal-code-error"
                        data-testid={instituteSettings.addressPostalCodeError}
                        errors={errors}
                      />
                    )}
                    {pinLookupError && !invalid && (
                      <FieldDescription className="text-amber-600 dark:text-amber-500">
                        {pinLookupError}
                      </FieldDescription>
                    )}
                  </Field>
                );
              }}
            </group.Field>

            <group.Field name="state">
              {(field) => {
                const errors = fieldErrorMessages(field);
                const invalid = errors.length > 0;
                const value = typeof field.state.value === 'string' ? field.state.value : '';
                return (
                  <Field data-invalid={invalid || undefined}>
                    <FieldLabelWithInfo
                      htmlFor="address-state"
                      help={allowedStates ? addressHelp.stateFiltered : undefined}
                    >
                      {allowedStates
                        ? t('stateFiltered', { count: visibleStates.length })
                        : t('state')}
                    </FieldLabelWithInfo>
                    <Popover open={statePopoverOpen} onOpenChange={setStatePopoverOpen}>
                      <PopoverTrigger asChild>
                        <Button
                          id="address-state"
                          data-testid={instituteSettings.addressStateTrigger}
                          type="button"
                          variant="outline"
                          role="combobox"
                          aria-expanded={statePopoverOpen}
                          aria-invalid={invalid || undefined}
                          aria-describedby={describedBy('address-state', invalid)}
                          aria-label={t('state')}
                          className="w-full justify-between font-normal"
                        >
                          <span className={value ? '' : 'text-muted-foreground'}>
                            {value ? tGeo(`states.${value}`) : t('statePlaceholder')}
                          </span>
                          <ChevronsUpDown
                            className="ms-2 size-4 shrink-0 opacity-50"
                            aria-hidden="true"
                          />
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="w-[min(22rem,calc(100vw-2rem))] p-0">
                        <Command>
                          <CommandInput placeholder={t('stateSearchPlaceholder')} />
                          <CommandList>
                            <CommandEmpty>{t('stateEmpty')}</CommandEmpty>
                            <CommandGroup>
                              {visibleStates.map((state) => (
                                <CommandItem
                                  key={state}
                                  value={tGeo(`states.${state}`)}
                                  onSelect={() => {
                                    field.handleChange(state);
                                    setStatePopoverOpen(false);
                                  }}
                                >
                                  <Check
                                    className={`me-2 size-4 ${
                                      value === state ? 'opacity-100' : 'opacity-0'
                                    }`}
                                    aria-hidden="true"
                                  />
                                  {tGeo(`states.${state}`)}
                                </CommandItem>
                              ))}
                            </CommandGroup>
                          </CommandList>
                        </Command>
                      </PopoverContent>
                    </Popover>
                    <FieldDescription id="address-state-desc">
                      {t('stateDescription')}
                    </FieldDescription>
                    {invalid && (
                      <FieldError
                        id="address-state-error"
                        data-testid={instituteSettings.addressStateError}
                        errors={errors}
                      />
                    )}
                  </Field>
                );
              }}
            </group.Field>
          </div>

          <div className="grid grid-cols-1 gap-4 @md/field-group:grid-cols-2">
            <group.Field name="city">
              {(field) => {
                const errors = fieldErrorMessages(field);
                const invalid = errors.length > 0;
                const value = typeof field.state.value === 'string' ? field.state.value : '';
                return (
                  <Field data-invalid={invalid || undefined}>
                    <FieldLabel htmlFor="address-city">{t('city')}</FieldLabel>
                    <Input
                      id="address-city"
                      data-testid={instituteSettings.addressCityInput}
                      name={field.name}
                      value={value}
                      onChange={(e) => field.handleChange(e.target.value)}
                      onBlur={field.handleBlur}
                      placeholder={t('cityPlaceholder')}
                      autoComplete="address-level2"
                      aria-invalid={invalid || undefined}
                      aria-describedby={describedBy('address-city', invalid)}
                    />
                    <FieldDescription id="address-city-desc">
                      {t('cityDescription')}
                    </FieldDescription>
                    {invalid && (
                      <FieldError
                        id="address-city-error"
                        data-testid={instituteSettings.addressCityError}
                        errors={errors}
                      />
                    )}
                  </Field>
                );
              }}
            </group.Field>

            <group.Field name="district">
              {(field) => {
                const errors = fieldErrorMessages(field);
                const invalid = errors.length > 0;
                const value = typeof field.state.value === 'string' ? field.state.value : '';
                return (
                  <Field data-invalid={invalid || undefined}>
                    <FieldLabel htmlFor="address-district">{t('district')}</FieldLabel>
                    <Input
                      id="address-district"
                      data-testid={instituteSettings.addressDistrictInput}
                      name={field.name}
                      value={value}
                      onChange={(e) => field.handleChange(e.target.value)}
                      onBlur={field.handleBlur}
                      placeholder={t('districtPlaceholder')}
                      aria-invalid={invalid || undefined}
                      aria-describedby={describedBy('address-district', invalid)}
                    />
                    <FieldDescription id="address-district-desc">
                      {t('districtDescription')}
                    </FieldDescription>
                    {invalid && (
                      <FieldError
                        id="address-district-error"
                        data-testid={instituteSettings.addressDistrictError}
                        errors={errors}
                      />
                    )}
                  </Field>
                );
              }}
            </group.Field>
          </div>

          <div className="grid grid-cols-1 gap-4 @md/field-group:grid-cols-2">
            <group.Field name="coordinates.lat">
              {(field) => {
                const errors = fieldErrorMessages(field);
                const invalid = errors.length > 0;
                const raw = field.state.value;
                const value = typeof raw === 'number' && !Number.isNaN(raw) ? String(raw) : '';
                return (
                  <Field data-invalid={invalid || undefined}>
                    <FieldLabelWithInfo htmlFor="address-lat" help={addressHelp.coordinates}>
                      {t('latitude')}
                    </FieldLabelWithInfo>
                    <Input
                      id="address-lat"
                      data-testid={instituteSettings.addressLatInput}
                      name={field.name}
                      type="number"
                      step="any"
                      min={-90}
                      max={90}
                      value={value}
                      onChange={(e) => {
                        const next = e.target.value;
                        if (next === '') {
                          field.handleChange(undefined);
                          return;
                        }
                        const parsed = Number(next);
                        field.handleChange(Number.isNaN(parsed) ? undefined : parsed);
                      }}
                      onBlur={field.handleBlur}
                      placeholder={t('latitudePlaceholder')}
                      aria-invalid={invalid || undefined}
                      aria-describedby={describedBy('address-lat', invalid)}
                    />
                    <FieldDescription id="address-lat-desc">
                      {t('latitudeDescription')}
                    </FieldDescription>
                    {invalid && (
                      <FieldError
                        id="address-lat-error"
                        data-testid={instituteSettings.addressLatError}
                        errors={errors}
                      />
                    )}
                  </Field>
                );
              }}
            </group.Field>

            <group.Field name="coordinates.lng">
              {(field) => {
                const errors = fieldErrorMessages(field);
                const invalid = errors.length > 0;
                const raw = field.state.value;
                const value = typeof raw === 'number' && !Number.isNaN(raw) ? String(raw) : '';
                return (
                  <Field data-invalid={invalid || undefined}>
                    <FieldLabel htmlFor="address-lng">{t('longitude')}</FieldLabel>
                    <Input
                      id="address-lng"
                      data-testid={instituteSettings.addressLngInput}
                      name={field.name}
                      type="number"
                      step="any"
                      min={-180}
                      max={180}
                      value={value}
                      onChange={(e) => {
                        const next = e.target.value;
                        if (next === '') {
                          field.handleChange(undefined);
                          return;
                        }
                        const parsed = Number(next);
                        field.handleChange(Number.isNaN(parsed) ? undefined : parsed);
                      }}
                      onBlur={field.handleBlur}
                      placeholder={t('longitudePlaceholder')}
                      aria-invalid={invalid || undefined}
                      aria-describedby={describedBy('address-lng', invalid)}
                    />
                    <FieldDescription id="address-lng-desc">
                      {t('longitudeDescription')}
                    </FieldDescription>
                    {invalid && (
                      <FieldError
                        id="address-lng-error"
                        data-testid={instituteSettings.addressLngError}
                        errors={errors}
                      />
                    )}
                  </Field>
                );
              }}
            </group.Field>
          </div>
        </FieldGroup>

        {previewLines.length > 0 && (
          <div
            className="rounded-md border border-dashed border-border bg-muted/30 p-4"
            aria-live="polite"
          >
            <div className="mb-2 flex items-center gap-2 text-xs font-medium text-muted-foreground uppercase tracking-wide">
              <MapPin className="size-3.5" aria-hidden="true" />
              {t('addressPreview')}
            </div>
            <address className="text-sm not-italic leading-relaxed">
              {previewLines.map((line) => (
                <div key={line}>{line}</div>
              ))}
            </address>
          </div>
        )}
      </FieldSet>
    );
  },
});

/** The input's `aria-describedby`: its description, and its error while one is shown. */
function describedBy(inputId: string, invalid: boolean) {
  return invalid ? `${inputId}-desc ${inputId}-error` : `${inputId}-desc`;
}
