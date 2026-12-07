# chthonios-context-agents

Skills and an MCP server for agents that turn a corpus into curated, scored chthonios context Statements, or read a context graph back. They need a chthonios service with the context pack (`chthonios-context`) loaded, and for scoring, its eval deployment.

Install: `npx @chthonios/context-agents`.

Developing here: `npm install && npm test`; `npm run dev:skills` renders the skills into `.claude/skills/`. See [`AGENTS.md`](AGENTS.md).
