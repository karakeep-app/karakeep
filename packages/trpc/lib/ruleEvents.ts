import { isDeepStrictEqual } from "node:util";
import { and, eq } from "drizzle-orm";

import { db as globalDb, DB } from "@karakeep/db";
import { ruleEngineRulesTable } from "@karakeep/db/schema";
import { RuleEngineQueue } from "@karakeep/shared-server";
import type { EnqueueOptions } from "@karakeep/shared/queueing";
import {
  RuleEngineEvent,
  RuleEngineRule,
  zRuleEngineRuleEventSchema,
} from "@karakeep/shared/types/rules";

export function doesEventMatchRule(
  ruleEvent: RuleEngineRule["event"],
  event: RuleEngineEvent,
) {
  if (
    ruleEvent.type === event.type &&
    "listIds" in ruleEvent &&
    (event.type === "addedToList" || event.type === "removedFromList")
  ) {
    return ruleEvent.listIds.includes(event.listId);
  }
  return isDeepStrictEqual(ruleEvent, event);
}

/**
 * Checks whether any enabled rule for the given user matches any of the events.
 * Only fetches the minimal data needed (rule events, no actions or bookmark data).
 */
export async function matchesAnyRule(
  userId: string,
  events: RuleEngineEvent[],
  db: DB = globalDb,
): Promise<boolean> {
  if (events.length === 0) {
    return false;
  }

  const enabledRules = await db.query.ruleEngineRulesTable.findMany({
    where: and(
      eq(ruleEngineRulesTable.userId, userId),
      eq(ruleEngineRulesTable.enabled, true),
    ),
    columns: {
      event: true,
    },
  });
  return enabledRules.some((rule) => {
    let parsedEvent: unknown;
    try {
      parsedEvent = JSON.parse(rule.event);
    } catch {
      return false;
    }
    const ruleEvent = zRuleEngineRuleEventSchema.safeParse(parsedEvent);
    if (!ruleEvent.success) {
      return false;
    }
    return events.some((event) => doesEventMatchRule(ruleEvent.data, event));
  });
}

/**
 * Checks whether any enabled rule for the given user matches any of the events,
 * and only then enqueues the job to the rule engine queue.
 */
export async function triggerRuleEngineOnEvent(
  userId: string,
  bookmarkId: string,
  events: RuleEngineEvent[],
  opts?: EnqueueOptions,
  db: DB = globalDb,
): Promise<void> {
  if (!(await matchesAnyRule(userId, events, db))) {
    return;
  }

  await RuleEngineQueue.enqueue({ bookmarkId, events }, opts);
}
