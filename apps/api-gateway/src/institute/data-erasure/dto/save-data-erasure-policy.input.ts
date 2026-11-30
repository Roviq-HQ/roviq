import { Field, InputType, Int } from '@nestjs/graphql';
import { ERASURE_ROW_KEYS, ErasureRowKey } from '@roviq/common-types';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  Min,
  ValidateNested,
} from 'class-validator';

@InputType()
export class ErasureRowChoiceInput {
  @Field(() => ErasureRowKey)
  @IsEnum(ErasureRowKey)
  key!: ErasureRowKey;

  @Field({ description: 'Erase it while the student studies here' })
  @IsBoolean()
  enrolled!: boolean;

  @Field({ description: 'Erase it after the student has left; true whenever `enrolled` is' })
  @IsBoolean()
  left!: boolean;
}

@InputType({ description: 'What an erasure request erases in the institute' })
export class SaveDataErasurePolicyInput {
  @Field(() => [ErasureRowChoiceInput], { description: 'Every row exactly once' })
  @IsArray()
  // Room for a repeated row, which answers ERASURE_POLICY_INVALID.
  @ArrayMaxSize(ERASURE_ROW_KEYS.length * 2)
  @ValidateNested({ each: true })
  @Type(() => ErasureRowChoiceInput)
  rows!: ErasureRowChoiceInput[];

  @Field(() => Int, {
    description:
      'The version the form was opened with, 0 when not set up; another one stored now: CONCURRENT_MODIFICATION',
  })
  @IsInt()
  @Min(0)
  expectedVersion!: number;
}
