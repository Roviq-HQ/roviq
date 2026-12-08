import { Injectable, Scope } from '@nestjs/common';
import type { InstituteTzShape } from '../../common/timezone/index.ts';
import { OwnInstituteRepository } from '../management/repositories/own-institute.repository.ts';

/** The caller's own institute's timezone, read at most once per request. */
@Injectable({ scope: Scope.REQUEST })
export class InstituteTimezoneLoader {
  private timezone: Promise<InstituteTzShape> | null = null;

  constructor(private readonly institutes: OwnInstituteRepository) {}

  load(): Promise<InstituteTzShape> {
    this.timezone ??= this.institutes
      .find()
      .then((institute) => ({ timezone: institute?.timezone }));
    return this.timezone;
  }
}
