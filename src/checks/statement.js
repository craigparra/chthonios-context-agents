// Writes one Statement out for a judge, as the agent server's readClaim did: its claim, with references as
// <namespace>:<name> and literals as their value, beside its evidence, as indented JSON.

import { LIMIT, TOO_LONG } from './write.js';

// A reference becomes <namespace>:<name>, or <name> without a namespace, and a literal its value.
function term(value) {
  const { namespace, name, value: literal } = value ?? {};
  if (typeof name === 'string') return typeof namespace === 'string' ? `${namespace}:${name}` : name;
  return literal ?? value;
}

// Returns { text, statements: [{ name, revision }] }. Throws if the Statement has no current revision or no evidence.
export function writeStatement(statement) {
  const annotations = statement?.metadata?.annotations ?? {};
  const revision = String(annotations['iac.chthonios.org/revision']);
  if (!/^[1-9][0-9]*$/.test(revision)) throw new Error(`Statement ${statement?.metadata?.name} has no current revision`);
  const evidence = annotations['context.chthonios.org/evidence'];
  if (typeof evidence !== 'string' || !evidence) throw new Error(`Statement ${statement.metadata.name} has no evidence annotation`);
  const { subject, predicate, object } = statement.spec ?? {};
  const text = JSON.stringify({ claim: { subject: term(subject), predicate: term(predicate), object: term(object) }, evidence }, null, 2);
  if (!text.trim() || Buffer.byteLength(text) > LIMIT) throw new Error(`Statement ${statement.metadata.name} is ${TOO_LONG} written out`);
  return { text, statements: [{ name: statement.metadata.name, revision }] };
}
