import { Field, ID, InputType } from '@nestjs/graphql';
import { TcClearanceDepartment } from '@roviq/common-types';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

const trimmed = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

@InputType({ description: "A department's decision on a Transfer Certificate request" })
export class RecordTcClearanceInput {
  @Field(() => ID)
  @IsUUID()
  tcId!: string;

  @Field(() => TcClearanceDepartment)
  @IsEnum(TcClearanceDepartment)
  department!: TcClearanceDepartment;

  @Field({ description: 'True clears the student; false puts the request on hold' })
  @IsBoolean()
  cleared!: boolean;

  @Field(() => String, {
    nullable: true,
    description:
      'What is pending, required for a hold; a remark, optional for a clear. 3 to 500 characters, trimmed.',
  })
  @Transform(trimmed)
  // A clear may carry no note; a hold always says what is pending.
  @ValidateIf((input: RecordTcClearanceInput) => !input.cleared || Boolean(input.note))
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  note?: string | null;
}

@InputType({ description: "The principal clears a department's entry in its place" })
export class OverrideTcClearanceInput {
  @Field(() => ID)
  @IsUUID()
  tcId!: string;

  @Field(() => TcClearanceDepartment)
  @IsEnum(TcClearanceDepartment)
  department!: TcClearanceDepartment;

  @Field({ description: 'Why the principal clears it, 10 to 500 characters, trimmed' })
  @Transform(trimmed)
  @IsString()
  @MinLength(10)
  @MaxLength(500)
  reason!: string;
}
