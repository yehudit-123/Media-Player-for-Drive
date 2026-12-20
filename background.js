// נגן תיקיות לדרייב - רכיב הרקע
// אחראי על: התחברות לגוגל, שמירת ההרשאה, קריאת רשימת הקבצים מהדרייב והורדות.

const SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
const API = 'https://www.googleapis.com/drive/v3/';
const RULE_ID = 1;
const REFRESH_MARGIN_MS = 10 * 60 * 1000; // מחדשים את ההרשאה 10 דקות לפני שהיא פגה

// ---------- עזרים ----------

function fail(code, message) {
  const e = new Error(message || code);
  e.code = code;
  return e;
}

async function getSettings() {
  const { clientId = '' } = await chrome.storage.sync.get('clientId');
  const { email = '' } = await chrome.storage.local.get('email');
  return { clientId: clientId.trim(), email };
}

// ---------- התחברות ----------

let pendingAuth = null;

async function getStoredToken() {
  const { tok } = await chrome.storage.session.get('tok');
  return tok || null;
}

async function applyHeaderRule(token) {
  // מוסיף את ההרשאה רק לבקשות השמע שהנגן שולח מתוך עמוד דרייב (מסומנות ב-dfp=1)
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [RULE_ID],
    addRules: token ? [{
      id: RULE_ID,
      priority: 1,
      action: {
        type: 'modifyHeaders',
        requestHeaders: [{ header: 'Authorization', operation: 'set', value: 'Bearer ' + token }]
      },
      condition: {
        urlFilter: '||www.googleapis.com/drive/v3/files/*dfp=1',
        initiatorDomains: ['drive.google.com'],
        resourceTypes: ['media']
      }
    }] : []
  });
}

async function authFlow(interactive, chooseAccount) {
  const { clientId, email } = await getSettings();
  if (!clientId) throw fail('NOT_CONFIGURED');

  const params = new URLSearchParams({
    client_id: clientId,
    response_type: 'token',
    redirect_uri: chrome.identity.getRedirectURL(),
    scope: SCOPE,
    include_granted_scopes: 'true'
  });
  if (!interactive) params.set('prompt', 'none');
  else if (chooseAccount || !email) params.set('prompt', 'select_account');
  if (email && !chooseAccount) params.set('login_hint', email);

  let responseUrl;
  try {
    responseUrl = await chrome.identity.launchWebAuthFlow({
      url: 'https://accounts.google.com/o/oauth2/v2/auth?' + params.toString(),
      interactive
    });
  } catch (e) {
    throw fail(interactive ? 'AUTH_CANCELLED' : 'AUTH_SILENT_FAILED', e && e.message);
  }

  const frag = new URLSearchParams(new URL(responseUrl).hash.slice(1));
  const err = frag.get('error');
  if (err) {
    if (err === 'access_denied') throw fail('AUTH_CANCELLED', err);
    throw fail(interactive ? 'AUTH_FAILED' : 'AUTH_SILENT_FAILED', err);
  }
  const access = frag.get('access_token');
  if (!access) throw fail('AUTH_FAILED', 'no token');
  const granted = (frag.get('scope') || '').split(' ');
  if (!granted.includes(SCOPE)) throw fail('SCOPE_DENIED');

  const expiresIn = Number(frag.get('expires_in') || 3600);
  const tok = { access, exp: Date.now() + expiresIn * 1000 };
  await chrome.storage.session.set({ tok });
  await applyHeaderRule(access);

  // שומרים את כתובת המייל של החשבון, כדי שחידוש ההרשאה יקרה בשקט ובאותו חשבון
  try {
    const r = await fetch(API + 'about?fields=user(emailAddress)', {
      headers: { Authorization: 'Bearer ' + access }
    });
    if (r.ok) {
      const j = await r.json();
      if (j.user && j.user.emailAddress) await chrome.storage.local.set({ email: j.user.emailAddress });
    }
  } catch (_) { /* לא קריטי */ }

  return access;
}

