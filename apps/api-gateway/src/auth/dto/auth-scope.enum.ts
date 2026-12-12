import { registerEnumType } from '@nestjs/graphql';
import { AuthScope } from '@roviq/common-types';

registerEnumType(AuthScope, {
  name: 'AuthScope',
  description:
    'The portal a sign-in is for: platform (admin portal), reseller (reseller portal) or institute.',
});

export { AuthScope };
