// Entry point of the `live-start` web trigger (dynamic: it answers with a redirect or a sentence). Thin: it wires
// Forge storage, the two encrypted variables and GitHub's API into src/start.ts. Logs carry the outcome only.

import api from "@forge/api";
import { ForgeKvsAPIError, kvs } from "@forge/kvs";
import { REPO, start, type StartRequest, type StartResponse } from "./start";

const GITHUB_HEADERS = {
  Accept: "application/vnd.github+json",
  "User-Agent": "modelpin-live-start",
  "X-GitHub-Api-Version": "2022-11-28",
};

function variable(name: string): string | null {
  const value = process.env[name];
  return typeof value === "string" && value.length > 0 ? value : null;
}

export async function handler(request: StartRequest): Promise<StartResponse> {
  return start(
    {
      demoSecret: () => variable("MODELPIN_LIVE_SECRET"),
      githubToken: () => variable("GITHUB_TOKEN"),
      claim: async (requestId) => {
        try {
          await kvs.set(`started:${requestId}`, 1, {
            ttl: { unit: "DAYS", value: 1 },
            keyPolicy: "FAIL_IF_EXISTS",
          });
          return true;
        } catch (error) {
          if (
            error instanceof ForgeKvsAPIError &&
            error.code === "KEY_CONFLICT"
          )
            return false;
          throw error;
        }
      },
      release: async (requestId) => kvs.delete(`started:${requestId}`),
      claimSlot: async (day, n) => {
        try {
          await kvs.set(`slot:${day}:${n}`, 1, {
            ttl: { unit: "DAYS", value: 2 },
            keyPolicy: "FAIL_IF_EXISTS",
          });
          return true;
        } catch (error) {
          if (
            error instanceof ForgeKvsAPIError &&
            error.code === "KEY_CONFLICT"
          )
            return false;
          throw error;
        }
      },
      releaseSlot: async (day, n) => kvs.delete(`slot:${day}:${n}`),
      claimSiteSlot: async (day, site, n) => {
        try {
          await kvs.set(`site:${day}:${site}:${n}`, 1, {
            ttl: { unit: "DAYS", value: 2 },
            keyPolicy: "FAIL_IF_EXISTS",
          });
          return true;
        } catch (error) {
          if (
            error instanceof ForgeKvsAPIError &&
            error.code === "KEY_CONFLICT"
          )
            return false;
          throw error;
        }
      },
      releaseSiteSlot: async (day, site, n) =>
        kvs.delete(`site:${day}:${site}:${n}`),
      dispatch: async (token, workflow, body) => {
        const response = await api.fetch(
          `https://api.github.com/repos/${REPO}/actions/workflows/${workflow}/dispatches`,
          {
            method: "POST",
            headers: {
              ...GITHUB_HEADERS,
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify(body),
          },
        );
        const json =
          response.status === 200
            ? await response.json().catch(() => null)
            : null;
        return { status: response.status, json };
      },
      // `fullName` passed the ticket's owner/name check (src/start.ts), so it is safe in the path as it is.
      repository: async (token, fullName) => {
        const response = await api.fetch(
          `https://api.github.com/repos/${fullName}`,
          { headers: { ...GITHUB_HEADERS, Authorization: `Bearer ${token}` } },
        );
        const json =
          response.status === 200
            ? await response.json().catch(() => null)
            : null;
        return { status: response.status, json };
      },
      nowMs: () => Date.now(),
      log: (entry) => console.log(JSON.stringify(entry)),
    },
    request,
  );
}
