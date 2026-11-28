/**
 * Sending email: one interface, and adapters for three providers. Each adapter speaks to its
 * provider over `fetch` or a Worker binding, so it runs in a Cloudflare Worker (and in Deno,
 * Bun or Node 20+) without an SDK. None of them logs a message, an address or a response body:
 * an error says which provider failed and with which status or code, nothing else.
 *
 * Checked against the providers' documentation of 2026-11 (links in the package README).
 */

/** One plain-text email. Addresses are bare (`privacy@example.com`) or named (`Privacy <privacy@example.com>`). */
export interface EmailMessage {
  to: string;
  from: string;
  replyTo?: string;
  subject: string;
  text: string;
}

export interface EmailSender {
  /** Resolves once the provider accepted the message; rejects otherwise. */
  send(message: EmailMessage): Promise<void>;
}

/** An email that was not accepted, with the provider and its status or error code. Never the message. */
export class EmailSendError extends Error {
  readonly provider: string;
  readonly detail: string;
  // No parameter properties: this package also runs under Node's type stripping.
  constructor(provider: string, detail: string) {
    super(`consent-kit: ${provider} did not accept the email (${detail})`);
    this.name = 'EmailSendError';
    this.provider = provider;
    this.detail = detail;
  }
}

/** Header-like fields must stay on one line: a line break would start another header. */
function assertSingleLine(message: EmailMessage): void {
  for (const field of ['to', 'from', 'replyTo', 'subject'] as const) {
    const value = message[field];
    if (value !== undefined && /[\r\n]/.test(value)) throw new Error(`consent-kit: the ${field} of an email must not contain a line break`);
  }
}

// --- Cloudflare Email Service (the `send_email` binding) ---------------------------------------

/**
 * The part of a Workers `send_email` binding this adapter uses: `send()` with a structured
 * message. Declared structurally so nothing here imports Cloudflare's types.
 */
export interface SendEmailBindingLike {
  send(message: { from: string; to: string; subject: string; text: string; replyTo?: string }): Promise<unknown>;
}

/**
 * Sends through a Worker's `send_email` binding (`[[send_email]]` in wrangler.toml), with the
 * structured form of `send()` that Cloudflare Email Service accepts: `{ from, to, subject,
 * text, replyTo }`. No MIME is built and nothing is imported from `cloudflare:email`. The
 * binding's restrictions apply: the sender must be on a domain set up for Email Service, and a
 * `destination_address` or `allowed_destination_addresses` binding only reaches those
 * addresses (bind the controller's mailbox for the notifications). A refusal is thrown by the
 * binding as an error with a `code` such as `E_SENDER_NOT_VERIFIED`.
 */
export function cloudflareEmailSender(binding: SendEmailBindingLike): EmailSender {
  return {
    async send(message) {
      assertSingleLine(message);
      try {
        await binding.send({
          from: message.from,
          to: message.to,
          subject: message.subject,
          text: message.text,
          ...(message.replyTo === undefined ? {} : { replyTo: message.replyTo }),
        });
      } catch (error) {
        const code = typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : 'error';
        throw new EmailSendError('Cloudflare Email Service', code);
      }
    },
  };
}

// --- Resend -------------------------------------------------------------------------------------

export interface ResendOptions {
  /** A Resend API key (`re_…`), from a secret. */
  apiKey: string;
  /** Default: the global `fetch`. */
  fetch?: typeof fetch;
}

export const RESEND_ENDPOINT = 'https://api.resend.com/emails';

/**
 * Sends through Resend's REST API: `POST https://api.resend.com/emails` with a bearer key and a
 * JSON body of `from`, `to`, `subject`, `text` and `reply_to` (snake case). Resend refuses
 * requests without a `User-Agent`, which a Worker's `fetch` does not set, so one is sent.
 * Success is a 2xx with `{ id }`.
 */
export function resendEmailSender(options: ResendOptions): EmailSender {
  if (typeof options.apiKey !== 'string' || options.apiKey === '') throw new Error('consent-kit: the Resend API key is missing');
  const send = options.fetch ?? ((input, init) => fetch(input, init));
  return {
    async send(message) {
      assertSingleLine(message);
      const response = await send(RESEND_ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${options.apiKey}`,
          'Content-Type': 'application/json',
          'User-Agent': 'consent-kit',
        },
        body: JSON.stringify({
          from: message.from,
          to: [message.to],
          subject: message.subject,
          text: message.text,
          ...(message.replyTo === undefined ? {} : { reply_to: message.replyTo }),
        }),
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new EmailSendError('Resend', `HTTP ${response.status}`);
      }
      await response.body?.cancel().catch(() => undefined);
    },
  };
}

// --- Postmark -----------------------------------------------------------------------------------

export interface PostmarkOptions {
  /** A Postmark server token, from a secret. */
  serverToken: string;
  /** Default "outbound", Postmark's transactional stream. */
  messageStream?: string;
  /** Default: the global `fetch`. */
  fetch?: typeof fetch;
}

export const POSTMARK_ENDPOINT = 'https://api.postmarkapp.com/email';

/**
 * Sends through Postmark's Email API: `POST https://api.postmarkapp.com/email` with the
 * `X-Postmark-Server-Token` header and a JSON body of `From`, `To`, `Subject`, `TextBody`,
 * `ReplyTo` and `MessageStream`. Success is a 200 whose `ErrorCode` is 0; anything else is
 * reported with Postmark's `ErrorCode`.
 */
export function postmarkEmailSender(options: PostmarkOptions): EmailSender {
  if (typeof options.serverToken !== 'string' || options.serverToken === '') throw new Error('consent-kit: the Postmark server token is missing');
  const send = options.fetch ?? ((input, init) => fetch(input, init));
  return {
    async send(message) {
      assertSingleLine(message);
      const response = await send(POSTMARK_ENDPOINT, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-Postmark-Server-Token': options.serverToken,
        },
        body: JSON.stringify({
          From: message.from,
          To: message.to,
          Subject: message.subject,
          TextBody: message.text,
          ...(message.replyTo === undefined ? {} : { ReplyTo: message.replyTo }),
          MessageStream: options.messageStream ?? 'outbound',
        }),
      });
      let code: unknown;
      try {
        code = ((await response.json()) as { ErrorCode?: unknown }).ErrorCode;
      } catch {
        code = undefined;
      }
      if (response.status !== 200 || code !== 0) {
        throw new EmailSendError('Postmark', `HTTP ${response.status}${typeof code === 'number' ? `, ErrorCode ${code}` : ''}`);
      }
    },
  };
}
