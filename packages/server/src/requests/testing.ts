/**
 * Test helpers: a real manifest, as `consent-kit build` writes it, and an email sender that
 * records what it is given. Not exported from the package.
 */
import { policySnapshot } from '@consent-kit/compiler';
import { fixtureRegistry } from '../../../compiler/src/testing/fixture.ts';
import { subjectRequestOutputs } from '../../../documents/src/index.ts';
import type { EmailMessage, EmailSender } from '../email.ts';

export type Fixture = ReturnType<typeof fixtureRegistry>;

/** The compiler fixture with a `subjectRequests` section (and `edit` applied). */
export function requestRegistry(edit: (registry: Fixture) => void = () => undefined): Fixture {
  const registry = fixtureRegistry();
  registry.subjectRequests = { endpoint: '/privacy/requests', notify: 'privacy@example.com', types: ['access', 'erasure'], retention: '3y' };
  edit(registry);
  return registry;
}

/** With a confirmation email through a declared processor. */
export function confirmingRegistry(): Fixture {
  return requestRegistry((registry) => {
    registry.processors.push({ id: 'resend', name: 'Resend', country: 'US', transferMechanism: 'dpf' });
    if (registry.subjectRequests) registry.subjectRequests.requesterEmail = { processor: 'resend' };
  });
}

/** The manifest of a registry, through JSON like the generated file. */
export function manifestOf(registry: Fixture = requestRegistry()): unknown {
  const outputs = subjectRequestOutputs(registry, { policyHash: policySnapshot(registry).hash });
  if (outputs === undefined) throw new Error('the registry has no subjectRequests section');
  return JSON.parse(JSON.stringify(outputs.manifest)) as unknown;
}

export interface RecordingSender extends EmailSender {
  readonly sent: EmailMessage[];
  /** Make the next sends fail (all of them while true). */
  failing: boolean;
}

export function recordingSender(log?: string[]): RecordingSender {
  const sender: RecordingSender = {
    sent: [],
    failing: false,
    async send(message) {
      log?.push(`send ${message.to}`);
      if (sender.failing) throw new Error('the provider is down');
      sender.sent.push(structuredClone(message));
    },
  };
  return sender;
}
