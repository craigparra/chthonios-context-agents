import * as clack from '@clack/prompts';
import { HARNESSES } from './paths.js';

// The interactive prompts, built on @clack/prompts (or `lib`, for tests). Commands take them as an
// injected object so tests never need a TTY. A cancelled prompt (Ctrl-C, Esc)
// reads as null except for confirm, which returns false.
export function createPrompts(lib = clack) {
  const cancelled = (v) => lib.isCancel(v);

  // Scope, then harnesses (the detected ones pre-selected, the others hinted "not detected").
  // A scope or harnesses given (from flags) are not asked for.
  async function ask({ detected, defaultScope, scope, harnesses }) {
    if (!scope) {
      scope = await lib.select({
        message: 'Install where?',
        initialValue: defaultScope,
        options: [
          { value: 'project', label: 'this project', hint: 'committed with the repository' },
          { value: 'global', label: 'globally', hint: 'for your user' },
        ],
      });
      if (cancelled(scope)) return null;
    }
    if (!harnesses) {
      harnesses = await lib.multiselect({
        message: 'Which harnesses?',
        required: true,
        initialValues: HARNESSES.filter((h) => detected.includes(h)),
        options: HARNESSES.map((h) => ({ value: h, label: h, ...(detected.includes(h) ? {} : { hint: 'not detected' }) })),
      });
      if (cancelled(harnesses)) return null;
    }
    return { scope, harnesses };
  }

  async function confirm(message) {
    const v = await lib.confirm({ message });
    return !cancelled(v) && v === true;
  }

  async function text({ message, defaultValue }) {
    const v = await lib.text({ message, placeholder: defaultValue, defaultValue });
    return cancelled(v) ? null : v;
  }

  async function kit(name, host) {
    const v = await lib.select({
      message: `What can profile "${name}" load from ${host || 'the server'}?`,
      initialValue: 'text',
      options: [
        { value: 'text', label: 'text — load skills without scripts or handlers' },
        { value: 'full', label: 'full — allow scripts and handlers to run with your access' },
        { value: 'off', label: 'off — load packaged skills only' },
      ],
    });
    return cancelled(v) ? null : v;
  }

  return { ask, confirm, text, kit };
}

export const prompts = createPrompts();
