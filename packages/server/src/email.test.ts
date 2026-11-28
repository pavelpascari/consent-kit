import { describe, expect, it } from 'vitest';
import { cloudflareEmailSender, EmailSendError, postmarkEmailSender, resendEmailSender, type EmailMessage } from './index.ts';

const MESSAGE: EmailMessage = {
  to: 'privacy@example.com',
  from: 'Privacy requests <requests@example.com>',
  replyTo: 'ada@example.org',
  subject: 'Data protection request 0123: Access',
  text: 'A data protection request was received.\n\nType: Access',
};

/** A `fetch` that records the one request it gets and answers with `response`. */
function fakeFetch(response: () => Response) {
  const calls: { url: string; method: string; headers: Record<string, string>; body: unknown }[] = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    calls.push({ url: String(input), method: init?.method ?? 'GET', headers, body: JSON.parse(String(init?.body)) });
    return response();
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

describe('resendEmailSender', () => {
  it('POSTs the message to api.resend.com/emails as Resend documents it', async () => {
    const { fetch, calls } = fakeFetch(() => Response.json({ id: '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794' }));
    await resendEmailSender({ apiKey: 're_test_key', fetch }).send(MESSAGE);
    expect(calls).toEqual([
      {
        url: 'https://api.resend.com/emails',
        method: 'POST',
        headers: { authorization: 'Bearer re_test_key', 'content-type': 'application/json', 'user-agent': 'consent-kit' },
        body: { from: MESSAGE.from, to: ['privacy@example.com'], subject: MESSAGE.subject, text: MESSAGE.text, reply_to: 'ada@example.org' },
      },
    ]);
  });

  it('leaves reply_to out when there is none', async () => {
    const { fetch, calls } = fakeFetch(() => Response.json({ id: 'x' }));
    const { replyTo: _, ...withoutReply } = MESSAGE;
    await resendEmailSender({ apiKey: 're_test_key', fetch }).send(withoutReply);
    expect(calls[0]?.body).not.toHaveProperty('reply_to');
  });

  it('rejects a refusal with the status only, never the message or the response', async () => {
    const { fetch } = fakeFetch(() => Response.json({ statusCode: 422, name: 'validation_error', message: 'Invalid `to` field: privacy@example.com' }, { status: 422 }));
    const error = await resendEmailSender({ apiKey: 're_test_key', fetch }).send(MESSAGE).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(EmailSendError);
    expect((error as Error).message).toBe('consent-kit: Resend did not accept the email (HTTP 422)');
  });

  it('needs a key', () => {
    expect(() => resendEmailSender({ apiKey: '' })).toThrow(/key/);
  });
});

describe('postmarkEmailSender', () => {
  it('POSTs the message to api.postmarkapp.com/email as Postmark documents it', async () => {
    const { fetch, calls } = fakeFetch(() => Response.json({ To: 'privacy@example.com', SubmittedAt: '2026-11-28T10:00:00Z', MessageID: 'b7bc2f4a', ErrorCode: 0, Message: 'OK' }));
    await postmarkEmailSender({ serverToken: 'server-token', fetch }).send(MESSAGE);
    expect(calls).toEqual([
      {
        url: 'https://api.postmarkapp.com/email',
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json', 'x-postmark-server-token': 'server-token' },
        body: { From: MESSAGE.from, To: 'privacy@example.com', Subject: MESSAGE.subject, TextBody: MESSAGE.text, ReplyTo: 'ada@example.org', MessageStream: 'outbound' },
      },
    ]);
  });

  it('uses the message stream it is given', async () => {
    const { fetch, calls } = fakeFetch(() => Response.json({ ErrorCode: 0, Message: 'OK' }));
    await postmarkEmailSender({ serverToken: 'server-token', messageStream: 'privacy', fetch }).send(MESSAGE);
    expect((calls[0]?.body as { MessageStream: string }).MessageStream).toBe('privacy');
  });

  it('rejects a refusal with the status and Postmark\'s ErrorCode, never its message', async () => {
    const { fetch } = fakeFetch(() => Response.json({ ErrorCode: 406, Message: 'You tried to send to recipient(s) that have been marked as inactive: ada@example.org' }, { status: 422 }));
    await expect(postmarkEmailSender({ serverToken: 'server-token', fetch }).send(MESSAGE)).rejects.toThrow('consent-kit: Postmark did not accept the email (HTTP 422, ErrorCode 406)');
  });

  it('rejects a 200 whose ErrorCode is not 0', async () => {
    const { fetch } = fakeFetch(() => Response.json({ ErrorCode: 300, Message: 'Invalid email request' }));
    await expect(postmarkEmailSender({ serverToken: 'server-token', fetch }).send(MESSAGE)).rejects.toThrow(/ErrorCode 300/);
  });
});

describe('cloudflareEmailSender', () => {
  it('hands the structured message to the send_email binding, with no MIME', async () => {
    const sent: unknown[] = [];
    await cloudflareEmailSender({ send: async (message) => void sent.push(message) }).send(MESSAGE);
    expect(sent).toEqual([{ from: MESSAGE.from, to: 'privacy@example.com', subject: MESSAGE.subject, text: MESSAGE.text, replyTo: 'ada@example.org' }]);
  });

  it('rejects with the binding\'s error code only', async () => {
    const binding = { send: async () => Promise.reject(Object.assign(new Error('sender requests@example.com is not verified'), { code: 'E_SENDER_NOT_VERIFIED' })) };
    await expect(cloudflareEmailSender(binding).send(MESSAGE)).rejects.toThrow('consent-kit: Cloudflare Email Service did not accept the email (E_SENDER_NOT_VERIFIED)');
  });
});

describe('every adapter', () => {
  it.each([
    ['to', 'privacy@example.com\r\nBcc: x@y.example'],
    ['replyTo', 'ada@example.org\nBcc: x@y.example'],
    ['subject', 'Hello\nBcc: x@y.example'],
  ] as const)('refuses a line break in %s before anything is sent', async (field, value) => {
    const { fetch, calls } = fakeFetch(() => Response.json({ id: 'x', ErrorCode: 0 }));
    const sent: unknown[] = [];
    const senders = [resendEmailSender({ apiKey: 'k', fetch }), postmarkEmailSender({ serverToken: 't', fetch }), cloudflareEmailSender({ send: async (message) => void sent.push(message) })];
    for (const sender of senders) await expect(sender.send({ ...MESSAGE, [field]: value })).rejects.toThrow(/line break/);
    expect(calls).toEqual([]);
    expect(sent).toEqual([]);
  });
});
