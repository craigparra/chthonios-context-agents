import fs from 'node:fs';
import path from 'node:path';

// One source for the navigation guide: the research skill's navigation.md, also served as the query-guide prompt.
// Read on demand, so a missing file fails only the prompt, never the server's start.
export const GUIDE_PATH = path.resolve(import.meta.dirname, '../../skills/research/navigation.md');
export function queryGuide(file = GUIDE_PATH) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (err) {
    return `The query guide is missing from this install (${err.code ?? err.message}). Reinstall @chthonios/context-agents.\n\n${SERVER_INSTRUCTIONS}`;
  }
}

// Sent to every MCP client at initialization, so an agent learns how to navigate before its first call.
export const SERVER_INSTRUCTIONS = `chthonios context graph tools. Start with discover: it lists the corpora this server holds and what each covers. find_skills lists the skills this server holds, and load_skill loads one with its scripts. Before querying, find terms with search_terms and get_term: never type a CURIE or reference from memory. Always give apiVersion: kind names (Statement, Class, Resource, Person) collide across API groups, and the asserted edges are kind Statement in context.chthonios.org/v1. A Statement's curation status is another Statement (predicate context:status): report candidate and draft Statements as unreviewed, not as fact. Cite each answer by its Statement, its evidence annotation and the query URL. For the full guide, read the query-guide prompt (or the chth-ctx-research skill where installed).`;

export function registerPrompts(server) {
  server.registerPrompt('query-guide', {
    description: 'How to turn a question about the chthonios knowledge graph into tool calls: find terms, query Statements by CURIE, status, statements about statements, apiVersion collisions, paging.',
  }, () => ({
    messages: [{ role: 'user', content: { type: 'text', text: queryGuide() } }],
  }));
}
