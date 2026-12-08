import { createConnectionType } from '../../../common/pagination/relay-pagination.model.ts';
import { InstituteModel } from './institute.model.ts';

export const { ConnectionType: InstituteConnection, EdgeType: InstituteEdge } =
  createConnectionType(InstituteModel, 'Institute');
