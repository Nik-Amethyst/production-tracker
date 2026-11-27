export type { ResourceKind, Line, MovementRef, ResourceView } from './domain/stock';
export { checkCanReserve, checkCanConsume } from './domain/stock';
export { reserve, release, consume, receive, getResourcesByIds } from './service';
export type { ReceiveLine, ReceiveRef } from './service';
export { convert, convertibleUoms } from './convert';
export type { Conversion, Uom } from './convert';
export {
  listUoms, createUom, updateUom, setUomActive, deleteUom,
  listConversions, createConversion, updateConversion, deleteConversion,
  createResource, updateResource, setResourceActive, deleteResource,
} from './master';
export type { MasterCtx } from './master';
export type { Movement, LotSummary, LotUse, FreeLot } from './queries';
export type { LotBalance } from './domain/lots';
export {
  listResources, getResourceByCode, getResourceLedger, getLowStock, getConsumptionByDay, getConsumptionTotals,
  hasMovementsForStep, listLots, getOrderLots, getLotUses, getFreeLots,
} from './queries';
export { lotsOf } from './service';
export { holdLot, releaseLot, listLotHolds, placeHold } from './holds';
export type { LotHold } from './holds';
