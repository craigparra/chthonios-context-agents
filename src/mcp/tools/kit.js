import { z } from 'zod';
import { EVENTS, ITEM_KINDS } from '../../kit/version.js';
import { tool } from './util.js';

export function register(server, ctxFor) {
  tool(server, 'publish_skill',
    'Publish a local folder as a new version of a skill, hook handler or persona on the server. It changes nothing for other agents until that version is released. Everyone who can read the server can read the files, so publish no secrets. To improve an existing skill, start with load_skill and editDir, which gives you its original files; edit those, then publish that folder with revises. Never publish the folder load_skill runs from. Publishing content that exists already returns its version with existing: true. With dryRun nothing is written, and changes says for each path whether it was added, removed, changed or is the same, with a diff for changed text files. Returns {name, type, version, sequence, existing, released, ignored}; released says whether agents load this version by default (left out when the Release cannot be read); ignored lists what was left out (hidden files, node_modules, links).',
    {
      name: z.string().min(1).describe('The item\'s name, such as "reconcile"'),
      dir: z.string().min(1).describe('The folder to publish. Give an absolute path'),
      change: z.string().min(1).describe('What this version changes, and why'),
      type: z.enum(ITEM_KINDS).optional().describe('Default: the existing item\'s type, else Skill'),
      revises: z.union([z.string(), z.array(z.string())]).optional().describe('The version this one changes, or a list when it merges several. Needed once the item has a version. What you leave out below is taken from it (from the first in a list)'),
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
    async ({ profile, releases, reason }) => ({ releases: await ctxFor(profile).kitStore.setReleases(releases, reason) }));
}
