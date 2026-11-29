import { Field, InputType } from '@nestjs/graphql';
import { IsOptional, IsString } from 'class-validator';

// The service checks the values, so every bad one answers PRIVACY_CONTACT_INVALID.
@InputType({ description: 'A name, and at least one of e-mail and phone' })
export class UpdatePrivacyContactInput {
  @Field({ description: '2 to 120 characters' })
  @IsString()
  name!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  email?: string | null;

  @Field(() => String, {
    nullable: true,
    description: '7 to 19 digits, spaces and hyphens, with an optional leading +',
  })
  @IsOptional()
  @IsString()
  phone?: string | null;
}
