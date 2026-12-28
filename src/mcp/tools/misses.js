import { z } from 'zod';
import { EVAL, strings } from '../../checks/snapshot.js';
import { causeOf } from '../../checks/cases.js';
import { listSpotChecks, notFound } from './corpus.js';
import { enc, segment, tool } from './util.js';

// Names the cause of a miss that a person found in the sample. It only reads.

export function register(server, ctxFor) {
  tool(server, 'explain_miss',
    'Make the SpotCheck that says why something was missing: the first step that went wrong. Read the passage and its claims, propose a cause with your reason, and show the user the text this returns. Apply the resource only when they confirm it. The cause is the first of these that fits. not-loaded: the source\'s text never reached the stored document. not-split: it is in the stored document, and no passage holds it. lost-in-extraction: a passage holds it, and no claim took it. lost-context: a claim took it, and lost what the text around the passage says about it. lost-in-modelling: a claim\'s words hold it, and its Statements don\'t. missed-by-checker: none of these, so the ingest followed its rules and the check should have said so. It stores nothing: apply stores the resource. Everything else in the SpotCheck stays as it is, and the reason isn\'t stored. Returns {resources, text}. Refused for another word, an answer that nothing is missing, a miss that the user\'s later answer on the same passage replaced, and missed-by-checker on a skipped passage. When a batch of the apply has the status 409, the SpotCheck has changed since: call this again.',
    {
      namespace: segment.describe('The namespace that holds the SpotCheck'),
      name: segment.describe('The SpotCheck\'s name, such as "spot-supplier-handbook-u9-33de-20261228090507"'),
      cause: z.string().describe('not-loaded, not-split, lost-in-extraction, lost-context, lost-in-modelling or missed-by-checker'),
      reason: z.string().describe('Why this is the cause, for the user to judge'),
    },
    async ({ profile, namespace, name, cause, reason }) => {
      const { client } = ctxFor(profile);
      const spotCheck = await notFound(client.get(`/namespaces/${enc(namespace)}/SpotCheck/${enc(name)}`, { apiVersion: EVAL }), undefined);
      if (!spotCheck) throw new Error(`There is no SpotCheck ${name} in ${namespace}`);
      const resource = causeOf(spotCheck, cause, reason, await listSpotChecks(client));
      const { unit, cause: before } = spotCheck.spec.eval;
      const text = [
        `What the user said is missing from unit ${unit}: ${strings(spotCheck.spec.rdfs?.comment)[0] ?? 'nothing is recorded'}`,
        `Cause: ${cause}${before && before !== cause ? `, in place of ${before}` : ''}.`,
        `Reason: ${reason}`,
        'Store it with apply once the user confirms it.',
      ].join('\n');
      return { resources: [resource], text };
    });
}
