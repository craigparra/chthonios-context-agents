// Installed under plugins/. OpenCode may run on Bun. Keep the dispatcher in
// Node, outside the plugin loader, and pass event data only on stdin.
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const dispatcher = fileURLToPath(new URL('../hooks/chth-ctx.cjs', import.meta.url));
const args = '{{ARGS}}';
const types = [
  'session.created', 'session.deleted', 'session.compaction.ended', 'session.idle',
  'session.execution.succeeded', 'session.execution.failed', 'session.execution.interrupted',
];

async function dispatch(cwd, session_id, hook_event_name, fields) {
  try {
    const body = JSON.stringify({ hook_event_name, session_id, cwd, ...fields });
    if (Buffer.byteLength(body) > 1024 * 1024) return;
    if (hook_event_name === 'Stop') {
      // Standalone OpenCode signals its process group during shutdown. Keep
      // the final event alive until cleanup, with a deadline and no output.
      await new Promise(resolve => {
        const child = spawn('node', [dispatcher, ...args], {
          detached: true, stdio: ['pipe', 'ignore', 'ignore'], timeout: 2100, killSignal: 'SIGKILL',
        });
        child.once('error', resolve).once('close', resolve);
        child.stdin.on('error', () => {}).end(body);
      });
      return;
    }
    const raw = await new Promise((resolve, reject) => {
      const child = execFile('node', [dispatcher, ...args], { timeout: 10000, killSignal: 'SIGKILL', maxBuffer: 65536 },
        (error, stdout) => error ? reject(error) : resolve(stdout));
      child.stdin.on('error', () => {}).end(body);
    });
    return JSON.parse(raw);
  } catch { /* A missing or failing dispatcher must not veto a tool. */ }
}

function queue(session, result) {
  const extra = result?.additionalContext;
  if (typeof extra !== 'string' || !extra) return;
  const text = session.pending ? session.pending + '\n' + extra : extra;
  session.pending = text.slice(0, 8000).replace(/[\uD800-\uDBFF]$/, '');
}

export default {
  id: '{{ID}}',
  async setup(ctx) {
    const cwd = ctx.location.directory;
    const sessions = new Map();
    const subscriptions = [];
    const controller = new AbortController();
    const stops = new Set();

    function start(id) {
      if (!sessions.has(id)) {
        const session = { pending: '', active: false };
        sessions.set(id, session);
        session.ready = dispatch(cwd, id, 'SessionStart').then(result => {
          queue(session, result);
          return !!result;
        });
      }
      return sessions.get(id);
    }

    async function watch() {
      for await (const event of ctx.event.subscribe({ types, signal: controller.signal })) {
        const id = event.data.sessionID;
        if (event.type === 'session.created') start(id);
        else if (event.type === 'session.deleted') sessions.delete(id);
        else if (event.type === 'session.compaction.ended') {
          const active = sessions.get(id)?.active;
          sessions.delete(id);
          start(id).active = active;
        } else {
          // Standalone sessions can finish without emitting session.idle.
          const session = sessions.get(id);
          if (!session?.active) continue;
          // The entry's identity marks a turn. Keep the startup promise, but
          // retire this entry so late callbacks cannot affect the next turn.
          sessions.set(id, { ready: session.ready, pending: '', active: false });
          const stop = session.ready.then(ok => ok && dispatch(cwd, id, 'Stop'));
          stops.add(stop);
          stop.finally(() => stops.delete(stop));
        }
      }
    }

    async function tool(event, { sessionID, tool, input, status, error, result }) {
      const session = sessions.get(sessionID);
      if (!session || !(await session.ready) || sessions.get(sessionID) !== session) return;
      const fields = { tool_name: tool, tool_input: input };
      if (event === 'PostToolUse') fields.tool_response = status === 'error' ? error : result;
      const output = await dispatch(cwd, sessionID, event, fields);
      if (sessions.get(sessionID) !== session) return;
      if (event === 'PreToolUse' && typeof output?.denyReason === 'string' && output.denyReason.trim()) {
        throw new Error(output.denyReason);
      }
      queue(session, output);
    }

    async function cleanup() {
      controller.abort();
      sessions.clear();
      await Promise.allSettled([...stops, ...subscriptions.map(s => s.dispose())]);
    }

    watch().catch(() => {}); // abort on reload
    try {
      subscriptions.push(await ctx.session.hook('prompt', async ({ sessionID, prompt }) => {
        const session = start(sessionID);
        session.active = true;
        if (!(await session.ready) || sessions.get(sessionID) !== session) return;
        const output = await dispatch(cwd, sessionID, 'UserPromptSubmit', { prompt: prompt.text });
        if (sessions.get(sessionID) === session) queue(session, output);
      }));
      subscriptions.push(await ctx.session.hook('context', async ({ sessionID, system }) => {
        const session = start(sessionID);
        session.active = true;
        if (!(await session.ready) || sessions.get(sessionID) !== session) return;
        if (session.pending) system.push({ type: 'text', text: session.pending });
        session.pending = '';
      }));
      subscriptions.push(await ctx.tool.hook('execute.before', input => tool('PreToolUse', input)));
      subscriptions.push(await ctx.tool.hook('execute.after', input => tool('PostToolUse', input)));
      return cleanup;
    } catch (error) {
      await cleanup();
      throw error;
    }
  },
};
