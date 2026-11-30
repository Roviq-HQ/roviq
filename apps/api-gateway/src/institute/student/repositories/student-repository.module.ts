import { Module } from '@nestjs/common';
import { StudentDrizzleRepository } from './student.drizzle-repository';
import { StudentRepository } from './student.repository';
import { StudentAcademicDrizzleRepository } from './student-academic.drizzle-repository';
import { StudentAcademicRepository } from './student-academic.repository';
import { StudentIdentifierDrizzleRepository } from './student-identifier.drizzle-repository';
import { StudentIdentifierRepository } from './student-identifier.repository';

@Module({
  providers: [
    { provide: StudentRepository, useClass: StudentDrizzleRepository },
    { provide: StudentAcademicRepository, useClass: StudentAcademicDrizzleRepository },
    { provide: StudentIdentifierRepository, useClass: StudentIdentifierDrizzleRepository },
  ],
  exports: [StudentRepository, StudentAcademicRepository, StudentIdentifierRepository],
})
export class StudentRepositoryModule {}