async function ensureToken({ interactive = false, force = false, chooseAccount = false } = {}) {
  if (!force && !chooseAccount) {
    const tok = await getStoredToken();
    if (tok && tok.exp - Date.now() > REFRESH_MARGIN_MS) {
      await applyHeaderRule(tok.access); // ליתר ביטחון, אם הדפדפן איפס את הכלל
      return tok.access;
    }
  }
  if (pendingAuth) return pendingAuth;
  pendingAuth = (async () => {
    if (!chooseAccount) {
      try {
        return await authFlow(false, false);
      } catch (e) {
        if (!interactive || e.code === 'NOT_CONFIGURED') throw e;
      }
    }
    return await authFlow(true, chooseAccount);
  })();
  try {
    return await pendingAuth;
  } finally {
    pendingAuth = null;
  }
}

async function signOut() {
  const tok = await getStoredToken();
  if (tok) {
    try {
      await fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(tok.access), { method: 'POST' });
    } catch (_) { /* לא קריטי */ }
  }
  await chrome.storage.session.remove('tok');
  await chrome.storage.local.remove('email');
  await applyHeaderRule(null);
}

// ---------- גישה לדרייב ----------

async function api(path, params, interactive, retried) {
  const token = await ensureToken({ interactive });
  const url = API + path + (params ? '?' + new URLSearchParams(params).toString() : '');
  let r;
  try {
    r = await fetch(url, { headers: { Authorization: 'Bearer ' + token } });
  } catch (e) {
    throw fail('NETWORK', e && e.message);
  }
  if (r.status === 401 && !retried) {
    await chrome.storage.session.remove('tok');
    return api(path, params, interactive, true);
  }
  if (!r.ok) {
    let reason = '';
    let message = '';
    try {
      const j = await r.json();
      message = (j.error && j.error.message) || '';
      reason = (j.error && j.error.errors && j.error.errors[0] && j.error.errors[0].reason) || '';
      if (!reason && j.error && Array.isArray(j.error.details)) {
        const d = j.error.details.find(x => x.reason);
        if (d) reason = d.reason;
      }
    } catch (_) { /* ignore */ }
    if (r.status === 404) throw fail('NOT_FOUND', message);
    if (r.status === 403 && /accessNotConfigured|SERVICE_DISABLED/i.test(reason + ' ' + message)) {
      throw fail('API_DISABLED', message);
    }
    if (r.status === 403) throw fail('FORBIDDEN', message);
    throw fail('HTTP_' + r.status, message);
  }
  return r.json();
}

const AUDIO_EXT = /\.(mp3|m4a|m4b|aac|wav|ogg|oga|opus|flac|weba|mpga)$/i;

function isAudio(mimeType, name) {
  return (mimeType || '').startsWith('audio/') || AUDIO_EXT.test(name || '');
}

const FOLDER_MIME = 'application/vnd.google-apps.folder';
const MAX_DEPTH = 8;        // עומק מקסימלי של תתי-תיקיות
const MAX_FOLDERS = 300;    // מספר תיקיות מקסימלי בסריקה אחת

// קורא את התוכן הישיר של תיקייה אחת: קובצי שמע ותתי-תיקיות
async function listChildren(folderId, driveId) {
  const params = {
    q: `'${folderId}' in parents and trashed = false`,
    fields: 'nextPageToken,files(id,name,mimeType,size,shortcutDetails)',
    pageSize: '1000',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true'
  };
  if (driveId) {
    params.corpora = 'drive';
    params.driveId = driveId;
  }
  const files = [];
  const folders = [];
  let pageToken = '';
  do {
    if (pageToken) params.pageToken = pageToken;
    const j = await api('files', params, true);
    for (const f of j.files || []) {
      if (f.mimeType === FOLDER_MIME) {
        folders.push({ id: f.id, name: f.name });
      } else if (f.mimeType === 'application/vnd.google-apps.shortcut') {
        const s = f.shortcutDetails || {};
        if (s.targetId && s.targetMimeType !== FOLDER_MIME && isAudio(s.targetMimeType, f.name)) {
          files.push({ id: s.targetId, name: f.name, mimeType: s.targetMimeType || '' });
        }
      } else if (isAudio(f.mimeType, f.name)) {
        files.push({ id: f.id, name: f.name, mimeType: f.mimeType, size: Number(f.size || 0) });
      }
    }
    pageToken = j.nextPageToken || '';
  } while (pageToken);
  return { files, folders };
}

