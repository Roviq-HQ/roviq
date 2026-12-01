import { Field, ID, InputType } from '@nestjs/graphql';
import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsString, IsUUID, MaxLength } from 'class-validator';

@InputType({ description: 'Subjects of the board catalog to give a class.' })
export class ImportCatalogSubjectsInput {
  @IsUUID()
  @Field(() => ID)
  standardId!: string;

  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  @Field(() => [String], { description: 'Keys of `subjectCatalog`, 1 to 100.' })
  keys!: string[];
}
