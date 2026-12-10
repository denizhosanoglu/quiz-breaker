// Executed in the extension's isolated world in the dedicated chat tab.
export function inspectReply(id) {
  const roles = '[data-message-author-role],[data-turn="user"],[data-turn="assistant"]';
  const text = el => (el.innerText || el.textContent || '').replace(/[\u200b-\u200f\ufeff]/g,'').trim();
  const lines = value => value.split(/\r?\n/).map(s=>s.trim());
  const row = /^\d+(?:[a-z]|\.\d+)?\s*\|\s*\S/i;
  const result = rows => ({text:rows.join('\n'),url:location.href});
  const end = 'QB-END-' + id;
  const bodies = 'pre,code,.cm-content,[data-testid="code-block"],.markdown';
  // An exact closing line lets us accept fully streamed output even if message wrappers change.
  function marked(el) {
    const parts = lines(text(el));
    const stop = parts.lastIndexOf(end);
    if (stop < 1) return null;
    const rows = [];
    for (let i=stop-1; i>=0 && (!parts[i] || row.test(parts[i])); i--)
      if (parts[i]) rows.unshift(parts[i]);
    return rows.length ? result(rows) : null;
  }
  for (const block of [...document.querySelectorAll(bodies)].reverse()) {
    if (block.closest('[data-message-author-role="user"],[data-turn="user"]')) continue;
    const reply = marked(block);
    if (reply) return reply;
  }
  // Some layouts have nested turn wrappers. Anchor to the user text itself, then
  // scope the search to the following answer, including replies without the closing line.
  const nodes = [...document.querySelectorAll(roles)];
  const role = el => el.getAttribute('data-message-author-role') || el.getAttribute('data-turn');
  const anchor = nodes.findLastIndex(el=>role(el)==='user' && text(el).includes(id));
  if (anchor < 0) return null;
  const rest = nodes.slice(anchor+1);
  const boundary = rest.findIndex(el=>role(el)==='user');
  const assistants = (boundary<0 ? rest : rest.slice(0,boundary)).filter(el=>role(el)==='assistant');
  if (document.querySelector('[data-testid="stop-button"]')?.getClientRects().length) return null;
  for (const el of assistants) {
    for (const body of [...el.querySelectorAll(bodies),el]) {
      const rows=lines(text(body)).filter(s=>row.test(s));
      if(rows.length) return result(rows);
    }
  }
  return null;
}
