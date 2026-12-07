import { Field, ID, InputType, Int, registerEnumType } from '@nestjs/graphql';
import { RollNumberOrder } from '@roviq/common-types';
import { IsEnum, IsInt, IsOptional, IsString, IsUUID, MaxLength, Min } from 'class-validator';

registerEnumType(RollNumberOrder, {
  name: 'RollNumberOrder',
  description:
    "Order of a section's roll numbers: NAME (institute's first language), ADMISSION_NUMBER, GIRLS_FIRST or BOYS_FIRST (each then by name).",
});

@InputType({
  description: "Gives a section's students of one academic year roll numbers 1, 2, 3 …",
})
export class RenumberSectionRollNumbersInput {
  @Field(() => ID)
  @IsUUID()
  sectionId!: string;

  @Field(() => ID, {
    description: 'The year the section belongs to; it must be active or planned.',
  })
  @IsUUID()
  academicYearId!: string;

  @Field(() => RollNumberOrder, { defaultValue: RollNumberOrder.NAME })
  @IsEnum(RollNumberOrder)
  order!: RollNumberOrder;
}

@InputType({ description: "Sets or removes one student's roll number in one academic year." })
export class UpdateStudentRollNumberInput {
  @Field(() => ID, { description: 'The year record (StudentAcademicHistory.id).' })
  @IsUUID()
  studentAcademicId!: string;

  @Field(() => String, {
    nullable: true,
    description:
      '1 to 10 letters and digits after trimming; null or blank removes the number. Refused with ROLL_NUMBER_TAKEN (extension `holderStudentProfileId`) when another student of the section holds it in that year.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  rollNumber?: string | null;

  @Field(() => Int, {
    description: 'The version read with the record; CONCURRENT_MODIFICATION when it changed.',
  })
  @IsInt()
  @Min(0)
  version!: number;
}
