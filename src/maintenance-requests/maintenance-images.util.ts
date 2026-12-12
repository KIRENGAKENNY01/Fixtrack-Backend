/**
 * The image-upload rules are shared with work-order evidence photos. They live
 * in `common/storage` and are re-exported here so the maintenance-request
 * controller, service and tests keep a single import path.
 */
export * from '../common/storage/image-upload.util.js';
