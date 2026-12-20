// נגן תיקיות לדרייב - דף ההגדרות

const $ = id => document.getElementById(id);

function send(type, data = {}) {
  return new Promise(resolve => {
    chrome.runtime.sendMessage({ type, ...data }, r => {
      if (chrome.runtime.lastError) resolve({ ok: false, error: 'EXT', message: chrome.runtime.lastError.message });
      else resolve(r || { ok: false, error: 'EXT' });
    });
  });
}

function setMsg(el, text, kind = '') {
  el.textContent = text;
  el.className = 'msg' + (kind ? ' ' + kind : '');
}

const ERRORS = {
  NOT_CONFIGURED: 'קודם צריך לשמור Client ID בשלב 2.',
  AUTH_CANCELLED: 'ההתחברות בוטלה.',
  AUTH_FAILED: 'ההתחברות נכשלה. כדאי לבדוק שה-Client ID נכון ושהכתובת משלב 1 הודבקה בגוגל בדיוק.',
  SCOPE_DENIED: 'לא סומנה ההרשאה לצפייה בקובצי הדרייב. יש להתחבר שוב ולסמן אותה.',
  API_DISABLED: 'השירות Google Drive API לא הופעל בפרויקט (שלב 2 במדריך).'
};

async function refresh() {
  const s = await send('getStatus');
  if (!s.ok) {
    $('statusText').textContent = 'לא ניתן לקרוא את מצב התוסף.';
    return;
  }
  $('redirect').textContent = s.redirectUrl;
  const dot = $('dot');
  if (!s.configured) {
    dot.className = 'dot';
    $('statusText').textContent = 'עדיין לא הוגדר. יש לבצע את השלבים למטה.';
    $('guide').open = true;
  } else if (s.email) {
    dot.className = 'dot ok';
    $('statusText').textContent = 'מחובר לחשבון ' + s.email + '. אפשר לפתוח תיקייה בדרייב ולנגן.';
  } else {
    dot.className = 'dot warn';
    $('statusText').textContent = 'ה-Client ID נשמר. נשאר רק להתחבר לגוגל (שלב 3).';
  }
  $('disconnect').disabled = !s.email;
}

$('copy').addEventListener('click', async () => {
  const text = $('redirect').textContent;
  try {
    await navigator.clipboard.writeText(text);
    $('copy').textContent = 'הועתק ✓';
  } catch (_) {
    const r = document.createRange();
    r.selectNodeContents($('redirect'));
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
    $('copy').textContent = 'סומן - העתק עם Ctrl+C';
  }
  setTimeout(() => { $('copy').textContent = 'העתק'; }, 2500);
});

$('save').addEventListener('click', async () => {
  const v = $('clientId').value.trim();
  if (!v) {
    await chrome.storage.sync.remove('clientId');
    setMsg($('saveMsg'), 'ה-Client ID נמחק.');
  } else if (!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(v)) {
    setMsg($('saveMsg'), 'נראה שזה לא Client ID תקין. הוא אמור להסתיים ב-.apps.googleusercontent.com', 'error');
    return;
  } else {
    await chrome.storage.sync.set({ clientId: v });
    setMsg($('saveMsg'), 'נשמר ✓', 'ok');
  }
  refresh();
});

$('connect').addEventListener('click', async () => {
  $('connect').disabled = true;
  setMsg($('connectMsg'), 'פותח חלון התחברות של גוגל…');
  const r = await send('ensureToken', { interactive: true, chooseAccount: true });
  $('connect').disabled = false;
  if (r.ok) setMsg($('connectMsg'), 'התחברת בהצלחה ✓', 'ok');
  else setMsg($('connectMsg'), ERRORS[r.error] || ('ההתחברות נכשלה: ' + (r.message || r.error)), 'error');
  refresh();
});

$('disconnect').addEventListener('click', async () => {
  await send('signOut');
  setMsg($('connectMsg'), 'התנתקת.');
  refresh();
});

chrome.storage.sync.get('clientId', ({ clientId }) => {
  if (clientId) $('clientId').value = clientId;
});

refresh();
