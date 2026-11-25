export type { ResourceKind, Line, MovementRef, ResourceView } from './domain/stock';
export { checkCanReserve, checkCanConsume } from './domain/stock';
export { reserve, release, consume, restock, getResourcesByIds } from './service';
export type { Movement } from './queries';
export {
  listResources, getResourceByCode, getResourceLedger, getLowStock, getConsumptionByDay, getConsumptionTotals,
} from './queries';