async function listFolder(folderId, recursive) {
  let folder;
  if (folderId === 'root') {
    folder = { id: 'root', name: 'האחסון שלי' };
  } else {
    folder = await api('files/' + encodeURIComponent(folderId), {
      fields: 'id,name,driveId,mimeType',
      supportsAllDrives: 'true'
    }, true);
  }

  const files = [];
  let truncated = false;
  // תור של תיקיות לסריקה; path הוא המסלול היחסי לתיקייה שנבחרה
  const queue = [{ id: folder.id, path: [], depth: 0 }];
  const seen = new Set([folder.id]);
  let scanned = 0;

  while (queue.length) {
    // סורקים עד 4 תיקיות במקביל
    const batch = queue.splice(0, 4);
    const results = await Promise.all(batch.map(f => listChildren(f.id, folder.driveId)));
    results.forEach((r, i) => {
      const f = batch[i];
      scanned++;
      for (const file of r.files) files.push({ ...file, path: f.path.join(' / ') });
      if (!recursive) return;
      for (const sub of r.folders) {
        if (seen.has(sub.id)) continue;
        if (f.depth + 1 > MAX_DEPTH || seen.size >= MAX_FOLDERS) {
          truncated = true;
          continue;
        }
        seen.add(sub.id);
        queue.push({ id: sub.id, path: [...f.path, sub.name], depth: f.depth + 1 });
      }
    });
  }

  return { folder: { id: folder.id, name: folder.name }, files, truncated, scanned };
}

function safeFilename(name) {
  let n = String(name || 'audio')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/:*?"<>|~]/g, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '');
  if (!n) n = 'audio';
  if (n.length > 150) {
    const m = n.match(/(\.[A-Za-z0-9]{1,5})$/);
    const ext = m ? m[1] : '';
    n = n.slice(0, 150 - ext.length) + ext;
  }
  return n;
}

async function download(fileId, name) {
  const token = await ensureToken({ interactive: true });
  const url = API + 'files/' + encodeURIComponent(fileId) + '?alt=media&supportsAllDrives=true';
  const headers = [{ name: 'Authorization', value: 'Bearer ' + token }];
  try {
    await chrome.downloads.download({ url, filename: safeFilename(name), headers });
  } catch (e) {
    // אם שם הקובץ נדחה, מורידים בלי לקבוע שם
    await chrome.downloads.download({ url, headers });
  }
}

// ---------- הודעות מהעמוד ומדף ההגדרות ----------

const handlers = {
  async ensureToken(msg) {
    await ensureToken({ interactive: !!msg.interactive, force: !!msg.force, chooseAccount: !!msg.chooseAccount });
    return {};
  },
  async listFolder(msg) {
    return await listFolder(msg.folderId, !!msg.recursive);
  },
  async download(msg) {
    await download(msg.fileId, msg.name);
    return {};
  },
  async openOptions() {
    await chrome.runtime.openOptionsPage();
    return {};
  },
  async getStatus() {
    const { clientId, email } = await getSettings();
    const tok = await getStoredToken();
    return {
      configured: !!clientId,
      email,
      connected: !!(tok && tok.exp > Date.now()),
      redirectUrl: chrome.identity.getRedirectURL()
    };
  },
  async signOut() {
    await signOut();
    return {};
  }
};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const h = msg && handlers[msg.type];
  if (!h) return false;
  h(msg).then(
    r => sendResponse({ ok: true, ...r }),
    e => sendResponse({ ok: false, error: e.code || 'ERROR', message: e.message || String(e) })
  );
  return true;
});

// ---------- אייקון התוסף ----------

chrome.action.onClicked.addListener(async tab => {
  if (!tab || !tab.id || !/^https:\/\/drive\.google\.com\//.test(tab.url || '')) {
    const { clientId } = await getSettings();
    if (!clientId) chrome.runtime.openOptionsPage();
    else chrome.tabs.create({ url: 'https://drive.google.com/drive/my-drive' });
    return;
  }
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'actionClicked' });
  } catch (_) {
    // העמוד נפתח לפני שהתוסף הותקן - צריך לרענן אותו
    chrome.tabs.reload(tab.id);
  }
});

chrome.runtime.onInstalled.addListener(async details => {
  if (details.reason === 'install') {
    const { clientId } = await getSettings();
    if (!clientId) chrome.runtime.openOptionsPage();
  }
});
