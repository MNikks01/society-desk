import type { Metrics } from "../../lib/metrics.js";
import { backoffMs } from "../../lib/retry.js";
import { LlmError, type Llm } from "../llm/claude.js";
import { classifyByRules, type Classification } from "./domain.js";
import type { Claimed, TicketRepository } from "./repository.js";

export interface ClassifyDeps {
  repo: TicketRepository;
  llm: Llm;
  metrics: Metrics;
  log: { error(obj: object, msg: string): void };
  maxAttempts: number;
  random?: () => number;
}

/**
 * Classifies one ticket. Claude reads the complaint; a retryable model failure goes back on the queue with backoff,
 * and once retries run out (or without a key) the keyword rules classify it. No complaint is dropped: every ticket
 * ends up classified, with an SLA, and assigned when a vendor covers its category.
 */
export async function classifyTicket(t: Claimed, d: ClassifyDeps): Promise<void> {
  let c: Classification;
  let by: "claude" | "rules" = "rules";
  let note: string | null = null;
  if (d.llm.enabled && t.attempts <= d.maxAttempts) {
    try {
      c = await d.metrics.track("anthropic", () => d.llm.classify(t.text));
      d.metrics.llmCalls.inc({ purpose: "classify", status: "ok" });
      by = "claude";
    } catch (err) {
      if (err instanceof LlmError && err.retryable && t.attempts < d.maxAttempts) {
        d.metrics.llmCalls.inc({ purpose: "classify", status: "retry" });
        return d.repo.retry(t.id, backoffMs(t.attempts, d.random), err.message);
      }
      d.metrics.llmCalls.inc({ purpose: "classify", status: "failed" });
      d.log.error({ err, ticketId: t.id }, "classification by model failed; using keyword rules");
      c = classifyByRules(t.text);
      note = "The model could not classify this complaint, so keyword rules did: check the category.";
    }
  } else {
    c = classifyByRules(t.text);
  }
  await d.repo.classified(t.id, c, by, note);
  d.metrics.tickets.inc({ classifier: by });
}
