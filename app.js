'use strict';
/* Günüm — kişisel hava durumu + takvim + notlar + hatırlatıcılar.
   Tüm veriler sadece bu cihazda (localStorage) tutulur. */

// ---------- Yardımcılar ----------
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseYmd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const todayStr = () => ymd(new Date());

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const DAYS = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
const DOW_SHORT = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];
const TAGS = {
  kisisel: { label: 'Kişisel', color: '#10b981' },
  is: { label: 'İş', color: '#3b82f6' },
  alisveris: { label: 'Alışveriş', color: '#f59e0b' },
  saglik: { label: 'Sağlık', color: '#ef4444' },
  diger: { label: 'Diğer', color: '#8b5cf6' },
};
const REPEAT_LABEL = { daily: 'Her gün', weekdays: 'Hafta içi', weekly: 'Her hafta' };
const longDate = d => `${d.getDate()} ${MONTHS[d.getMonth()]} ${DAYS[d.getDay()]}`;

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 2400);
}

// ---------- Depolama ----------
const store = {
  get(k, def) { try { const v = localStorage.getItem('gunum.' + k); return v ? JSON.parse(v) : def; } catch { return def; } },
  set(k, v) { localStorage.setItem('gunum.' + k, JSON.stringify(v)); },
};
let places = store.get('places', []);          // [{id, name, detail, lat, lon}]
let notes = store.get('notes', []);            // [{id, text, date, time, tag, repeat, place, remind, done:[dates]}]
let weatherCache = store.get('weather', {});   // placeId -> {at, data}
const savePlaces = () => store.set('places', places);
const saveNotes = () => store.set('notes', notes);

// ---------- Hava durumu ----------
function wx(code) {
  if (code === 0) return ['☀️', 'Açık'];
  if (code <= 2) return ['🌤️', 'Az bulutlu'];
  if (code === 3) return ['☁️', 'Kapalı'];
  if (code === 45 || code === 48) return ['🌫️', 'Sisli'];
  if (code >= 51 && code <= 57) return ['🌦️', 'Çiseleme'];
  if (code >= 61 && code <= 67) return ['🌧️', 'Yağmurlu'];
  if (code >= 71 && code <= 77) return ['❄️', 'Karlı'];
  if (code >= 80 && code <= 82) return ['🌧️', 'Sağanak'];
  if (code >= 85 && code <= 86) return ['🌨️', 'Kar sağanağı'];
  if (code >= 95) return ['⛈️', 'Gök gürültülü'];
  return ['🌡️', '—'];
}
const isSnow = c => (c >= 71 && c <= 77) || c === 85 || c === 86;

async function fetchWeather(p, force = false) {
  const c = weatherCache[p.id];
  if (!force && c && Date.now() - c.at < 30 * 60 * 1000) return c.data;
  const url = 'https://api.open-meteo.com/v1/forecast'
    + `?latitude=${p.lat}&longitude=${p.lon}`
    + '&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m'
    + '&hourly=temperature_2m,precipitation_probability,weather_code'
    + '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max'
    + '&timezone=auto&forecast_days=7';
  try {
    const r = await fetch(url);
    if (!r.ok) throw new Error(r.status);
    const data = await r.json();
    weatherCache[p.id] = { at: Date.now(), data };
    store.set('weather', weatherCache);
    return data;
  } catch {
    return c ? { ...c.data, _stale: c.at } : null;
  }
}

