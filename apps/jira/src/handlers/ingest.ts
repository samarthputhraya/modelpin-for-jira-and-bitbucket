// Entry point of the `modelpin-ingest` web trigger (function `ingest`, static outputs; BUILD_BRIEF 7.1, 7.2).
// Thin: it wires Forge storage and the queue into the pure ingest logic in domain/ingest.ts. It also answers the
// merge gate's decision query (domain/gate.ts) from storage, as one of the same static outputs.

import { decisionFor } from "../adapters/gate";
import { liveIngestPorts } from "../adapters/live";
import { enqueue } from "../adapters/queue";
import {
  anyRepoMapped,
  claimNonce,
  isRepoMapped,
  readHealth,
  readSecret,
  releaseNonce,
  storeEvent,
  writeHealth,
} from "../adapters/storage";
import { makeIngest } from "../domain/ingest";

export const handler = makeIngest({
  secret: readSecret,
  anyMapping: anyRepoMapped,
  isMapped: isRepoMapped,
  claimNonce,
  releaseNonce,
  storeEvent,
  enqueue,
  readHealth,
  writeHealth,
  decisionFor,
  log: (entry) => console.log(JSON.stringify(entry)),
  nowMs: () => Date.now(),
  live: liveIngestPorts,
});
