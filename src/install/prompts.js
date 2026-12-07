import * as clack from '@clack/prompts';
import { HARNESSES } from './paths.js';

// The interactive prompts, built on @clack/prompts. Commands take them as an injected object
// ({ ask, confirm, text }) so tests never need a TTY. A cancelled prompt (Ctrl-C, Esc) reads as
// null for ask and text, and false for confirm.

const cancelled = (v) => clack.isCancel(v);

// Scope, then harnesses (the detected ones pre-selected, the others hinted "not detected").
export async function ask({ detected, defaultScope }) {
  const scope = await clack.select({
    message: 'Install where?',
    initialValue: defaultScope,
    options: [
      { value: 'project', label: 'this project', hint: 'committed with the repository' },
      { value: 'global', label: 'globally', hint: 'for your user' },
    ],
  });
  if (cancelled(scope)) return null;
  const harnesses = await clack.multiselect({
    message: 'Which harnesses?',
    required: true,
    initialValues: HARNESSES.filter((h) => detected.includes(h)),
    options: HARNESSES.map((h) => ({ value: h, label: h, ...(detected.includes(h) ? {} : { hint: 'not detected' }) })),
  });
  if (cancelled(harnesses)) return null;
  return { scope, harnesses };
}

export async function confirm(message) {
  const v = await clack.confirm({ message });
  return !cancelled(v) && v === true;
}

export async function text({ message, defaultValue }) {
  const v = await clack.text({ message, placeholder: defaultValue, defaultValue });
  return cancelled(v) ? null : v;
}

export const prompts = { ask, confirm, text };
