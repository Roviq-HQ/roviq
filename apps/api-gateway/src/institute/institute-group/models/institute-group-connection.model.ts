import { createConnectionType } from '../../../common/pagination/relay-pagination.model.ts';
import { InstituteGroupModel } from './institute-group.model.ts';

export const { ConnectionType: InstituteGroupConnection, EdgeType: InstituteGroupEdge } =
  createConnectionType(InstituteGroupModel, 'InstituteGroup');
