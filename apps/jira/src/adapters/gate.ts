// Reads the three rows the merge gate's answer rests on (domain/gate.ts). Reads only.

import type { DecisionQuery } from "@modelpin/contract";
import { gateAnswer, type GateAnswer } from "../domain/gate";
import { keys } from "../domain/keys";
import { getCheckrun, getMigration } from "./entities";
import { decisionRecord } from "./panel";

export async function decisionFor(query: DecisionQuery): Promise<GateAnswer> {
  const id = keys.migrationId(query.repo_key, query.from_model);
  const record = await decisionRecord(id);
  if (!record) return "none";
  const [migration, run] = await Promise.all([
    getMigration(id),
    getCheckrun(keys.checkrun(record.runKey)),
  ]);
  return gateAnswer(query, record, migration ?? null, run ?? null);
}
