import { Field, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import { BoardType, CatalogSubjectStatus, SubjectType } from '@roviq/common-types';
import { SubjectModel } from './subject.model.ts';

registerEnumType(CatalogSubjectStatus, {
  name: 'CatalogSubjectStatus',
  description: 'What importing a catalog subject into a class does.',
  valuesMap: {
    NEW: { description: 'Creates the subject and links it to the class.' },
    IN_INSTITUTE: {
      description: 'Links the subject the institute already has, by name or board code.',
    },
    IN_CLASS: { description: 'Changes nothing: the class already has it.' },
  },
});

@ObjectType({ description: 'The institute’s own subject behind a catalog subject.' })
export class CatalogExistingSubjectModel {
  @Field()
  name!: string;

  @Field(() => SubjectType)
  type!: SubjectType;

  @Field()
  isMandatory!: boolean;

  @Field(() => Int, { nullable: true })
  theoryMarks!: number | null;

  @Field(() => Int, { nullable: true })
  practicalMarks!: number | null;

  @Field(() => Int, { nullable: true })
  internalMarks!: number | null;
}

@ObjectType({ description: 'A subject of a board’s catalog for one class level.' })
export class CatalogSubjectModel {
  @Field({ description: 'What `importCatalogSubjects` takes; unique within the class.' })
  key!: string;

  @Field(() => BoardType)
  board!: BoardType;

  @Field({ description: 'The name in the catalog. Catalogs hold one name, in English.' })
  name!: string;

  @Field(() => String, { nullable: true })
  shortName!: string | null;

  @Field(() => String, { nullable: true })
  boardCode!: string | null;

  @Field(() => SubjectType)
  type!: SubjectType;

  @Field()
  isMandatory!: boolean;

  @Field()
  hasPractical!: boolean;

  @Field(() => Int)
  theoryMarks!: number;

  @Field(() => Int)
  practicalMarks!: number;

  @Field(() => Int)
  internalMarks!: number;

  @Field()
  isElective!: boolean;

  @Field(() => String, { nullable: true })
  electiveGroup!: string | null;

  @Field(() => CatalogSubjectStatus)
  status!: CatalogSubjectStatus;

  @Field(() => CatalogExistingSubjectModel, {
    nullable: true,
    description:
      'The institute’s subject it stands for, as the class has or gets it; null when it is `NEW`.',
  })
  existing!: CatalogExistingSubjectModel | null;
}

@ObjectType({ description: 'What the catalogs of the institute’s boards hold for one class.' })
export class SubjectCatalogModel {
  @Field(() => [BoardType], {
    description: 'The boards the institute is affiliated to; a revoked affiliation is left out.',
  })
  boards!: BoardType[];

  @Field(() => [BoardType], { description: 'Those of `boards` that have a catalog.' })
  catalogBoards!: BoardType[];

  @Field(() => [CatalogSubjectModel], {
    description: 'Empty when no catalog covers the level of this class.',
  })
  subjects!: CatalogSubjectModel[];
}

@ObjectType({ description: 'What an import did.' })
export class CatalogImportModel {
  @Field(() => [SubjectModel], { description: 'New subjects of the institute, in the class.' })
  created!: SubjectModel[];

  @Field(() => [SubjectModel], {
    description: 'Subjects the institute had already, now in the class too; not changed.',
  })
  linked!: SubjectModel[];

  @Field(() => Int, { description: 'Chosen subjects the class had already.' })
  alreadyInClass!: number;
}
