import { Field, InputType } from '@nestjs/graphql';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsString, ValidateNested } from 'class-validator';

// The service checks language and length, so every bad text answers PRIVACY_NOTICE_INVALID.
@InputType({ description: 'The text of a privacy notice in one language' })
export class PrivacyNoticeTextInput {
  @Field({ description: "'en' or 'hi'" })
  @IsString()
  language!: string;

  @Field({ description: 'Plain text, 200 to 15,000 characters; line breaks are kept' })
  @IsString()
  content!: string;
}

@InputType({ description: 'A new version of the privacy notice' })
export class PublishPrivacyNoticeInput {
  @Field(() => [PrivacyNoticeTextInput], {
    description: 'One text per language. English is required.',
  })
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => PrivacyNoticeTextInput)
  texts!: PrivacyNoticeTextInput[];
}
