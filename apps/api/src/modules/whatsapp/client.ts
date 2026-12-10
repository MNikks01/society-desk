import { z } from "zod";

/** A failed send. retryable: rate limits, Meta 5xx and network errors or timeouts. */
export class SendError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
  }
}

export interface WhatsApp {
  readonly enabled: boolean;
  send(phoneNumberId: string, to: string, body: string): Promise<string>;
}

const Sent = z.object({ messages: z.array(z.object({ id: z.string() })).min(1) });

/** WhatsApp Cloud API text messages. Redirects are not followed; every call has a timeout. */
export class CloudWhatsApp implements WhatsApp {
  readonly enabled = true;

  constructor(
    private readonly token: string,
    private readonly opts: { apiVersion: string; timeoutMs: number; baseUrl?: string; fetch?: typeof fetch },
  ) {}

  async send(phoneNumberId: string, to: string, body: string): Promise<string> {
    const url = `${this.opts.baseUrl ?? "https://graph.facebook.com"}/${this.opts.apiVersion}/${encodeURIComponent(phoneNumberId)}/messages`;
    let res: Response;
    try {
      res = await (this.opts.fetch ?? fetch)(url, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(this.opts.timeoutMs),
        headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json" },
        body: JSON.stringify({ messaging_product: "whatsapp", to, type: "text", text: { body, preview_url: false } }),
      });
    } catch {
      throw new SendError("WhatsApp API timed out or could not connect", true);
    }
    if (res.status === 429 || res.status >= 500) throw new SendError(`WhatsApp API returned ${res.status}`, true);
    if (!res.ok) throw new SendError(`WhatsApp API returned ${res.status}`, false);
    const parsed = Sent.safeParse(await res.json().catch(() => null));
    if (!parsed.success) throw new SendError("WhatsApp API reply had no message id", false);
    return parsed.data.messages[0]!.id;
  }
}

/** Without a token nothing is sent: messages are recorded as skipped, so the flow still works end to end. */
export const noWhatsApp: WhatsApp = {
  enabled: false,
  send: () => Promise.reject(new SendError("WHATSAPP_TOKEN is not set", false)),
};
