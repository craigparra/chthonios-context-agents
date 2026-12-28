import { EVAL } from './snapshot.js';
import { verdictName } from './work.js';

// Turns a judge's answer on one claim or unit into the Verdict to store in the corpus's namespace. A newer Verdict on
// the same claim or unit replaces the older one, because the name is the same. It writes nothing.
//
// request: the request's context, whose first ref is the member, with the claim or unit as its part.
// prepared: what write_claim or write_unit returned. judgement: { verdict, votes, answer, model, provider }.
// Returns { resource }, or { refused: reason } for an answer that can't be used and is worth asking for again.

export const ACCEPT = { faithful: 'entailed', complete: 'complete' };
const KINDS = new Set(['fact', 'condition', 'exception', 'date', 'party', 'modality']);
const squash = (text) => text.split(/\s+/).filter(Boolean).join(' ').toLowerCase();

const correctionOf = (answer) => /^[\s*]*correction[\s*]*:[\s*]*(.+?)\s*$/im.exec(answer)?.[1];

// An omission must quote words that are really in the unit or its context. Others are dropped.
function omissionsOf(answer, context) {
  const text = squash(context);
  return [...answer.matchAll(/^\s*-\s*([a-z]+)\s*\|\s*"([^"]+)"\s*\|\s*(.+?)\s*$/gim)]
    .map(([, kind, words, add]) => ({ kind: kind.toLowerCase(), words, add }))
    .filter((o) => KINDS.has(o.kind) && text.includes(squash(o.words)));
}

export function recordVerdict({ request, prepared, judgement, versions = {} }, now = new Date()) {
  const { question } = prepared ?? {};
  if (!Object.hasOwn(ACCEPT, question ?? '')) throw new Error('prepared must be what write_claim or write_unit returned');
  const member = request?.refs?.[0];
  if (!member?.part) throw new Error("the request's first ref must name the member, with the claim or unit as its part");
  if (!judgement?.verdict) throw new Error('the judgement has no verdict');
  const { verdict, answer } = judgement;
  const rejected = verdict !== 'unsure' && verdict !== ACCEPT[question];
  const correction = rejected && question === 'faithful' ? correctionOf(answer) : undefined;
  const omissions = rejected && question === 'complete' ? omissionsOf(answer, prepared.context ?? '') : undefined;
  if (omissions && !omissions.length) return { refused: 'No omission found in the unit' };
  return {
    resource: {
      apiVersion: EVAL,
      kind: 'Verdict',
      metadata: { namespace: member.namespace, name: verdictName(question, member.name, member.part) },
      spec: {
        rdfs: { comment: { value: answer, language: 'en' } },
        eval: {
          question,
          ...(question === 'faithful' ? { claim: member.part } : { unit: member.part }),
          ...(prepared.source && { inSource: prepared.source }),
          ...(prepared.sourceDigest && { sourceDigest: prepared.sourceDigest }),
          revisions: JSON.stringify(prepared.statements ?? []),
          ...(prepared.text && { judgedText: prepared.text }),
          answer: verdict,
          votes: JSON.stringify(judgement.votes ?? {}),
          ...(correction && { correction }),
          ...(omissions && { omissions: JSON.stringify(omissions) }),
          judgedBy: 'agents-server',
          judgeModel: judgement.model,
          judgeProvider: judgement.provider,
          skillVersion: versions.skill,
          personaVersion: versions.persona,
        },
        prov: { generatedAtTime: now.toISOString() },
      },
    },
  };
}

// A person's word on a claim or unit: the same Verdict as a judge's, under the same name, on the item as it is now. It
// passes the item, as when a check is wrong, unless answer says otherwise.
// member: the member's ref. written: what writeClaim or writeUnit returned.
export function personVerdict({ member, question, id, written, reason, answer = ACCEPT[question] }, now = new Date()) {
  return {
    resource: {
      apiVersion: EVAL,
      kind: 'Verdict',
      metadata: { namespace: member.namespace, name: verdictName(question, member.name, id) },
      spec: {
        rdfs: { comment: { value: reason, language: 'en' } },
        eval: {
          question,
          ...(question === 'faithful' ? { claim: id } : { unit: id }),
          inSource: written.source,
          sourceDigest: written.sourceDigest,
          revisions: JSON.stringify(written.statements),
          judgedText: written.text,
          answer,
          judgedBy: 'person',
        },
        prov: { generatedAtTime: now.toISOString() },
      },
    },
  };
}
