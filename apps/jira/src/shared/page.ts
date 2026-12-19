// The contract between the global page "Modelpin" (src/frontend/page.tsx) and its resolver (src/handlers/resolver.ts):
// Setup's actions (shared/setup.ts) plus the Retiring models tab and the sample data. Types only.

import type { AddResult, StopResult } from "../domain/added";
import type { DateCheckRun } from "../domain/datecheck";
import type { DateCheckSummary } from "../domain/datecheck-copy";
import type {
  LiveCancelResult,
  LiveRemoveResult,
  LiveStartResult,
  LiveView,
} from "../domain/live";
import type { RetiringView } from "../domain/retiring";
import type { SamplePlan, SampleResult } from "../domain/sample";
import type { Refusal, SetupDefs } from "./setup";

export interface SampleStatus {
  loaded: boolean;
  /** A load stopped part way: the page offers to finish it or remove what was loaded. */
  partial: boolean;
  /** The [Sample] migration work item, once loaded. */
  issueKey: string | null;
  /** How the loaded sample's release plan was made: its releases in the space (Move works) or the example plan. */
  plan: SamplePlan | null;
}

/** Where Load sample puts its two work items: Setup's default, else the first space the admin can create in. */
export interface SampleTarget {
  projectKey: string;
  projectName: string;
  issueTypeId: string;
  issueTypeName: string;
}

export type PageDefs = SetupDefs & {
  /** For every user; rows are limited to work items they can browse. `today` is the viewer's date (yyyy-mm-dd). */
  getRetiring: (args: {
    today?: string;
    /** Date.getTimezoneOffset() in the viewer's browser (domain/panel.ts, viewerOffset). */
    utcOffset?: number;
    showResolved?: boolean;
  }) =>
    | {
        ok: true;
        view: RetiringView;
        isAdmin: boolean;
        sample: SampleStatus;
        /** The daily date check's last run, counts only; null before the first (domain/datecheck-copy.ts). */
        dateCheck: DateCheckSummary | null;
      }
    | Refusal;
  /** Admins only. */
  getSample: () =>
    { ok: true; status: SampleStatus; target: SampleTarget | null } | Refusal;
  loadSample: (args: {
    step: number;
    projectKey?: string;
    issueTypeId?: string;
  }) => SampleResult | Refusal;
  removeSample: (args: { step: number }) => SampleResult | Refusal;
  /** Admins only: whether live checks are set up, today's count, the latest request's stage, and where its work
   *  item would go. `today` is the viewer's date (yyyy-mm-dd), for a scan's days left. */
  getLive: (args: {
    today?: string;
  }) => { ok: true; view: LiveView; target: SampleTarget | null } | Refusal;
  /** Admins only: opens a request and returns the trigger page address to open in a new tab. */
  startLive: (args: {
    variant: string;
    replacement: string;
    projectKey: string;
    issueTypeId: string;
  }) => LiveStartResult | Refusal;
  /** Admins only: opens a scan of a public GitHub repository the admin named; the start page runs it. */
  startScan: (args: {
    repo: string;
    projectKey: string;
    issueTypeId: string;
  }) => LiveStartResult | Refusal;
  /** Admins only: removes the live demo's and the repository scans' work items and results, in two steps. */
  removeLive: (args: { step: number }) => LiveRemoveResult | Refusal;
  /** Admins only: closes a live check that no scan has reached, so a refused start doesn't hold the site. */
  cancelLive: () => LiveCancelResult | Refusal;
  /** Admins only: tracks a model the team calls, looked up in Modelpin's registry (domain/added.ts). */
  addModel: (args: { model: string; today?: string }) => AddResult | Refusal;
  /** Admins only: runs the daily date check now (domain/datecheck.ts). `today`: the viewer's date. */
  checkDates: (args: {
    today?: string;
  }) => { ok: true; run: DateCheckRun } | Refusal;
  /** Admins only: stops tracking a model a Jira admin added; its work item stays (domain/added.ts). */
  stopTracking: (args: {
    model: string;
    space: string;
  }) => StopResult | Refusal;
};
