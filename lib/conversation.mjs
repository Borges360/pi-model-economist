/**
 * What in a request was written by the person, and how big the request really is.
 *
 * Pi converts extension messages, `!` shell output and compaction summaries to
 * `role: 'user'` before `route()` sees them. They are context, not the task: reading
 * them as the request made a handoff about credentials turn "run the update" into a
 * critical security job.
 */
const SUMMARY_OPENERS = [
  'The conversation history before this point was compacted into the following summary:',
  'The following is a summary of a branch that this conversation came back from:',
];
/** Flat allowance per image. Providers bill images by area, never by base64 length. */
export const IMAGE_TOKENS = 1600;

export const textOf = (content) =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.filter((b) => b?.type === 'text').map((b) => b.text).join('\n')
      : '';

/** Returns `(message) => boolean` for the messages of this session branch. */
export function humanFilter(branch = []) {
  const injected = new Set();
  const shell = new Set();
  for (const entry of branch ?? []) {
    if (entry?.type === 'custom_message') injected.add(textOf(entry.content));
    else if (entry?.type === 'message' && entry.message?.role === 'custom') injected.add(textOf(entry.message.content));
    else if (entry?.type === 'message' && entry.message?.role === 'bashExecution') shell.add(entry.message.timestamp);
  }
  injected.delete('');
  return (message) => {
    if (message?.role !== 'user' || message.economistEvidence === true) return false;
    const text = textOf(message.content);
    if (injected.has(text)) return false;
    if (shell.has(message.timestamp) && text.startsWith('Ran `')) return false;
    return !SUMMARY_OPENERS.some((opener) => text.startsWith(opener));
  };
}

/** Structural size of messages: text at 4 characters per token, images at a flat rate. */
export function messageTokens(messages = []) {
  let images = 0;
  const text = JSON.stringify(messages, (_key, value) => {
    if (value && typeof value === 'object' && value.type === 'image') {
      images++;
      return { type: 'image' };
    }
    return value;
  });
  return Math.ceil((text?.length ?? 0) / 4) + images * IMAGE_TOKENS;
}

/** Whether the address is this computer. Says nothing about where the data goes next. */
export function isLoopback(baseUrl) {
  try {
    const { hostname } = new URL(String(baseUrl));
    return hostname === 'localhost' || hostname === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(hostname);
  } catch {
    return false;
  }
}

/**
 * A zero price means "unknown" for a remote provider and "free" for a server on this
 * computer. It only settles the price: privacy still needs the explicit `local: true`,
 * because a local address can be a proxy to a remote provider.
 */
export const servedFree = (model, spec = null) =>
  spec?.local !== false &&
  model?.cost?.input === 0 &&
  model?.cost?.output === 0 &&
  isLoopback(model?.baseUrl);
