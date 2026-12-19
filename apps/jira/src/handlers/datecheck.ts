// The daily date check's scheduled trigger (manifest: scheduledTrigger date-check-daily; domain/datecheck.ts). It runs
// with no user, on the UTC day, and logs counts only: never a model ID, a work item's content or a name.

import { dateCheckPorts } from "../adapters/datecheck";
import { planWatchPorts } from "../adapters/planwatch";
import { runDateCheck } from "../domain/datecheck";
import { watchPlans } from "../domain/planwatch";

export async function daily(): Promise<void> {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const run = await runDateCheck(dateCheckPorts(), {
      by: "schedule",
      today,
    });
    // Each day's plans, so a release change has one to compare with (domain/planwatch.ts). Best effort, but a failure
    // is logged by its class (audit 21 Nov 2026, D4).
    await watchPlans(planWatchPorts, null, today).catch((error: unknown) =>
      console.log(
        JSON.stringify({
          op: "plan-record",
          by: "schedule",
          outcome: error instanceof Error ? error.name : "error",
        }),
      ),
    );
    console.log(
      JSON.stringify({
        op: "date-check",
        by: "schedule",
        checked: run.checked,
        reminded: run.reminded.length,
        opened: run.opened.length,
        failed: run.failed,
        more: run.more,
      }),
    );
  } catch (error) {
    // Not retried by the platform: the next day's run tries again. Setup's Health says it failed, so the tab's "last
    // checked" line isn't the only trace (audit 21 Nov 2026, D4).
    const outcome = error instanceof Error ? error.name : "error";
    console.log(JSON.stringify({ op: "date-check", by: "schedule", outcome }));
    await planWatchPorts
      .note("date-check-failed", outcome)
      .catch(() => undefined);
  }
}
