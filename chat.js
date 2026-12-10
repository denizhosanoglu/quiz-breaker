(() => {
  const PROMPT = [
    'Answer every visible question in the screenshot. Give only the final answer the user should select, click, or enter.',
    'Write one line per question as number|answer. Use printed numbers or number in reading order starting at 1.',
    'For a labeled choice, give its label. For an unlabeled choice, give its exact on-screen text. For multiple selections, list every required choice.',
    'Read the exercise in its original language, including Turkish. Inspect diagrams and match the calculated value to the labeled choice.',
    'For blanks, give the missing words in order, separated by commas. For other questions, give the required number, formula, name, word, ordered list, or shortest complete answer. Preserve any requested units, precision, spelling, or exact format.',
    'Respond in English unless the exercise requires another language. Use a single plain-text code block with no preamble, explanation, or repeated question. Use ? only for an unreadable or undeterminable answer.'
  ].join(' ');
  const COMPOSER = '#prompt-textarea,#mobile-composer-prompt,[data-testid="composer-text-input"],[contenteditable="true"].ProseMirror,form textarea';
  const ACCOUNT = '[data-testid="accounts-profile-button"],[data-testid="profile-button"],[data-testid="account-menu-button"],button[aria-label*="profile" i],button[aria-label*="profil" i],button[aria-label*="account menu" i],button[aria-label*="hesap men" i]';
  const LOGIN = '[data-testid="login-button"],[data-testid="signup-button"],a[href*="/auth/login"]';
  const STOP = '[data-testid="stop-button"],button[aria-label*="stop generating" i],button[aria-label*="durdur" i]';
  const COPY_ACTION = 'button[data-testid="copy-turn-action-button"],button[aria-label="Copy response" i],button[aria-label="Yanıtı kopyala" i]';
  const SEND = 'button[data-testid="send-button"],button#composer-submit-button,button[aria-label*="send" i],button[aria-label*="gönder" i]';
  const PREVIEW = 'img[src^="blob:"],img[src^="data:image"],img[alt*="upload" i],img[alt*="question-" i],img[alt*="yüklen" i],button[aria-label*="remove" i],button[aria-label*="kaldır" i],[data-testid="attachment-preview"],[data-testid*="remove-file"],[data-testid="file-thumbnail"]';
  const UPLOAD_INPUT = 'input[type="file"][id$="composer-files-input"],input[type="file"]#upload-files,input[type="file"][data-testid="file-upload"]';
  const BUSY = '[role="progressbar"],[aria-busy="true"],[data-testid="upload-progress"]';
  let running = false;

  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const visible = el => el?.isConnected && el.getClientRects().length > 0;
  const first = (root, selector) => [...root.querySelectorAll(selector)].find(visible);
  const editorText = el => (el?.value ?? el?.innerText ?? '').trim();

  async function waitFor(read, until) {
    while (Date.now() < until) {
      const value = read();
      if (value) return value;
      await sleep(250);
    }
    return null;
  }

  function panel() {
    const host = document.createElement('aside');
    host.style.cssText = 'position:fixed;z-index:2147483646;right:16px;top:64px;max-width:min(320px,85vw)';
    const shadow = host.attachShadow({mode: 'closed'});
    const style = document.createElement('style');
    style.textContent = ':host{font:14px/1.45 system-ui;color:#edf2ea}section{border:1px solid #464d45;border-radius:10px;background:#202420;padding:12px 14px;box-shadow:0 4px 20px #0002}p{margin:0}button,a{font:inherit;color:#d8edbd;cursor:pointer;background:#2a3029;border:1px solid #515a4d;border-radius:6px;padding:5px 9px;margin:8px 5px 0 0;display:inline-block}';
    const box = document.createElement('section');
    const line = document.createElement('p');
    line.setAttribute('role', 'status');
    box.append(line);
    shadow.append(style, box);
    document.documentElement.append(host);
    return {
      say(text) { line.textContent = text; },
      button(text, action) {
        const button = document.createElement('button');
        button.textContent = text;
        button.addEventListener('click', action);
        box.append(button);
        return button;
      },
      download(image) {
        const a = document.createElement('a');
        a.textContent = 'Download screenshot';
        a.href = image;
        a.download = 'question.jpg';
        box.append(a);
        return a;
      },
      remove() { host.remove(); }
    };
  }

  async function findEditor(job, ui) {
    let confirmed = false;
    let notified = false;
    function needsUser() {
      if (!notified) void chrome.runtime.sendMessage({type: 'attention', id: job.id}).catch(() => {});
      notified = true;
    }
    let confirmButton;
    const started = Date.now();
    try {
      return await waitFor(() => {
        if (location.pathname !== job.path) return null;
        const editor = first(document, COMPOSER);
        if (first(document, LOGIN)) {
          needsUser();
          if (confirmButton) confirmButton.hidden = true;
          ui.say('Sign in to ChatGPT to send your question.');
          return null;
        }
        if (!editor) return null;
        if (first(document, ACCOUNT) || confirmed) return editor;
        if (Date.now() - started > 3500) {
          needsUser();
          ui.say('Check that the correct ChatGPT account is open.');
          if (!confirmButton) confirmButton = ui.button('Use this account', () => { confirmed = true; });
          confirmButton.hidden = false;
        }
        return null;
      }, job.until);
    } finally { confirmButton?.remove(); }
  }

  function imageFile(job) {
    const bytes = Uint8Array.from(atob(job.image.split(',')[1]), c => c.charCodeAt(0));
    return new File([bytes], 'question-' + job.id.slice(0, 8) + '.jpg', {type: 'image/jpeg'});
  }

  function attach(editor, root, file) {
    const transfer = new DataTransfer();
    transfer.items.add(file);
    const accepts = input => !input.disabled && !input.hasAttribute('capture') &&
      (!input.accept || /image\/(?:\*|jpeg)|\.jpe?g|\*\/\*/i.test(input.accept));
    // Some composers have independent photos, camera, and general file controls.
    const input = [...root.querySelectorAll(UPLOAD_INPUT), ...document.querySelectorAll(UPLOAD_INPUT),
      ...root.querySelectorAll('input[type=file]')].find(accepts);
    if (input) {
      input.files = transfer.files;
      for (const type of ['input', 'change']) {
        input.dispatchEvent(new Event(type, {bubbles: true, composed: true}));
      }
    } else {
      editor.focus();
      editor.dispatchEvent(new ClipboardEvent('paste', {
        bubbles: true, composed: true, cancelable: true, clipboardData: transfer
      }));
    }
  }

  async function pngForClipboard(file) {
    const bitmap = await createImageBitmap(file);
    try {
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      canvas.getContext('2d').drawImage(bitmap, 0, 0);
      return await canvas.convertToBlob({type: 'image/png'});
    } finally { bitmap.close(); }
  }

  function fill(editor, prompt) {
    editor.focus();
    if (editor instanceof HTMLTextAreaElement || editor instanceof HTMLInputElement) {
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(editor), 'value').set;
      setter.call(editor, prompt);
      editor.dispatchEvent(new Event('input', {bubbles: true}));
    } else {
      document.execCommand('insertText', false, prompt);
      if (!editorText(editor)) {
        const data = new DataTransfer();
        data.setData('text/plain', prompt);
        editor.dispatchEvent(new ClipboardEvent('paste', {clipboardData: data, bubbles: true, composed: true, cancelable: true}));
      }
    }
    return editorText(editor) === prompt;
  }

  function composerRoot(editor) {
    return editor.closest('#thread-bottom-container,#thread-bottom,[data-testid="composer-container"]') ||
      editor.closest('form') || editor.closest('[data-testid="composer"],#composer-background') || editor.parentElement;
  }

  function sendButton(root) {
    return [...root.querySelectorAll(SEND)].find(button => {
      if (!visible(button) || button.disabled || button.getAttribute('aria-disabled') === 'true') return false;
      const label = (button.getAttribute('aria-label') || '') + ' ' + (button.dataset.testid || '');
      return /send|gönder/i.test(label) && !/stop|voice|durdur|sesli/i.test(label);
    });
  }

  async function addAndVerify(job, editor, ui) {
    const file = imageFile(job);
    const root = composerRoot(editor);
    const initialImages = new Set([...root.querySelectorAll('img')].map(img => img.currentSrc || img.src));
    const sendWasReady = Boolean(sendButton(root));
    const fileLabel = '[title*="' + file.name + '"],[alt*="' + file.name + '"],[aria-label*="' + file.name + '"]';
    let userConfirmed = false;
    const controls = [];
    function evidence() {
      const current = first(document, COMPOSER);
      if (location.pathname !== job.path || !current || editorText(current)) throw new Error('The chat draft changed.');
      const scope = composerRoot(current);
      return userConfirmed || first(scope, PREVIEW) || first(document, fileLabel) ||
        [...scope.querySelectorAll('img')].some(img => visible(img) && img.naturalWidth >= 32 &&
          !initialImages.has(img.currentSrc || img.src)) || (!sendWasReady && sendButton(scope));
    }
    try {
      try { attach(editor, root, file); } catch { /* Allow a native user paste below. */ }
      if (await waitFor(evidence, Math.min(job.until, Date.now() + 3500))) return;
      void chrome.runtime.sendMessage({type: 'attention', id: job.id}).catch(() => {});
      ui.say('If the screenshot is attached, choose Confirm attachment. Otherwise copy and paste it into the message box.');
      controls.push(ui.button('Copy image', async () => {
        try {
          // Start the clipboard write during the actual click, before PNG conversion finishes.
          await navigator.clipboard.write([new ClipboardItem({'image/png': pngForClipboard(file)})]);
          first(document, COMPOSER)?.focus();
          ui.say('Paste the image into the message box with Ctrl+V. If sending does not resume, choose Confirm attachment.');
        } catch {
          ui.say('Copy failed. Download the screenshot and drag it into the message box.');
          if (!controls.some(el => el.tagName === 'A')) controls.push(ui.download(job.image));
        }
      }));
      controls.push(ui.button('Confirm attachment', () => { userConfirmed = true; }));
      if (!await waitFor(evidence, job.until)) throw new Error('The attachment timed out.');
    } finally {
      for (const control of controls) control.remove();
    }
  }

  async function handoff(job) {
    const marker = 'QB-END-' + job.id;
    const prompt = job.needsRules
      ? PROMPT + ' Answer only the latest screenshot. After the answer rows, put the supplied QB-END line at the end of the same code block for this and future screenshots: ' + marker
      : 'Answer the latest screenshot in the same format. End with this line: ' + marker;
    const ui = panel();
    const message = type => chrome.runtime.sendMessage({type, id: job.id});
    let clicked = false;
    try {
      ui.say('Opening ChatGPT…');
      const editor = await findEditor(job, ui);
      if (!editor) throw new Error('Sign-in timed out.');
      const root = composerRoot(editor);
      if (editorText(editor) || first(root, PREVIEW)) throw new Error('This chat already has an unsent draft.');
      ui.say('Attaching screenshot…');
      await addAndVerify(job, editor, ui);
      const current = first(document, COMPOSER);
      if (!current || editorText(current) || !fill(current,prompt)) throw new Error('Could not enter the question prompt.');
      ui.say('Uploading screenshot…');
      const send = await waitFor(() => {
        const field = first(document, COMPOSER);
        if (!field || editorText(field) !== prompt || location.pathname !== job.path) return null;
        const scope = composerRoot(field);
        return !first(scope, BUSY) && sendButton(scope);
      }, Math.min(job.until, Date.now() + 60000));
      if (!send) throw new Error('The Send button did not become available.');
      if (!await message('claim')) throw new Error('This request expired.');
      if (location.pathname !== job.path || !send.isConnected ||
          !first(document, COMPOSER) || editorText(first(document, COMPOSER)) !== prompt) {
        throw new Error('The chat draft changed.');
      }
      send.click();
      clicked = true;
      const sent = await waitFor(() => location.pathname.startsWith('/c/') ||
        document.querySelector('[data-testid="stop-button"]') ||
        (first(document, COMPOSER) && !editorText(first(document, COMPOSER))), Date.now() + 6500);
      if (!sent) throw new Error('Could not confirm submission. If the draft is still visible, press Send.');
      ui.say('Waiting for the answer…');
      setTimeout(() => ui.remove(), 6500);
      await message('sent');

    } catch (error) {
      if (!clicked) await chrome.runtime.sendMessage({type: 'manual', id: job.id}).catch(() => {});
      await message('attention').catch(() => {});
      ui.say(error.message + (clicked ? '' : ' You can attach the image and paste the prompt manually.'));
      if (!clicked) {
        ui.download(job.image);
        ui.button('Copy prompt', async () => {
          try { await navigator.clipboard.writeText(prompt); ui.say('Prompt copied. Paste it into the chat.'); }
          catch { ui.say(prompt); }
        });
      }
      ui.button('Close', () => ui.remove());
    }
  }

  async function check() {
    if (running) return;
    running = true;
    try {
      const job = await chrome.runtime.sendMessage({type:'open',path:location.pathname});
      if (job) await handoff(job);
    } finally { running = false; }
  }
  chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
    if (sender.id!==chrome.runtime.id || msg.type!=='wake') return;
    if (running) {reply(false);return;}
    void check();
    reply(true);
  });
  window.addEventListener('pageshow', () => { void check(); });
  window.navigation?.addEventListener('currententrychange', () => { void check(); });
  void check();
})();
