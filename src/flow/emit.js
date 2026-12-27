// Emits a stored flow as a package, through the Flow kind's emit verb, and writes the files to a folder as
// `flow emit --out` does. It reads nothing of the flow language: the flow service's Lean program made every byte.
import fs from 'node:fs';
import path from 'node:path';

export const FLOW_API = 'flow.chthonios.org/v1';

// A path that stays in the folder: relative, with no empty, `.` or `..` part and no backslash.
export const safePath = (p) => typeof p === 'string' && p !== '' && !p.startsWith('/')
  && p.split('/').every((part) => part !== '' && part !== '.' && part !== '..' && !part.includes('\\'));

// A body file: one a person writes in. It is written when it isn't there, and never again or removed. A package says
// which of its files are bodies with `once`, in its reply and in its manifest. This is the path of a Python body, for
// a folder whose manifest is from before it said.
const isBody = (p) => {
  const parts = p.split('/');
  return parts.length === 5 && parts[0] === 'src' && parts[2] === 'bodies' && parts[4].endsWith('.py') && parts[4] !== '__init__.py';
};

// The paths the folder's last manifest lists, each with whether it was made once, when it has one that can be read.
function listedIn(dir) {
  try {
    const files = JSON.parse(fs.readFileSync(path.join(dir, 'flow-manifest.json'), 'utf8')).files;
    return Array.isArray(files) ? files.filter((f) => typeof f?.path === 'string').map((f) => ({ path: f.path, once: f.once === true })) : [];
  } catch {
    return [];
  }
}

// Writes `files` under `dir`. A file whose bytes are the same is left alone. A file the last manifest listed and this
// package doesn't have is removed. A body file that is there is kept as it is, and none is ever removed. Nothing else
// in the folder is touched, and a file of someone's own is never written over. Every path is checked before the
// first write.
export function writeOut(dir, files) {
  if (!Array.isArray(files) || files.some((f) => typeof f?.content !== 'string' || (f.path !== undefined && typeof f.path !== 'string'))
    || files.some((f) => f.path === undefined)) {
    throw new Error('the reply is not a package: it needs files, each with a path and a content');
  }
  for (const f of files) {
    if (!safePath(f.path)) throw new Error(`won't write outside the folder: ${JSON.stringify(f.path)}`);
  }
  const listed = listedIn(dir);
  const old = listed.map((f) => f.path);
  const once = new Set(listed.filter((f) => f.once).map((f) => f.path));
  const now = new Set(files.map((f) => f.path));
  // A file that is there, that differs, and that the last emit here didn't write is someone's own.
  const ours = new Set([...old, 'flow-manifest.json']);
  for (const f of files) {
    const target = path.join(dir, f.path);
    if (ours.has(f.path) || f.once === true || isBody(f.path) || !fs.existsSync(target)) continue;
    if (!fs.statSync(target).isFile() || !fs.readFileSync(target).equals(Buffer.from(f.content, 'utf8'))) {
      throw new Error(`won't write over ${f.path}, which is in the folder and which the last emit there didn't write. Move it, or emit into another folder`);
    }
  }
  const count = { written: 0, unchanged: 0, removed: 0, kept: 0 };
  for (const f of files) {
    const target = path.join(dir, f.path);
    const there = fs.existsSync(target);
    if ((f.once === true || isBody(f.path)) && there) {
      count.kept += 1;
      continue;
    }
    const bytes = Buffer.from(f.content, 'utf8');
    if (there && fs.readFileSync(target).equals(bytes)) {
      count.unchanged += 1;
      continue;
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, bytes);
    count.written += 1;
  }
  for (const p of old) {
    if (!safePath(p) || now.has(p) || !fs.existsSync(path.join(dir, p))) continue;
    if (once.has(p) || isBody(p)) {
      count.kept += 1;
      continue;
    }
    fs.rmSync(path.join(dir, p));
    count.removed += 1;
  }
  return count;
}

// The emit verb's reply: the package's files and its digests. It writes nothing here.
export function ask(client, { namespace, flow, binding, allowOpen = false }) {
  return client.post(`/namespaces/${encodeURIComponent(namespace)}/Flow/${encodeURIComponent(flow)}/emit`,
    { apiVersion: FLOW_API }, { binding, ...(allowOpen && { allowOpen: true }) });
}

// Asks Chthonios to emit the flow with the stored Binding called `binding`, and writes the package into `out`. The
// server keeps a FlowEmit named `record`. The binding is a name: this never reads or checks what a binding says.
export async function emit(client, { namespace, flow, binding, allowOpen = false, out }) {
  const reply = await ask(client, { namespace, flow, binding, allowOpen });
  const count = writeOut(out, reply?.files);
  const { record, verdict, digest, bindingDigest, output, generator } = reply;
  return { flow: reply.flow ?? flow, binding, record, package: reply.binding?.package, verdict, digest, bindingDigest, output, generator,
    ...count };
}
