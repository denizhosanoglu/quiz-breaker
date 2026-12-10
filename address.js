// This function runs in Chrome's isolated extension world on the selected document.
export function showAnswer(action,expected,rows) {
  const name='__soruPanoyaAddress3';
  const previous=globalThis[name];
  if (action==='clear') {
    if (!previous || location.href!==previous.shown) return 'missing';
    history.replaceState(history.state,'',previous.base);
    delete globalThis[name];
    return 'cleared';
  }
  if (action==='toggle') {
    if (!previous || ![previous.base,previous.shown].includes(location.href)) return 'missing';
    const next=location.href===previous.shown ? previous.base : previous.shown;
    history.replaceState(history.state,'',next);
    return next===previous.base?'hidden':'shown';
  }
  if (location.href!==expected) return 'changed';
  const base=previous && previous.shown===expected?previous.base:expected;
  const url=new URL(base);
  if (url.hash) return 'occupied';  // Hash-based applications use the fragment for routing.
  const safeAnswer = value => value.trim()
    .replace(/[‘’]/g, "'")
    .replace(/[−–—]/g, '-')
    .replace(/\p{Script=Latin}\p{Mark}*/gu, letter => letter.normalize('NFD').replace(/\p{Mark}/gu, ''))
    .replace(/,\s+/gu, ',')
    .replace(/\s+/gu, '_')
    .replace(/[%|;#]/g, ch => '%' + ch.charCodeAt(0).toString(16).toUpperCase());
  url.hash = rows.map(([number, value]) => number + '|' + safeAnswer(value)).join(';');
  history.replaceState(history.state,'',url.href);
  globalThis[name]={base,shown:location.href};
  return 'shown';
}