// O yer için bugünün kalanına bakıp kısa, insan dilinde bir öneri üretir.
function summarize(d) {
  const today = d.daily.time[0];
  const nowH = d.current.time.slice(0, 13);
  const hrs = d.hourly.time
    .map((t, i) => ({ t, p: d.hourly.precipitation_probability[i] ?? 0, c: d.hourly.weather_code[i] }))
    .filter(h => h.t.startsWith(today) && h.t.slice(0, 13) >= nowH);
  const tips = [];
  const wet = hrs.find(h => h.p >= 50);
  if (wet) {
    const what = isSnow(wet.c) ? 'kar' : 'yağmur';
    tips.push(wet.t.slice(0, 13) === nowH
      ? `Şu an ${what} olasılığı yüksek${what === 'yağmur' ? ', şemsiye al' : ''}`
      : `${wet.t.slice(11, 16)} civarı ${what} bekleniyor${what === 'yağmur' ? ', şemsiye al' : ''}`);
  } else if (hrs.length) {
    tips.push('Bugün yağış beklenmiyor');
  }
  const max = d.daily.temperature_2m_max[0], min = d.daily.temperature_2m_min[0];
  if (max >= 30) tips.push('çok sıcak, bol su iç');
  else if (min <= 3) tips.push('soğuk, sıkı giyin');
  else if (max - min >= 10) tips.push('sıcaklık gün içinde çok değişiyor, katmanlı giyin');
  if (d.current.wind_speed_10m >= 30) tips.push('rüzgârlı');
  const s = tips.join(' · ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// Bir notun tarih/saatindeki hava (7 günlük tahmin içindeyse).
function weatherAt(d, date, time) {
  if (!d || !time) return null;
  const i = d.hourly.time.indexOf(`${date}T${time.slice(0, 2)}:00`);
  if (i < 0) return null;
  return { code: d.hourly.weather_code[i], temp: d.hourly.temperature_2m[i], p: d.hourly.precipitation_probability[i] ?? 0 };
}
const cachedWeather = placeId => weatherCache[placeId]?.data || null;

function weatherCardHTML(p, d) {
  if (!d) return `<div class="card"><div class="wx-name">${esc(p.name)}</div><p class="empty">Hava durumu alınamadı. İnternet bağlantını kontrol et.</p></div>`;
  const [emoji, desc] = wx(d.current.weather_code);
  const nowH = d.current.time.slice(0, 13);
  const start = Math.max(0, d.hourly.time.findIndex(t => t.slice(0, 13) >= nowH));
  const hours = d.hourly.time.slice(start, start + 12).map((t, k) => {
    const i = start + k;
    const pr = d.hourly.precipitation_probability[i] ?? 0;
    return `<div class="hour">${k === 0 ? 'Şimdi' : t.slice(11, 13)}<b>${wx(d.hourly.weather_code[i])[0]}</b>${Math.round(d.hourly.temperature_2m[i])}°<div class="rain">${pr >= 20 ? pr + '%' : ''}</div></div>`;
  }).join('');
  const days = [0, 1, 2].map(i => {
    const label = i === 0 ? 'Bugün' : i === 1 ? 'Yarın' : DAYS[parseYmd(d.daily.time[i]).getDay()];
    const pr = d.daily.precipitation_probability_max[i] ?? 0;
    return `<div><div class="muted">${label}</div>${wx(d.daily.weather_code[i])[0]} ${Math.round(d.daily.temperature_2m_max[i])}° / ${Math.round(d.daily.temperature_2m_min[i])}°${pr >= 30 ? `<div class="muted">☔ ${pr}%</div>` : ''}</div>`;
  }).join('');
  const stale = d._stale ? `<div class="stale">Çevrimdışı — son güncelleme ${new Date(d._stale).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}</div>` : '';
  return `<div class="card">
    <div class="wx-top">
      <div class="wx-emoji">${emoji}</div>
      <div><div class="wx-name">${esc(p.name)}</div><div class="wx-temp">${Math.round(d.current.temperature_2m)}°</div></div>
      <div class="wx-right">${desc}<br>Hissedilen ${Math.round(d.current.apparent_temperature)}°<br>En yüksek ${Math.round(d.daily.temperature_2m_max[0])}° · En düşük ${Math.round(d.daily.temperature_2m_min[0])}°</div>
    </div>
    <p class="wx-tip">${esc(summarize(d))}</p>
    <div class="hours">${hours}</div>
    <div class="days">${days}</div>${stale}
  </div>`;
}

// ---------- Notlar ----------
function occursOn(n, date) {
  if (!n.repeat) return n.date === date;
  if (date < n.date) return false;
  const day = parseYmd(date).getDay();
  if (n.repeat === 'daily') return true;
  if (n.repeat === 'weekdays') return day >= 1 && day <= 5;
  if (n.repeat === 'weekly') return day === parseYmd(n.date).getDay();
  return false;
}
const notesOn = date => notes.filter(n => occursOn(n, date))
  .sort((a, b) => (a.time || '99') < (b.time || '99') ? -1 : (a.time || '99') > (b.time || '99') ? 1 : 0);
const isDone = (n, date) => (n.done || []).includes(date);

function noteHTML(n, date) {
  const tag = TAGS[n.tag] || TAGS.diger;
  const meta = [`<span><span class="tag-dot" style="background:${tag.color}"></span>${tag.label}</span>`];
  if (n.time) meta.push(`<span>🕒 ${n.time}</span>`);
  if (n.remind && n.time) meta.push('<span>🔔</span>');
  if (n.repeat) meta.push(`<span>🔁 ${REPEAT_LABEL[n.repeat]}</span>`);
  const p = places.find(x => x.id === n.place);
  if (p) {
    const w = weatherAt(cachedWeather(p.id), date, n.time);
    meta.push(`<span>📍 ${esc(p.name)}${w ? ` · ${wx(w.code)[0]} ${Math.round(w.temp)}°${w.p >= 30 ? ` ☔ ${w.p}%` : ''}` : ''}</span>`);
  }
  return `<div class="note ${isDone(n, date) ? 'done' : ''}" data-id="${n.id}" data-date="${date}">
    <input type="checkbox" ${isDone(n, date) ? 'checked' : ''} aria-label="Tamamlandı">
    <div class="body"><div class="text">${esc(n.text)}</div><div class="meta">${meta.join('')}</div></div>
  </div>`;
}

function bindNoteList(root) {
  root.querySelectorAll('.note').forEach(el => {
    const n = notes.find(x => x.id === el.dataset.id);
    const date = el.dataset.date;
    el.querySelector('input').addEventListener('click', e => {
      e.stopPropagation();
      n.done = n.done || [];
      n.done = e.target.checked ? [...n.done, date] : n.done.filter(x => x !== date);
      saveNotes();
      render();
    });
    el.addEventListener('click', () => openNote(n, date));
  });
}

// ---------- Not penceresi ----------
const dlg = $('#note-dialog');
const form = $('#note-form');
let editing = null;

form.tag.innerHTML = Object.entries(TAGS).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('');

function fillPlaceSelect() {
  form.place.innerHTML = '<option value="">—</option>' + places.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
}

function updateNoteWeatherHint() {
  const p = places.find(x => x.id === form.place.value);
  const w = p && weatherAt(cachedWeather(p.id), form.date.value, form.time.value);
  $('#note-weather').textContent = w
    ? `O saatte ${p.name}: ${wx(w.code)[0]} ${wx(w.code)[1]}, ${Math.round(w.temp)}°${w.p >= 30 ? `, yağış olasılığı %${w.p}` : ''}`
    : '';
  $('#note-ics').disabled = !form.time.value;
}
['change', 'input'].forEach(ev => form.addEventListener(ev, updateNoteWeatherHint));

function openNote(n, date) {
  editing = n || null;
  fillPlaceSelect();
  $('#note-dialog-title').textContent = n ? 'Notu düzenle' : 'Yeni not';
  form.text.value = n?.text || '';
  form.date.value = n?.date || date || todayStr();
  form.time.value = n?.time || '';
  form.tag.value = n?.tag || 'kisisel';
  form.repeat.value = n?.repeat || '';
  form.place.value = n?.place || '';
  form.remind.checked = !!n?.remind;
  $('#note-delete').style.visibility = n ? 'visible' : 'hidden';
  updateNoteWeatherHint();
  dlg.showModal();
}

function readForm() {
  return {
    text: form.text.value.trim(),
    date: form.date.value,
    time: form.time.value,
    tag: form.tag.value,
    repeat: form.repeat.value,
    place: form.place.value,
    remind: form.remind.checked && !!form.time.value,
  };
}

form.addEventListener('submit', e => {
  const v = readForm();
  if (!v.text || !v.date) { e.preventDefault(); return; }
  if (form.remind.checked && !v.time) { e.preventDefault(); toast('Hatırlatıcı için saat seç'); return; }
  if (editing) Object.assign(editing, v);
  else notes.push({ id: uid(), done: [], ...v });
  saveNotes();
  render();
  if (v.remind) toast('Kaydedildi. Bildirim için “iPhone Takvimine ekle”ye dokun.');
});
$('#note-cancel').addEventListener('click', () => dlg.close());
$('#note-delete').addEventListener('click', () => {
  if (!editing || !confirm('Bu not silinsin mi?')) return;
  notes = notes.filter(n => n !== editing);
  saveNotes();
  dlg.close();
  render();
});
$('#note-ics').addEventListener('click', () => {
  const v = readForm();
  if (!v.text || !v.time) { toast('Takvime eklemek için not ve saat gerekli'); return; }
  const n = editing ? Object.assign(editing, v) : { id: uid(), done: [], ...v };
  if (!editing) { notes.push(n); editing = n; }
  n.remind = true;
  saveNotes();
  render();
  downloadFile('hatirlatici.ics', buildICS([n]), 'text/calendar');
});

// ---------- iPhone Takvimi (.ics) ----------
const icsEsc = s => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
function buildICS(list) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Gunum//TR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  for (const n of list) {
    const [title, ...rest] = n.text.split('\n');
    L.push('BEGIN:VEVENT', `UID:${n.id}@gunum`, `DTSTAMP:${stamp}`,
      `DTSTART:${n.date.replace(/-/g, '')}T${n.time.replace(':', '')}00`, 'DURATION:PT15M',
      `SUMMARY:${icsEsc(title)}`);
    if (rest.length) L.push(`DESCRIPTION:${icsEsc(rest.join('\n'))}`);
    if (n.repeat === 'daily') L.push('RRULE:FREQ=DAILY');
    if (n.repeat === 'weekdays') L.push('RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR');
    if (n.repeat === 'weekly') L.push('RRULE:FREQ=WEEKLY');
    L.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEsc(title)}`, 'TRIGGER:-PT0M', 'END:VALARM', 'END:VEVENT');
  }
  L.push('END:VCALENDAR');
  return L.join('\r\n');
}

function downloadFile(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// ---------- Görünümler ----------
let currentView = 'today';
let calMonth = new Date(); calMonth.setDate(1);
let selDate = todayStr();

function setView(v) {
  currentView = v;
  document.querySelectorAll('.view').forEach(s => s.classList.toggle('active', s.id === 'view-' + v));
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('active', b.dataset.view === v));
  render();
  window.scrollTo(0, 0);
}
document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => setView(b.dataset.view)));

function render() {
  const titles = { today: 'Bugün', calendar: 'Takvim', places: 'Yerlerim', settings: 'Ayarlar' };
  $('#title').textContent = titles[currentView];
  $('#subtitle').textContent = currentView === 'today' ? longDate(new Date()) : '';
  ({ today: renderToday, calendar: renderCalendar, places: renderPlaces, settings: renderSettings })[currentView]();
}

function renderToday() {
  const v = $('#view-today');
  const t = todayStr(), tm = ymd(addDays(new Date(), 1));
  const todays = notesOn(t), tomorrows = notesOn(tm);
  v.innerHTML = `
    <div id="wx-list">${places.length
      ? places.map(p => `<div data-wx="${p.id}">${cachedWeather(p.id) ? weatherCardHTML(p, cachedWeather(p.id)) : `<div class="card"><div class="wx-name">${esc(p.name)}</div><p class="empty">Yükleniyor…</p></div>`}</div>`).join('')
      : `<div class="card empty">Hava durumunu görmek için sık gittiğin yerleri ekle.<br><br><button class="primary" id="go-places">📍 Yer ekle</button></div>`}</div>
    <div class="section-head"><h3 class="section">Bugünkü notlar</h3></div>
    <div class="card" id="today-notes">${todays.length ? todays.map(n => noteHTML(n, t)).join('') : '<div class="empty">Bugün için not yok.</div>'}</div>
    ${tomorrows.length ? `<h3 class="section">Yarın</h3><div class="card" id="tomorrow-notes">${tomorrows.map(n => noteHTML(n, tm)).join('')}</div>` : ''}
    <button class="fab" id="add-today" aria-label="Not ekle">+</button>`;
  $('#go-places')?.addEventListener('click', () => setView('places'));
  $('#add-today').addEventListener('click', () => openNote(null, t));
  bindNoteList(v);
  // Hava durumunu arka planda tazele
  places.forEach(async p => {
    const d = await fetchWeather(p);
    const slot = v.querySelector(`[data-wx="${p.id}"]`);
    if (slot && currentView === 'today') slot.innerHTML = weatherCardHTML(p, d);
  });
}

function renderCalendar() {
  const v = $('#view-calendar');
  const y = calMonth.getFullYear(), m = calMonth.getMonth();
  const first = new Date(y, m, 1);
  const offset = (first.getDay() + 6) % 7; // Pazartesi başlangıç
  const start = addDays(first, -offset);
  const t = todayStr();
  let cells = DOW_SHORT.map(d => `<div class="dow">${d}</div>`).join('');
  for (let i = 0; i < 42; i++) {
    const d = addDays(start, i), ds = ymd(d);
    if (i >= 35 && d.getMonth() !== m) break;
    const ns = notesOn(ds).slice(0, 3);
    const dots = ns.map(n => `<i style="background:${(TAGS[n.tag] || TAGS.diger).color}"></i>`).join('');
    cells += `<button class="cal-day ${d.getMonth() !== m ? 'other' : ''} ${ds === t ? 'today' : ''} ${ds === selDate ? 'sel' : ''}" data-date="${ds}">${d.getDate()}<span class="dots">${dots}</span></button>`;
  }
  const sel = parseYmd(selDate), list = notesOn(selDate);
  v.innerHTML = `
    <div class="card">
      <div class="cal-head">
        <button class="icon" id="cal-prev" aria-label="Önceki ay">‹</button>
        <h2>${MONTHS[m]} ${y}</h2>
        <button class="icon" id="cal-next" aria-label="Sonraki ay">›</button>
      </div>
      <div class="cal-grid">${cells}</div>
      <button class="ghost full" id="cal-today">Bugüne git</button>
    </div>
    <h3 class="section">${longDate(sel)}</h3>
    <div class="card">${list.length ? list.map(n => noteHTML(n, selDate)).join('') : '<div class="empty">Bu gün için not yok.</div>'}</div>
    <button class="fab" id="add-cal" aria-label="Not ekle">+</button>`;
  $('#cal-prev').addEventListener('click', () => { calMonth = new Date(y, m - 1, 1); render(); });
  $('#cal-next').addEventListener('click', () => { calMonth = new Date(y, m + 1, 1); render(); });
  $('#cal-today').addEventListener('click', () => { calMonth = new Date(); calMonth.setDate(1); selDate = todayStr(); render(); });
  v.querySelectorAll('.cal-day').forEach(b => b.addEventListener('click', () => {
    selDate = b.dataset.date;
    const d = parseYmd(selDate);
    if (d.getMonth() !== m) calMonth = new Date(d.getFullYear(), d.getMonth(), 1);
    render();
  }));
  $('#add-cal').addEventListener('click', () => openNote(null, selDate));
  bindNoteList(v);
}

function renderPlaces() {
  const v = $('#view-places');
  v.innerHTML = `
    <div class="card">
      <form class="search" id="place-search">
        <input type="search" name="q" placeholder="Şehir veya semt ara (örn. Kadıköy)" autocomplete="off">
        <button class="primary" type="submit">Ara</button>
      </form>
      <div id="place-results"></div>
      <button class="ghost full" id="place-here">📍 Şu anki konumumu ekle</button>
    </div>
    <h3 class="section">Kayıtlı yerler</h3>
    <div class="card">${places.length ? places.map((p, i) => `
      <div class="list-item" data-id="${p.id}">
        <div class="grow"><b>${esc(p.name)}</b><small>${esc(p.detail || '')}</small></div>
        <button class="icon" data-act="up" ${i === 0 ? 'disabled' : ''} aria-label="Yukarı taşı">↑</button>
        <button class="icon" data-act="rename" aria-label="Yeniden adlandır">✏️</button>
        <button class="icon" data-act="del" aria-label="Sil">🗑️</button>
      </div>`).join('') : '<div class="empty">Henüz yer eklemedin. Örneğin “Ev”, “İş”, “Spor salonu”.</div>'}</div>`;

  $('#place-search').addEventListener('submit', async e => {
    e.preventDefault();
    const q = e.target.q.value.trim();
    const out = $('#place-results');
    if (!q) return;
    out.innerHTML = '<p class="empty">Aranıyor…</p>';
    try {
      const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=8&language=tr&format=json`);
      const j = await r.json();
      const res = j.results || [];
      out.innerHTML = res.length ? res.map((x, i) => `
        <div class="list-item"><div class="grow"><b>${esc(x.name)}</b><small>${esc([x.admin2, x.admin1, x.country].filter(Boolean).join(', '))}</small></div>
        <button data-i="${i}">Ekle</button></div>`).join('') : '<p class="empty">Sonuç bulunamadı.</p>';
      out.querySelectorAll('button[data-i]').forEach(b => b.addEventListener('click', () => {
        const x = res[+b.dataset.i];
        const name = prompt('Bu yere bir isim ver (örn. Ev, İş):', x.name);
        if (name === null) return;
        addPlace(name.trim() || x.name, [x.name, x.admin1, x.country].filter(Boolean).join(', '), x.latitude, x.longitude);
      }));
    } catch {
      out.innerHTML = '<p class="empty">Arama yapılamadı. İnternet bağlantını kontrol et.</p>';
    }
  });

  $('#place-here').addEventListener('click', () => {
    if (!navigator.geolocation) { toast('Bu cihazda konum desteklenmiyor'); return; }
    toast('Konum alınıyor…');
    navigator.geolocation.getCurrentPosition(pos => {
      const name = prompt('Bu konuma bir isim ver:', 'Konumum');
      if (name === null) return;
      addPlace(name.trim() || 'Konumum', 'Kendi konumun', +pos.coords.latitude.toFixed(4), +pos.coords.longitude.toFixed(4));
    }, () => toast('Konum izni verilmedi'), { enableHighAccuracy: false, timeout: 15000 });
  });

  v.querySelectorAll('.list-item[data-id]').forEach(row => {
    const p = places.find(x => x.id === row.dataset.id);
    row.querySelectorAll('button[data-act]').forEach(b => b.addEventListener('click', () => {
      const i = places.indexOf(p);
      if (b.dataset.act === 'up' && i > 0) [places[i - 1], places[i]] = [places[i], places[i - 1]];
      if (b.dataset.act === 'rename') { const n = prompt('Yeni isim:', p.name); if (n && n.trim()) p.name = n.trim(); }
      if (b.dataset.act === 'del') {
        if (!confirm(`“${p.name}” silinsin mi?`)) return;
        places.splice(i, 1);
        delete weatherCache[p.id];
        store.set('weather', weatherCache);
      }
      savePlaces();
      render();
    }));
  });
}

