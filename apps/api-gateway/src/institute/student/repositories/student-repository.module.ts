import { Module } from '@nestjs/common';
import { StudentDrizzleRepository } from './student.drizzle-repository.ts';
import { StudentRepository } from './student.repository.ts';
import { StudentAcademicDrizzleRepository } from './student-academic.drizzle-repository.ts';
import { StudentAcademicRepository } from './student-academic.repository.ts';
import { StudentIdentifierDrizzleRepository } from './student-identifier.drizzle-repository.ts';
import { StudentIdentifierRepository } from './student-identifier.repository.ts';

@Module({
  providers: [
    { provide: StudentRepository, useClass: StudentDrizzleRepository },
    { provide: StudentAcademicRepository, useClass: StudentAcademicDrizzleRepository },
    { provide: StudentIdentifierRepository, useClass: StudentIdentifierDrizzleRepository },
  ],
  exports: [StudentRepository, StudentAcademicRepository, StudentIdentifierRepository],
})
export class StudentRepositoryModule {}
