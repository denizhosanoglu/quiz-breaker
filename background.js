import {inspectReply} from './answer.js';
import {showAnswer} from './address.js';
const CHAT = 'https://chatgpt.com/';
const TTL = 10 * 60 * 1000;
const KEY = 'pending';
const RECENT = 'recentChat';
let queue = Promise.resolve();

function inOrder(task) {
  const next = queue.then(task);
  queue = next.catch(() => {});
  return next;
}

async function status(badge, title) {
  await Promise.all([
    chrome.action.setBadgeBackgroundColor({color: badge === '!' ? '#a33b34' : '#195645'}),
    chrome.action.setBadgeText({text: badge}),
    chrome.action.setTitle({title: 'Quiz Breaker · ' + title})
  ]);
}

async function pending() {
  return (await chrome.storage.session.get(KEY))[KEY];
}

async function forget(job) {
  await chrome.storage.session.remove(KEY);
  clearTimeout(timer);
  await chrome.alarms.clear(job.id);
}

// Poll from the worker so minimizing the chat cannot throttle the answer reader's timers.
let timer;
function scheduleRead(id) {
  clearTimeout(timer);
  timer=setTimeout(()=>void inOrder(()=>poll(id)).catch(()=>scheduleRead(id)),1200);
}
async function poll(id) {
  const activeJob=await pending();
  if (!activeJob || activeJob.id!==id || !activeJob.claimed) return;
  if (activeJob.until<=Date.now()) {
    await forget(activeJob);
    await status('!','The answer timed out. Use the shortcut to try again.');
    return;
  }
  const [frame]=await chrome.scripting.executeScript({target:{tabId:activeJob.tab},func:inspectReply,args:[id]}).catch(()=>[]);
  const msg=frame?.result;
  if (!msg?.text || msg.text.length>5500 || !msg.url?.startsWith(CHAT)) {
    if(activeJob.preview) await chrome.storage.session.set({[KEY]:{...activeJob,preview:null}});
    scheduleRead(id);return;
  }
  if (activeJob.preview!==msg.text) {
    await chrome.storage.session.set({[KEY]:{...activeJob,preview:msg.text}});
    scheduleRead(id);return;
  }
  const recent=(await chrome.storage.session.get(RECENT))[RECENT];
  if(!recent || recent.id!==id) {await forget(activeJob);return;}
  const rows=msg.text.trim().split(/\r?\n/).filter(Boolean).map((line,index)=>{
    const match=/^(\d+(?:[a-z]|\.\d+)?)\s*\|\s*(.+)$/i.exec(line.trim());
    return match ? [match[1],match[2]] : [String(index+1),line.trim()];
  });
  if (!rows.length) return false;
  const [entry]=await chrome.scripting.executeScript({target:recent.docTarget,func:showAnswer,args:['set',recent.url,rows]}).catch(()=>[]);
  if (entry?.result!=='shown') {
    await forget(activeJob);
    const why=entry?.result==='occupied'?'This page uses its URL fragment.':'The question page changed or access was lost.';
    await status('!',why+' Answer: '+msg.text);
    return false;
  }
  const path=new URL(msg.url).pathname;
  if (/^\/c\/[\w-]+$/.test(path)) await chrome.storage.session.set({[RECENT]:{...recent,chatURL:CHAT.slice(0,-1)+path,rulesURL:CHAT.slice(0,-1)+path}});
  await forget(activeJob);
  const text=rows.map(row=>row.join('|')).join(' · ');
  await status('OK',(entry.result==='occupied'?'Page uses its URL fragment. ':'')+text);
  return true;
}

async function isActive(tab) {
  const [active] = await chrome.tabs.query({active: true, windowId: tab.windowId});
  return active?.id === tab.id;
}

async function newTarget(source, recent) {
  const old = recent && await chrome.tabs.get(recent.target).catch(()=>null);
  if (old && old.windowId === recent.targetWindow && old.windowId !== source.windowId &&
      old.url?.startsWith(CHAT) && Boolean(old.incognito)===Boolean(source.incognito)) {
    const win = await chrome.windows.get(old.windowId);
    if (win.state!=='minimized') await chrome.windows.update(win.id,{state:'minimized'});
    return {tab:old,created:false};
  }
  const win = await chrome.windows.create({url:recent?.chatURL || CHAT,type:'normal',
    state:'minimized',focused:false,incognito:Boolean(source.incognito)});
  const [target] = await chrome.tabs.query({windowId:win.id,active:true});
  if (!target) throw Error('Could not open the background window.');
  return {tab:target,created:true};
}