function addPlace(name, detail, lat, lon) {
  const p = { id: uid(), name, detail, lat, lon };
  places.push(p);
  savePlaces();
  toast(`${name} eklendi`);
  render();
  fetchWeather(p, true);
}

function renderSettings() {
  const v = $('#view-settings');
  const upcoming = notes.filter(n => n.remind && n.time && (n.repeat || n.date >= todayStr()));
  v.innerHTML = `<div class="settings">
    <h3 class="section">Hatırlatıcılar</h3>
    <div class="card">
      <b>${upcoming.length} aktif hatırlatıcı</b>
      <p>Bildirimleri iPhone'un kendi Takvim uygulaması gönderir. Bir notu kaydederken “iPhone Takvimine ekle”ye dokunabilir ya da hepsini birden ekleyebilirsin.</p>
      <button class="primary full" id="ics-all" ${upcoming.length ? '' : 'disabled'}>📲 Hepsini iPhone Takvimine ekle</button>
    </div>
    <h3 class="section">Yedekleme</h3>
    <div class="card">
      <p>Verilerin sadece bu telefonda duruyor. Ara sıra yedek almanı öneririm.</p>
      <button class="full" id="backup">⬇️ Yedek indir</button>
      <button class="ghost full" id="restore">⬆️ Yedekten geri yükle</button>
      <input type="file" id="restore-file" accept="application/json,.json" hidden>
    </div>
    <h3 class="section">Ana ekrana ekleme</h3>
    <div class="card">
      <ol><li>Bu sayfayı iPhone'da <b>Safari</b> ile aç.</li><li>Alttaki <b>Paylaş</b> düğmesine dokun.</li><li><b>Ana Ekrana Ekle</b>'yi seç.</li></ol>
    </div>
    <h3 class="section">Tehlikeli bölge</h3>
    <div class="card"><button class="danger full" id="wipe">Tüm verileri sil</button></div>
  </div>`;
  $('#ics-all')?.addEventListener('click', () => downloadFile('hatirlaticilar.ics', buildICS(upcoming), 'text/calendar'));
  $('#backup').addEventListener('click', () => downloadFile(`gunum-yedek-${todayStr()}.json`,
    JSON.stringify({ app: 'gunum', version: 1, places, notes }, null, 2), 'application/json'));
  $('#restore').addEventListener('click', () => $('#restore-file').click());
  $('#restore-file').addEventListener('change', async e => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const j = JSON.parse(await f.text());
      if (j.app !== 'gunum' || !Array.isArray(j.places) || !Array.isArray(j.notes)) throw new Error();
      if (!confirm(`${j.places.length} yer ve ${j.notes.length} not yüklenecek. Mevcut veriler değiştirilecek. Devam?`)) return;
      places = j.places; notes = j.notes; weatherCache = {};
      savePlaces(); saveNotes(); store.set('weather', weatherCache);
      toast('Yedek geri yüklendi');
      render();
    } catch { toast('Bu dosya geçerli bir Günüm yedeği değil'); }
  });
  $('#wipe').addEventListener('click', () => {
    if (!confirm('Tüm yerler ve notlar kalıcı olarak silinecek. Emin misin?')) return;
    places = []; notes = []; weatherCache = {};
    savePlaces(); saveNotes(); store.set('weather', weatherCache);
    toast('Tüm veriler silindi');
    render();
  });
}

// ---------- Başlat ----------
render();
document.addEventListener('visibilitychange', () => { if (!document.hidden && currentView === 'today') render(); });
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
