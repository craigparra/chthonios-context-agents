import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ChthoniosError } from '../client.js';
import { CORE } from '../graph.js';
import { CONTEXT_API, enc, segment, tool } from './util.js';

// The contract with chthonios-context-agents-server: a person asks with one Event, an agent answers with another.
const REQUESTS = 'context-requests';
const CTX = 'context.chthonios.org/';
const TASK = 'task-';
const FINISHED = 20;
const namespace = segment.default(REQUESTS).describe('The namespace that holds requests and results');
const path = (ns, kind, name) => `/namespaces/${enc(ns)}/${kind}${name ? `/${enc(name)}` : ''}`;

async function orNull(promise) {
  try { return await promise; } catch (e) {
    if (e instanceof ChthoniosError && e.status === 404) return null;
    throw e;
  }
}

// Who is asking, or null when the server can't say
const person = (client) => client.sessionSubject().catch(() => null);

async function tasks(kit) {
  const { items, problems, note } = await kit.find({ query: TASK, type: 'Skill' });
  return {
    tasks: items.filter((i) => i.name.startsWith(TASK)).map((i) => ({ task: i.name.slice(TASK.length), description: i.description })),
    problems: [...problems.filter((p) => p.name?.startsWith(TASK)).map((p) => `${p.name}: ${p.problem}`), ...(note ? [note] : [])],
  };
}

const involves = (event, subject) => [event.metadata?.annotations?.[CTX + 'participants'] ?? []].flat().includes(subject);

function outcome(event) {
  const { reason, time, context = {} } = event.spec;
  return reason === 'TaskCompleted'
    ? { state: 'completed', finished: time, answer: context.answer, evidence: context.evidence }
    : { state: 'failed', finished: time, failure: context.failure };
}

export function register(server, ctxFor) {
  tool(server, 'request_task',
    'Ask for one named task on one Statement. Writes a request Event under the profile\'s login, and an agent works on it later, which can incur a model charge. Returns at once with {request, state}; read the result with open_work. Call it only when the user clearly asks for the work. To retry after an uncertain write, pass the same id.',
    {
      task: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(55).describe('A task listed by open_work, such as "ledger-field"'),
      statement: z.object({ namespace: segment, name: segment }).describe('The Statement to work on'),
      note: z.string().trim().min(1).max(500).describe('The request in the user\'s own words. Kept as a record and readable by others on the server. The agent does not see it'),
      id: z.uuid().optional().describe('Only for a retry: the id from the first attempt'),
      namespace,
    },
    async ({ profile, task, statement, note, id = randomUUID(), namespace: ns }) => {
      const { client, kit } = ctxFor(profile);
      const offered = (await tasks(kit)).tasks;
      if (!offered.some((t) => t.task === task)) {
        throw new Error(`there is no released task ${JSON.stringify(task)}. ${offered.length ? `The tasks are ${offered.map((t) => t.task).join(', ')}` : 'This server has none yet'}`);
      }
      const source = await client.get(path(statement.namespace, 'Statement', statement.name), { apiVersion: CONTEXT_API });
      if (!source?.metadata?.annotations?.[CTX + 'evidence']) throw new Error(`Statement ${statement.name} has no evidence annotation for the task to work on`);
      const name = `request-${id}`;
      const read = () => orNull(client.get(path(ns, 'Event', name), { apiVersion: CORE }));
      const same = (event) => event?.spec?.reason === 'TaskRequested' && event.spec.context?.task === task
        && event.spec.context.statement?.namespace === statement.namespace && event.spec.context.statement.name === statement.name;
      let stored = await read();
      if (!stored) {
        const subject = await person(client);
        try {
          await client.post('/resources', {}, {
            apiVersion: CORE, kind: 'Event',
            metadata: { namespace: ns, name, annotations: {
              [CTX + 'protocol']: '1', [CTX + 'process']: 'task', [CTX + 'transition']: 'requested',
              ...(subject && { [CTX + 'participants']: [subject] }),
            } },
            spec: { type: 'Normal', reason: 'TaskRequested', time: Date.now(), note, context: { task, statement } },
          });
          stored = await read();
        } catch (e) {
          e.message += `. The request may or may not be stored. Retry with id ${id}`;
          throw e;
        }
      }
      if (!same(stored)) throw new Error(stored ? `request ${id} is already used for something else` : `The request was not stored. Retry with id ${id}`);
      return { request: { namespace: ns, name }, id, state: 'open' };
    });

  tool(server, 'open_work',
    'What the secretary needs on arrival: the tasks that can be requested, the caller\'s open requests, their latest results with evidence, and open intents that involve them. Read-only, with no model call. identified is false when the server does not know the caller; then everything in the namespace is listed and may belong to others.',
    { namespace },
    async ({ profile, namespace: ns }) => {
      const { client, kit } = ctxFor(profile);
      const events = async (like) => (await orNull(client.listAll(path(ns, 'Event'), { apiVersion: CORE, w: `reason like ${like}%` })))?.items ?? [];
      const [offered, subject, work, intents] = await Promise.all([tasks(kit), person(client), events('Task'), events('Intent')]);
      const mine = (e) => !subject || involves(e, subject);
      const results = new Map(work.filter((e) => e.spec.reason !== 'TaskRequested').map((e) => [e.metadata.name, e]));
      const rows = work.filter((e) => e.spec.reason === 'TaskRequested' && mine(e)).map((e) => {
        const result = results.get(`result-${e.metadata.name}`);
        return { request: e.metadata.name, ...e.spec.context, note: e.spec.note, requested: e.spec.time, ...(result ? outcome(result) : { state: 'open' }) };
      });
      const closed = new Set(intents.filter((e) => e.spec.reason === 'IntentClosed').map((e) => e.metadata.annotations?.[CTX + 'intent']));
      return {
        identified: !!subject, ...(subject && { person: subject }),
        tasks: offered.tasks,
        open: rows.filter((r) => r.state === 'open').sort((a, b) => a.requested - b.requested),
        finished: rows.filter((r) => r.state !== 'open').sort((a, b) => b.finished - a.finished).slice(0, FINISHED),
        intents: intents.filter((e) => e.spec.reason === 'IntentOpened' && mine(e) && !closed.has(e.metadata.annotations?.[CTX + 'intent']))
          .map((e) => ({ intent: e.metadata.annotations?.[CTX + 'intent'], title: e.spec.note, opened: e.spec.time })),
        ...(offered.problems.length && { problems: offered.problems }),
      };
    });
}
