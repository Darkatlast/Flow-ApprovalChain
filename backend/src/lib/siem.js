import { createWriteStream } from 'node:fs';

/** Audit events as one-line JSON in Elastic Common Schema, ready for Filebeat or the Wazuh agent. */
export function toEcs(event) {
  const failed = /failed|blocked|locked|refused|tampered/.test(event.action);
  return {
    '@timestamp': event.ts.toISOString(),
    'ecs.version': '8.11.0',
    'event.dataset': 'approvalchain.audit',
    'event.action': event.action,
    'event.outcome': failed ? 'failure' : 'success',
    'event.sequence': event.seq,
    'event.hash': event.hash,
    'user.id': event.actor?.id,
    'user.name': event.actor?.name,
    'user.email': event.actor?.email,
    'source.ip': event.ip ?? undefined,
    'approvalchain.target': event.target,
    'approvalchain.details': event.details,
  };
}

export function createEventLog({ auditLogFile, silent }) {
  const file = auditLogFile ? createWriteStream(auditLogFile, { flags: 'a' }) : null;
  return {
    write(event) {
      const line = `${JSON.stringify(toEcs(event))}\n`;
      if (!silent) process.stdout.write(line);
      file?.write(line);
    },
    close: () => file?.end(),
  };
}
