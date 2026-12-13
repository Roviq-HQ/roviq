import { Field, InputType } from '@nestjs/graphql';
import { IsOptional, IsString } from 'class-validator';

@InputType({
  description:
    'Self-service profile update of personal metadata. Cannot change name, DOB, gender, or ' +
    'identity documents (admin-only fields). The mobile number changes only with a code: ' +
    '`requestPhoneChangeCode`, `confirmPhoneChange`.',
})
export class UpdateMyProfileInput {
  @Field(() => String, {
    nullable: true,
    description: 'Nationality (free text, e.g. "Indian"). Null to clear.',
  })
  @IsOptional()
  @IsString()
  nationality?: string | null;

  @Field(() => String, {
    nullable: true,
    description: 'Religion (free text). Null to clear.',
  })
  @IsOptional()
  @IsString()
  religion?: string | null;

  @Field(() => String, {
    nullable: true,
    description: 'Mother tongue (free text, e.g. "Hindi"). Null to clear.',
  })
  @IsOptional()
  @IsString()
  motherTongue?: string | null;
}
