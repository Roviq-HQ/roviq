import { gql, useMutation, useQuery, useSubscription } from '@roviq/graphql';
import type {
  InstituteBrandingUpdatedData,
  InstituteConfigUpdatedData,
  MyInstituteData,
  UpdateInstituteBrandingData,
  UpdateInstituteConfigData,
  UpdateInstituteInfoData,
} from './types';

// ─── Fragment ────────────────────────────────────────────────────────────────

const INSTITUTE_FIELDS = gql`
  fragment InstituteFields on InstituteModel {
    id
    name
    slug
    code
    type
    structureFramework
    setupStatus
    departments
    version
    contact { phones { countryCode number isPrimary isWhatsappEnabled label } emails { address isPrimary label } }
    address { line1 line2 line3 city district state postalCode country coordinates { lat lng } }
    timezone
    currency
    settings
    supportedLocales
    defaultLocale
    status
    createdAt
    updatedAt
    branding {
      id
      logo { id url(variant: MD) width height placeholder }
      favicon { id url(variant: SM) width height placeholder }
      coverImage { id url(variant: FULL) width height placeholder }
      primaryColor
      secondaryColor
      themeIdentifier
    }
    config {
      id
      attendanceType
      openingTime
      closingTime
      shifts {
        name
        start
        end
      }
      notificationPreferences
      payrollConfig
      gradingSystem
      termStructure {
        label
        startDate
        endDate
      }
      sectionStrengthNorms {
        optimal
        hardMax
        exemptionAllowed
      }
      admissionNumberConfig {
        format
        yearFormat
        prefixes
        noPrefixFromClass
      }
      tcClearanceDepartments
    }
    identifiers {
      id
      type
      value
      issuingAuthority
      validFrom
      validTo
    }
    affiliations {
      id
      board
      affiliationStatus
      affiliationNumber
      grantedLevel
      validFrom
      validTo
      nocNumber
      nocDate
    }
  }
`;

// ─── Query ───────────────────────────────────────────────────────────────────

const MY_INSTITUTE_QUERY = gql`
  query MyInstituteSettings {
    myInstitute {
      ...InstituteFields
    }
  }
  ${INSTITUTE_FIELDS}
`;

export function useMyInstitute() {
  return useQuery<MyInstituteData>(MY_INSTITUTE_QUERY, {
    fetchPolicy: 'cache-and-network',
  });
}

// ─── Mutations ───────────────────────────────────────────────────────────────

const UPDATE_INSTITUTE_INFO = gql`
  mutation UpdateInstituteInfo($input: UpdateInstituteInfoInput!) {
    updateInstituteInfo(input: $input) {
      ...InstituteFields
    }
  }
  ${INSTITUTE_FIELDS}
`;

const UPDATE_INSTITUTE_BRANDING = gql`
  mutation UpdateInstituteBranding($input: UpdateInstituteBrandingInput!) {
    updateInstituteBranding(input: $input) {
      ...InstituteFields
    }
  }
  ${INSTITUTE_FIELDS}
`;

const UPDATE_INSTITUTE_CONFIG = gql`
  mutation UpdateInstituteConfig($input: UpdateInstituteConfigInput!) {
    updateInstituteConfig(input: $input) {
      ...InstituteFields
    }
  }
  ${INSTITUTE_FIELDS}
`;

export function useUpdateInstituteInfo() {
  return useMutation<UpdateInstituteInfoData, { input: Record<string, unknown> }>(
    UPDATE_INSTITUTE_INFO,
  );
}

export function useUpdateInstituteBranding() {
  return useMutation<UpdateInstituteBrandingData, { input: Record<string, unknown> }>(
    UPDATE_INSTITUTE_BRANDING,
  );
}

export function useUpdateInstituteConfig() {
  return useMutation<UpdateInstituteConfigData, { input: Record<string, unknown> }>(
    UPDATE_INSTITUTE_CONFIG,
  );
}

// ─── Subscriptions ───────────────────────────────────────────────────────────

const INSTITUTE_BRANDING_UPDATED = gql`
  subscription InstituteBrandingUpdated {
    instituteBrandingUpdated {
      ...InstituteFields
    }
  }
  ${INSTITUTE_FIELDS}
`;

const INSTITUTE_CONFIG_UPDATED = gql`
  subscription InstituteConfigUpdated {
    instituteConfigUpdated {
      ...InstituteFields
    }
  }
  ${INSTITUTE_FIELDS}
`;

export function useInstituteBrandingSubscription() {
  return useSubscription<InstituteBrandingUpdatedData>(INSTITUTE_BRANDING_UPDATED);
}

export function useInstituteConfigSubscription() {
  return useSubscription<InstituteConfigUpdatedData>(INSTITUTE_CONFIG_UPDATED);
}
