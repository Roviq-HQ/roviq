import { Field, ObjectType } from '@nestjs/graphql';

@ObjectType({ description: 'The signed-in person’s primary mobile number.' })
export class OwnPhoneNumber {
  @Field({ description: 'With the plus sign, for example `+91`.' })
  countryCode!: string;

  @Field({ description: 'The national number, digits only.' })
  number!: string;

  @Field({
    description:
      'True once the person typed back a code sent to this number. An unverified number the person saved themselves does not sign them in with a code; sending it again with `requestPhoneChangeCode` verifies it.',
  })
  isVerified!: boolean;
}
