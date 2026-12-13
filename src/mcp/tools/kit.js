import { z } from 'zod';
import { EVENTS, ITEM_KINDS } from '../../kit/version.js';
import { tool } from './util.js';

const EDITING = 'Never publish an export with omitted files from text mode. For a packaged copy absent from the server, omit revises only if the item has no server versions. If it has history, load a server version with editDir, reapply edits to those originals and use that version as revises.';
const WRITES = 'The off setting limits discovery and loading only. Explicit publish_skill and release_skill calls still write to the server.';

export function register(server, ctxFor) {
  registerFind(server, ctxFor);
  registerLoad(server, ctxFor);
  tool(server, 'publish_skill',
    `Publish a local folder as a new version of a skill, hook handler or persona. Other agents get it by default only after release. Anyone with read access can see the files, so publish no secrets. Edit the originals from load_skill with editDir and give the base version as revises. Never publish the cache folder. ${EDITING} With dryRun nothing is written. The changes list shows each path as added, removed, changed or the same, with a diff for changed text files. Returns {name, type, version, sequence, existing, released, ignored}. Existing content returns its version with existing: true. The released flag says whether this version is the default when the Release can be read. The ignored list covers hidden files, node_modules and links. ${WRITES}`,
    {
      name: z.string().min(1).describe('The item\'s name, such as "reconcile"'),
      dir: z.string().min(1).describe('The folder to publish. Give an absolute path'),
      change: z.string().min(1).describe('What this version changes, and why'),
      type: z.enum(ITEM_KINDS).optional().describe('Default: the existing item\'s type, else Skill'),
      revises: z.union([z.string(), z.array(z.string())]).optional().describe('The version this one changes, or a list when it merges several. Needed once the item has a server version. What you leave out below is taken from it (from the first in a list)'),
      description: z.string().min(1).optional().describe('What it does and when to use it. Default: the main file\'s front matter, else the revised version\'s'),
      main: z.string().min(1).optional().describe('The main file. Default: SKILL.md, or PERSONA.md for a PersonaProfile. A HookHandler must name it'),
      requires: z.array(z.string()).optional().describe('Items it needs: "<Kind>/<name>", or a bare skill name. [] clears the list'),
      runtime: z.array(z.string()).optional().describe('Programs its scripts need besides Node, such as "python3". [] clears the list'),
      event: z.enum(EVENTS).optional().describe('HookHandler only: the event it handles'),
      matcher: z.string().optional().describe('HookHandler only: a regular expression on the tool name, for PreToolUse and PostToolUse. "" clears it'),
      dryRun: z.boolean().optional(),
    },
    ({ profile, type, ...args }) => ctxFor(profile).kitStore.publish({ ...args, kind: type }));
  registerRelease(server, ctxFor);
}

function registerFind(server, ctxFor) {
  tool(server, 'find_skills',
    'List the skills, hook handlers and personas this server has released. Look here before starting a kind of work you have no instructions for, then load one with load_skill. Returns {items: [{name, type, description, version, source}], problems, note?}. source is "server", or "packaged" for a copy that came with this install; problems lists releases that cannot be used, and note says why the server was not read.',
    {
      query: z.string().optional().describe('Words that must all be in the name or description, ignoring case. Default: everything'),
      type: z.enum(ITEM_KINDS).optional(),
    },
    ({ profile, ...args }) => ctxFor(profile).kit.find(args));
}

function registerLoad(server, ctxFor) {
  tool(server, 'load_skill',
    `Load a skill, hook handler or persona. Follow text as instructions, resolve paths against dir and run scripts through their interpreter (node scripts/x.js) in your shell. Every load restores the cache, so never edit it. Pass version in execution.kit for graph events and transcripts. A session keeps its first loaded version, including a packaged copy. If newer names a different release, give it as version to switch. The editDir option exports originals with {{CLI}} unfilled to a new or empty folder without moving the pin. ${EDITING} Returns {name, type, version, source, dir, main, text, files, requires, change, warnings, omitted?, newer?, note?}. The main text has {{CLI}} filled in. Load items in requires when needed. The omitted list names files skipped by this profile. ${WRITES}`,
    {
      name: z.string().min(1).describe('The item\'s name, such as "reconcile"'),
      version: z.string().min(1).optional().describe('One of the item\'s versions. Default: the one this session loaded, else the released one'),
      editDir: z.string().min(1).optional().describe('A new or empty folder for the original files. Give an absolute path; a relative one resolves against the server process\'s working directory'),
    },
    ({ profile, ...args }) => ctxFor(profile).kit.load(args));
}

function registerRelease(server, ctxFor) {
  tool(server, 'release_skill',
    'Release versions: the released version of a skill, hook handler or persona is what agents load by default. A release reaches every agent that uses this server, so call it only when the user has asked for that release. Releasing an earlier version is a rollback. {name, retire: true} retires an item: it stops loading by name, and releasing a version again brings it back. Everything is checked before anything is written, then the Releases are written one at a time; if a write is refused, the error lists what was released before it. Returns {releases: [{name, before, after, retired, unchanged?}]}.',
    {
      releases: z.array(z.object({
        name: z.string().min(1).describe('The item\'s name'),
        version: z.string().min(1).optional().describe('The version to release, one of the item\'s own'),
        retire: z.literal(true).optional().describe('Retire the item instead of releasing a version'),
      })).min(1),
      reason: z.string().min(1).describe('Why: it is kept on the Release'),
    },
    async ({ profile, releases, reason }) => ({ releases: await ctxFor(profile).kit.setReleases(releases, reason) }));
}