async function start(tab) {
  if (!tab) [tab] = await chrome.tabs.query({active: true, lastFocusedWindow: true});
  if (!Number.isInteger(tab?.id) || !await isActive(tab)) throw new Error('Return to the question tab and try again.');
  if (!/^(?:https?|file):\/\//.test(tab.url || '')) throw Error('Open a question page first.');
  if (tab.url.startsWith('file:') && !await chrome.extension.isAllowedFileSchemeAccess())
    throw Error('Enable file URL access in the extension details.');
  const previous = await pending();
  if (previous) {
    const target = await chrome.tabs.get(previous.tab).catch(() => null);
    if (previous.until > Date.now() && target) { await status('…','Waiting for the previous answer.'); return; }
    await forget(previous);
  }
  const [sourceDoc] = await chrome.scripting.executeScript({target:{tabId:tab.id},func:()=>location.href});
  await chrome.scripting.executeScript({target:{tabId:tab.id,documentIds:[sourceDoc.documentId]},func:showAnswer,args:['clear']});
  const [clean] = await chrome.scripting.executeScript({target:{tabId:tab.id,documentIds:[sourceDoc.documentId]},func:()=>location.href});
  let image;
  if (tab.url.startsWith('file:')) {
    const [original] = await chrome.scripting.executeScript({target:{tabId:tab.id,documentIds:[sourceDoc.documentId]},func:()=>{
      if (!document.contentType.startsWith('image/')) return null;
      const img=document.images[0];
      if (!img?.naturalWidth) return null;
      const scale=Math.min(1,3072/Math.max(img.naturalWidth,img.naturalHeight));
      const canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));
      canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
      const ctx=canvas.getContext('2d');
      ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(img,0,0,canvas.width,canvas.height);
      try {return canvas.toDataURL('image/jpeg',0.96);} catch {return null;}
    }});
    image=original?.result;
  }
  try { image ||= await chrome.tabs.captureVisibleTab(tab.windowId, {format: 'jpeg', quality: 94}); }
  catch { throw new Error('Could not capture the tab. For local files, enable file URL access.'); }
  if (!await isActive(tab)) throw new Error('The active tab changed. Try again on the question page.');
  if (image.length > 8_000_000) throw new Error('The screenshot is too large. Resize the browser window and try again.');

  const docTarget={tabId:tab.id,documentIds:[sourceDoc.documentId]};
  const [current]=await chrome.scripting.executeScript({target:docTarget,func:()=>location.href});
  if(current.result!==clean.result) throw Error('The question page changed.');
  const recent = (await chrome.storage.session.get(RECENT))[RECENT];
  const {tab:target,created} = await newTarget(tab,recent);
  const chatURL = target.url?.startsWith(CHAT+'c/') ? target.url : recent?.chatURL || CHAT;
  const needsRules = chatURL === CHAT || recent?.rulesURL !== chatURL;
  const job = {chatURL,needsRules,tab: target.id, id: crypto.randomUUID(), image, until: Date.now() + TTL};
  try {
    await chrome.storage.session.set({[KEY]: job, [RECENT]: {chatURL,rulesURL:recent?.rulesURL || null,id: job.id, target: target.id, targetWindow: target.windowId, source: tab.id, docTarget, url:clean.result}});
    await chrome.alarms.create(job.id, {when: job.until});
    await status('…', 'Preparing your question.');
    if (created) return; // The newly loaded content script requests the queued job.
    if(target.url===chatURL) {
      const awake=await chrome.tabs.sendMessage(target.id,{type:'wake'}).catch(()=>false);
      if(!awake) await chrome.tabs.reload(target.id);
    } else await chrome.tabs.update(target.id,{url:chatURL});
  } catch (error) {
    await forget(job);
    throw error;
  }
}

function trigger(tab) {
  void inOrder(() => start(tab)).catch(err => status('!', err.message));
}

chrome.commands.onCommand.addListener((name, tab) => {
  if (name === 'solve') trigger(tab);
});
chrome.action.onClicked.addListener(trigger);

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.type==='solveChord' && sender.id===chrome.runtime.id && sender.tab?.active && /^(?:https?|file):\/\//.test(sender.url)) {
    void chrome.windows.get(sender.tab.windowId).then(win=>{if(win.focused) trigger(sender.tab);});
    return;
  }
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0 ||
      !sender.url?.startsWith(CHAT) || !Number.isInteger(sender.tab?.id)) return;
  inOrder(async () => {
    if (['attention', 'sent'].includes(msg.type)) {
      const recent = (await chrome.storage.session.get(RECENT))[RECENT];
      if (!recent || recent.id !== msg.id || sender.tab.id !== recent.target) return null;
      if (msg.type === 'attention') await status('!', 'Open the ChatGPT window from the taskbar to continue.');
      if (msg.type === 'sent') await status('→', 'Question sent. Waiting for the answer.');
      return true;
    }
    const job = await pending();
    if (!job || sender.tab.id !== job.tab || job.until <= Date.now()) return null;
    if (msg.type === 'open') {
      if (job.claimed || msg.path !== new URL(job.chatURL).pathname) return null;
      return {id: job.id, needsRules:job.needsRules, image: job.image, until: job.until, path:new URL(job.chatURL).pathname};
    }
    if (msg.id !== job.id) return null;
    if (msg.type === 'claim' || msg.type === 'manual') {
      if (msg.type==='claim') {
        if(job.claimed) return false;
        await chrome.storage.session.set({[KEY]:{...job,image:null,claimed:true,until:Date.now()+180000}});
        await chrome.alarms.create(job.id,{periodInMinutes:1});
        scheduleRead(job.id);
      } else await forget(job);
      await status(msg.type === 'claim' ? '→' : '!', msg.type === 'claim'
        ? 'Sending the question.' : 'Open the ChatGPT window from the taskbar to check the submission.');
      return true;
    }
    return null;
  }).then(reply, () => reply(null));
  return true;
});

chrome.alarms.onAlarm.addListener(alarm => {
  void inOrder(async () => {
    const job = await pending();
    if (job?.id === alarm.name && job.claimed) {await poll(job.id);return;}
    if (job?.id === alarm.name) {
      await forget(job);
      await status('!', 'Submission timed out. Try again on the question page.');
    }
  });
});

chrome.tabs.onRemoved.addListener(tabId => {
  void inOrder(async () => {
    const job = await pending();
    if (job?.tab === tabId) {
      await forget(job);
      await status('', 'Ask ChatGPT');
    }
  });
});
