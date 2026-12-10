(() => {
  let armed = false;
  let blocked = false;
  const modifiers = new Set(['Control', 'Alt', 'Shift']);
  const reset = () => { armed = false; blocked = false; };

  window.addEventListener('keydown', event => {
    if (!event.isTrusted || event.repeat) return;
    if (!modifiers.has(event.key) || event.metaKey || event.getModifierState('AltGraph')) {
      armed = false;
      blocked = true;
      return;
    }
    if (!blocked && event.ctrlKey && event.altKey && event.shiftKey) armed = true;
  }, true);
  window.addEventListener('keyup', event => {
    if (!event.isTrusted) return;
    if (armed && modifiers.has(event.key) && !(event.ctrlKey && event.altKey && event.shiftKey)) {
      armed = false;
      blocked = true;
      if (chrome.runtime.id) chrome.runtime.sendMessage({type:'solveChord'}).catch(()=>{});
    }
    if (!event.ctrlKey && !event.altKey && !event.shiftKey) reset();
  }, true);
  window.addEventListener('blur', reset);
  document.addEventListener('visibilitychange', () => { if (document.hidden) reset(); });
})();
