import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from "prom-client";

/** Process, per-route latency, per-dependency health and run metrics. One registry per process. */
export function createMetrics() {
  const registry = new Registry();
  collectDefaultMetrics({ register: registry });
  const httpDuration = new Histogram({
    name: "http_request_duration_seconds",
    help: "HTTP request duration",
    labelNames: ["method", "route", "status_code"],
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    registers: [registry],
  });
  const dependencyUp = new Gauge({
    name: "dependency_up",
    help: "1 if the last call to the dependency succeeded",
    labelNames: ["dependency"],
    registers: [registry],
  });
  const dependencyLatency = new Histogram({
    name: "dependency_latency_seconds",
    help: "Latency of calls to a dependency",
    labelNames: ["dependency"],
    buckets: [0.005, 0.01, 0.05, 0.1, 0.5, 1, 5, 30],
    registers: [registry],
  });

  /** Times a call to a dependency and records whether it succeeded. */
  async function track<T>(dependency: string, fn: () => Promise<T>): Promise<T> {
    const end = dependencyLatency.startTimer({ dependency });
    try {
      const result = await fn();
      dependencyUp.set({ dependency }, 1);
      return result;
    } catch (err) {
      dependencyUp.set({ dependency }, 0);
      throw err;
    } finally {
      end();
    }
  }

  const tickets = new Counter({
    name: "tickets_classified_total",
    help: "Tickets classified, by classifier (claude, rules)",
    labelNames: ["classifier"],
    registers: [registry],
  });
  const whatsapp = new Counter({
    name: "whatsapp_messages_total",
    help: "WhatsApp messages by direction (in, out) and status (received, sent, skipped, retry, failed)",
    labelNames: ["direction", "status"],
    registers: [registry],
  });
  const slaBreachedOpen = new Gauge({ name: "sla_breached_open", help: "Open tickets past their SLA", registers: [registry] });
  const llmCalls = new Counter({
    name: "llm_calls_total",
    help: "Model calls by purpose (classify) and outcome (ok, retry, failed)",
    labelNames: ["purpose", "status"],
    registers: [registry],
  });
  const queueBacklog = new Gauge({
    name: "job_queue_backlog",
    help: "Jobs waiting: tickets to classify, messages to send",
    labelNames: ["queue"],
    registers: [registry],
  });
  const workerLastLoop = new Gauge({
    name: "worker_last_loop_timestamp_seconds",
    help: "Unix time the worker last completed a poll",
    registers: [registry],
  });

  return { registry, httpDuration, track, tickets, whatsapp, slaBreachedOpen, llmCalls, queueBacklog, workerLastLoop };
}

export type Metrics = ReturnType<typeof createMetrics>;
