const DEFAULT_FIREBASE_URL = 'https://samraf-davomat-default-rtdb.firebaseio.com';
const STORAGE_KEY = 'samraf_davomat_state_v1';
const SESSION_KEY = 'samraf_davomat_session_v1';

const defaultState = {
    firebaseUrl: DEFAULT_FIREBASE_URL,
    credentials: {
        admin: { login: 'admin', pass: '777', name: 'Boshliq' },
        prorab: { login: 'prorab', pass: '555', name: 'Prorab' }
    },
    workLocation: {
        lat: 39.6542,
        lng: 66.9597,
        radius: 250
    },
    workers: [
        {
            id: 1,
            name: 'Jasur',
            login: 'jasur',
            pass: '111',
            salaryHistory: [{ effectiveDate: '2020-01-01', monthlySalary: 3900000 }],
            lastGps: null
        }
    ],
    attendance: {},
    manualAttendanceHistory: [],
    dailyPlans: {},
    announcements: [],
    orders: [],
    stockItems: [],
    financeLogs: [],
    requests: [],
    adminNotifications: [],
    messages: []
};

let appState = loadState();
let currentUser = null;
let viewYear = new Date().getFullYear();
let viewMonth = new Date().getMonth();
let selectedDate = todayStr();
let adminChatMode = 'group';
let workerChatMode = 'group';
let leafletMap = null;
let workMarker = null;
let workCircle = null;
let orderMapLayers = [];
let newOrderMiniMap = null;
let newOrderMarker = null;
let editOrderMiniMap = null;
let editOrderMarker = null;
let mediaRecorder = null;
let audioChunks = [];
let isRecording = false;
let isSyncing = false;
let initialSyncDone = false;
let lastSavedAt = 0;
let lastNotifCount = (appState.adminNotifications || []).length;
let lastChatCount = (appState.messages || []).length;
let activeReplyTarget = { admin: null, worker: null };
let pendingChatMedia = { admin: null, worker: null };
let pendingWorkProof = null;
let currentWorkerTab = 'hisob';

function ensureStateDefaults(obj) {
    if (!obj || typeof obj !== 'object') return JSON.parse(JSON.stringify(defaultState));
    if (!obj.credentials || typeof obj.credentials !== 'object') {
        obj.credentials = JSON.parse(JSON.stringify(defaultState.credentials));
    }
    if (!obj.credentials.admin) obj.credentials.admin = { ...defaultState.credentials.admin };
    if (!obj.credentials.prorab) obj.credentials.prorab = { ...defaultState.credentials.prorab };
    if (!obj.workLocation) obj.workLocation = { ...defaultState.workLocation };
    if (!Array.isArray(obj.workers)) obj.workers = [];
    if (!obj.attendance || typeof obj.attendance !== 'object') obj.attendance = {};
    if (!Array.isArray(obj.manualAttendanceHistory)) obj.manualAttendanceHistory = [];
    if (!obj.dailyPlans || typeof obj.dailyPlans !== 'object') obj.dailyPlans = {};
    if (!Array.isArray(obj.announcements)) obj.announcements = [];
    if (!Array.isArray(obj.orders)) obj.orders = [];
    if (!Array.isArray(obj.stockItems)) obj.stockItems = [];
    if (!Array.isArray(obj.financeLogs)) obj.financeLogs = [];
    if (!Array.isArray(obj.requests)) obj.requests = [];
    if (!Array.isArray(obj.adminNotifications)) obj.adminNotifications = [];
    if (!Array.isArray(obj.messages)) obj.messages = [];
    obj.firebaseUrl = (obj.firebaseUrl && obj.firebaseUrl.startsWith('http')) ? obj.firebaseUrl : DEFAULT_FIREBASE_URL;
    return obj;
}

function loadState() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return JSON.parse(JSON.stringify(defaultState));
        return ensureStateDefaults(JSON.parse(raw));
    } catch (e) {
        return JSON.parse(JSON.stringify(defaultState));
    }
}

function updateSyncBadge(text, ok = true) {
    const badge = document.getElementById('syncStatusBadge');
    if (!badge) return;
    badge.textContent = text;
    badge.className = ok
        ? 'text-[10px] px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 border border-emerald-400/25'
        : 'text-[10px] px-1.5 py-0.5 rounded-md bg-amber-500/15 text-amber-300 border border-amber-400/25';
}

function saveState(skipCloud = false) {
    appState = ensureStateDefaults(appState);
    lastSavedAt = Date.now();
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(appState)); } catch (e) {}
    if (!skipCloud && appState.firebaseUrl) {
        pushStateToFirebase(true);
    }
}

async function pushStateToFirebase(force = false) {
    if (!appState.firebaseUrl || isSyncing) return false;
    if (!initialSyncDone && !force) return false;
    const baseUrl = appState.firebaseUrl.replace(/\/+$/, '');
    try {
        isSyncing = true;
        updateSyncBadge('↻ Saqlanmoqda...', true);
        const payload = { ...appState, _updatedAt: Date.now() };
        const res = await fetch(`${baseUrl}/samrafData.json`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        if (res.ok) {
            initialSyncDone = true;
            updateSyncBadge('● Online', true);
            return true;
        } else {
            updateSyncBadge('● Lokal', false);
            return false;
        }
    } catch (e) {
        updateSyncBadge('● Offline', false);
        return false;
    } finally {
        isSyncing = false;
    }
}

async function pullStateFromFirebase(rerender = false, forcePull = false) {
    if (!appState.firebaseUrl || isSyncing) return false;
    if (!forcePull && Date.now() - lastSavedAt < 4500) return false;
    const baseUrl = appState.firebaseUrl.replace(/\/+$/, '');
    try {
        const res = await fetch(`${baseUrl}/samrafData.json?t=${Date.now()}`, { cache: 'no-store' });
        if (!res.ok) {
            updateSyncBadge('● Lokal', false);
            return false;
        }
        const remote = await res.json();
        if (remote && typeof remote === 'object') {
            const prevNotifs = (appState.adminNotifications || []).length;
            const prevMsgs = (appState.messages || []).length;
            appState = ensureStateDefaults(remote);
            initialSyncDone = true;
            try { localStorage.setItem(STORAGE_KEY, JSON.stringify(appState)); } catch (e) {}
            updateSyncBadge('● Online', true);

            if ((appState.adminNotifications || []).length > prevNotifs || (appState.messages || []).length > prevMsgs) {
                playSmsNotificationSound();
            }

            if (rerender && currentUser) {
                if (currentUser.role === 'admin' || currentUser.role === 'prorab') {
                    renderAdminAll(true);
                } else if (currentUser.role === 'worker') {
                    const updatedW = appState.workers.find(w => w.id === currentUser.id);
                    if (updatedW) currentUser = { role: 'worker', ...updatedW };
                    renderWorkerAll();
                }
            }
            return true;
        } else {
            initialSyncDone = true;
            await pushStateToFirebase(true);
            return true;
        }
    } catch (e) {
        updateSyncBadge('● Offline', false);
        return false;
    }
}

function playSmsNotificationSound() {
    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const now = ctx.currentTime;
        const notes = [880, 1174.66];
        notes.forEach((freq, idx) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(freq, now + idx * 0.14);
            gain.gain.setValueAtTime(0.001, now + idx * 0.14);
            gain.gain.exponentialRampToValueAtTime(0.28, now + idx * 0.14 + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.14 + 0.22);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(now + idx * 0.14);
            osc.stop(now + idx * 0.14 + 0.24);
        });
        if (navigator.vibrate) navigator.vibrate([180, 90, 220]);
    } catch (e) {}
}

function showToast(msg) {
    const box = document.getElementById('toastBox');
    box.textContent = msg;
    box.classList.remove('hidden');
    clearTimeout(window._toastTimer);
    window._toastTimer = setTimeout(() => box.classList.add('hidden'), 3200);
}

function formatMoney(num) {
    return Math.round(num || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + " so'm";
}

function todayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function nowTimeStr() {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function timeToMinutes(hhmm) {
    if (!hhmm || !hhmm.includes(':')) return null;
    const [h, m] = hhmm.split(':').map(Number);
    return h * 60 + m;
}

function formatDurationClock(totalSec) {
    const sec = Math.max(0, Math.floor(totalSec));
    const h = String(Math.floor(sec / 3600)).padStart(2, '0');
    const m = String(Math.floor((sec % 3600) / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${h}:${m}:${s}`;
}

function getRecordSegments(rec) {
    if (!rec) return [];
    if (Array.isArray(rec.sessions) && rec.sessions.length > 0) return rec.sessions;
    if (rec.checkIn) return [{ checkIn: rec.checkIn, checkOut: rec.checkOut || null }];
    return [];
}

function calculateTotalHoursFromSegments(segments) {
    let totalMins = 0;
    (segments || []).forEach(seg => {
        if (seg.checkIn && seg.checkOut) {
            const inM = timeToMinutes(seg.checkIn);
            const outM = timeToMinutes(seg.checkOut);
            if (inM !== null && outM !== null && outM >= inM) {
                totalMins += (outM - inM);
            }
        }
    });
    return +(totalMins / 60).toFixed(2);
}

function rateFromTotalHours(hours) {
    if (!hours || hours < 2) return 0;
    if (hours <= 5.5) return 0.5;
    if (hours <= 10.5) return 1;
    if (hours <= 12.5) return 1.25;
    return 1.5;
}

function getWorkingDaysInMonth(year, month) {
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    let count = 0;
    for (let d = 1; d <= daysInMonth; d++) {
        if (new Date(year, month, d).getDay() !== 0) count++;
    }
    return count;
}

function getSalaryForDate(worker, dateStr) {
    const hist = [...(worker.salaryHistory || [])].sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate));
    let salary = hist.length ? hist[0].monthlySalary : 0;
    for (const item of hist) {
        if (item.effectiveDate <= dateStr) salary = item.monthlySalary;
    }
    return salary;
}

function getDailyRate(worker, dateStr) {
    const [y, m] = dateStr.split('-').map(Number);
    const workDays = getWorkingDaysInMonth(y, m - 1);
    const monthly = getSalaryForDate(worker, dateStr);
    return workDays > 0 ? monthly / workDays : 0;
}

function getDistanceMeters(lat1, lon1, lat2, lon2) {
    const R = 6371000;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) ** 2 +
              Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
              Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function pushAdminNotification(type, workerName, message) {
    appState.adminNotifications.unshift({
        id: Date.now() + Math.random(),
        type,
        workerName,
        message,
        date: todayStr(),
        time: nowTimeStr(),
        read: false
    });
    if (appState.adminNotifications.length > 100) {
        appState.adminNotifications = appState.adminNotifications.slice(0, 100);
    }
}

// LOGIN / LOGOUT
document.getElementById('loginForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    const uRaw = document.getElementById('loginUsername').value.trim();
    const pRaw = document.getElementById('loginPassword').value.trim();
    const uLower = uRaw.toLowerCase();

    if (!uRaw || !pRaw) {
        showToast('⚠️ Login va parolni kiriting!');
        return;
    }

    showToast('⏳ Ma’lumotlar bazadan tekshirilmoqda...');
    await pullStateFromFirebase(false, true);

    const adminCred = appState.credentials?.admin || defaultState.credentials.admin;
    const prorabCred = appState.credentials?.prorab || defaultState.credentials.prorab;

    currentUser = null;
    if (
        (uRaw === adminCred.login || uLower === String(adminCred.login || '').toLowerCase()) &&
        pRaw === String(adminCred.pass || '').trim()
    ) {
        currentUser = { role: 'admin', name: adminCred.name || 'Boshliq' };
    } else if (
        (uRaw === prorabCred.login || uLower === String(prorabCred.login || '').toLowerCase()) &&
        pRaw === String(prorabCred.pass || '').trim()
    ) {
        currentUser = { role: 'prorab', name: prorabCred.name || 'Prorab' };
    } else {
        const w = (appState.workers || []).find(item => {
            const wLogin = String(item.login || '').trim();
            const wPass = String(item.pass || '').trim();
            return (wLogin === uRaw || wLogin.toLowerCase() === uLower) && wPass === pRaw;
        });
        if (w) currentUser = { role: 'worker', ...w };
    }

    if (!currentUser) {
        showToast('❌ Login yoki parol noto‘g‘ri! (Internet yoki Firebase sozlamasini ham tekshiring)');
        return;
    }

    localStorage.setItem(SESSION_KEY, JSON.stringify(currentUser));
    if ('Notification' in window && Notification.permission === 'default') {
        Notification.requestPermission();
    }
    initAppByRole();
});

function logout() {
    localStorage.removeItem(SESSION_KEY);
    currentUser = null;
    document.getElementById('adminApp').classList.add('hidden');
    document.getElementById('workerApp').classList.add('hidden');
    document.getElementById('loginScreen').classList.remove('hidden');
    document.getElementById('loginPassword').value = '';
}

function initAppByRole() {
    document.getElementById('loginScreen').classList.add('hidden');
    if (currentUser.role === 'admin' || currentUser.role === 'prorab') {
        document.getElementById('workerApp').classList.add('hidden');
        document.getElementById('adminApp').classList.remove('hidden');
        document.getElementById('adminRoleTitle').textContent =
            currentUser.role === 'admin' ? 'Boshliq Paneli' : 'Prorab Paneli (Nazorat)';
        document.getElementById('adminHeaderDate').textContent = `Bugun: ${todayStr()}`;
        openAdminTab('davomat');
    } else {
        document.getElementById('adminApp').classList.add('hidden');
        document.getElementById('workerApp').classList.remove('hidden');
        document.getElementById('workerHeaderName').textContent = currentUser.name;
        document.getElementById('workerHeaderDate').textContent = `Bugun: ${todayStr()}`;
        startWorkerLiveClock();
        renderWorkerAll();
    }
}

// BOSHLUQ TABLARI
const ADMIN_TAB_NAMES = {
    davomat: 'Davomat',
    qolda: 'Qo‘lda davomat',
    gps: 'Manzil va GPS',
    zakazlar: 'Zakazlar va Loyihalar',
    zayavkalar: 'Zayavkalar',
    chat: 'Chat va E’lonlar',
    sozlamalar: 'Sozlamalar',
    kassa: 'Kassa va Hisob'
};

function openAdminTab(tabName) {
    ['davomat', 'qolda', 'gps', 'zakazlar', 'zayavkalar', 'chat', 'sozlamalar', 'kassa'].forEach(t => {
        const sec = document.getElementById(`admin-${t}`);
        if (sec) sec.classList.add('hidden');
    });
    const activeSec = document.getElementById(`admin-${tabName}`);
    if (activeSec) activeSec.classList.remove('hidden');

    const label = document.getElementById('adminActiveTabLabel');
    if (label) label.textContent = ADMIN_TAB_NAMES[tabName] || 'Davomat';

    document.querySelectorAll('.admin-nav-btn').forEach(btn => {
        btn.classList.toggle('nav-active', btn.dataset.tab === tabName);
    });

    if (tabName === 'davomat') { renderCalendar(); renderSelectedDateAttendance(); }
    if (tabName === 'qolda') { renderManualAttendanceTab(); }
    if (tabName === 'gps') { initAdminMap(); renderWorkersLastGps(); }
    if (tabName === 'zakazlar') { renderOrdersSection(); }
    if (tabName === 'zayavkalar') { renderAdminNotifications(); }
    if (tabName === 'chat') {
        lastChatCount = (appState.messages || []).length;
        updateChatUnreadBadges();
        renderAdminAnnouncements();
        populateChatWorkers();
        renderChatMessages('admin');
    }
    if (tabName === 'sozlamalar') { renderSettingsSection(); }
    if (tabName === 'kassa') { renderFinanceSection(); }
    updateNotifBadge();
    updateChatUnreadBadges();
}

function renderAdminAll(isAutoRefresh = false) {
    renderCalendar();
    renderSelectedDateAttendance();
    renderManualAttendanceTab();
    renderOrdersSection();
    renderAdminNotifications();
    renderAdminAnnouncements();
    populateChatWorkers();
    if (!isAutoRefresh) {
        renderChatMessages('admin');
    } else {
        const chatSec = document.getElementById('admin-chat');
        if (chatSec && !chatSec.classList.contains('hidden')) {
            lastChatCount = (appState.messages || []).length;
            renderChatMessages('admin');
        }
    }
    renderSettingsSection();
    renderFinanceSection();
    updateNotifBadge();
    updateChatUnreadBadges();
}

// KALENDAR VA DAVOMAT
function changeMonth(delta) {
    viewMonth += delta;
    if (viewMonth < 0) { viewMonth = 11; viewYear--; }
    if (viewMonth > 11) { viewMonth = 0; viewYear++; }
    renderCalendar();
    renderSelectedDateAttendance();
    renderFinanceSection();
}

function renderCalendar() {
    const months = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentyabr', 'Oktyabr', 'Noyabr', 'Dekabr'];
    document.getElementById('calendarMonthTitle').textContent = `${months[viewMonth]} ${viewYear}`;
    const workDays = getWorkingDaysInMonth(viewYear, viewMonth);
    document.getElementById('workingDaysInfo').textContent = `Ish kunlari: ${workDays} kun (Yakshanbasiz)`;

    const grid = document.getElementById('adminCalendarGrid');
    grid.innerHTML = '';

    const firstDay = new Date(viewYear, viewMonth, 1).getDay();
    const startOffset = firstDay === 0 ? 6 : firstDay - 1;
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();

    for (let i = 0; i < startOffset; i++) {
        grid.innerHTML += `<div></div>`;
    }

    for (let d = 1; d <= daysInMonth; d++) {
        const dateStr = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        const isSunday = new Date(viewYear, viewMonth, d).getDay() === 0;
        const isSelected = dateStr === selectedDate;
        const isToday = dateStr === todayStr();

        const dayRecords = appState.attendance[dateStr] || {};
        const presentWorkers = Object.values(dayRecords).filter(r => r && r.rate > 0).length;

        let btnClass = 'bg-white/5 text-slate-200 hover:bg-white/15';
        if (isSunday) btnClass = 'bg-rose-500/10 text-rose-400 border border-rose-500/20';
        if (isSelected) btnClass = 'liquid-btn-primary text-white font-bold ring-2 ring-sky-300';
        else if (isToday) btnClass += ' border border-emerald-400/50';

        grid.innerHTML += `
            <button onclick="selectCalendarDate('${dateStr}')" class="h-11 rounded-xl flex flex-col items-center justify-center text-xs transition ${btnClass}">
                <span>${d}</span>
                ${presentWorkers > 0 ? `<span class="text-[9px] leading-none mt-0.5 text-emerald-300 font-bold">${presentWorkers}✓</span>` : ''}
            </button>
        `;
    }
}

function selectCalendarDate(dateStr) {
    selectedDate = dateStr;
    renderCalendar();
    renderSelectedDateAttendance();
}

function renderSelectedDateAttendance() {
    document.getElementById('selectedDateLabel').textContent = selectedDate;
    const list = document.getElementById('adminWorkersAttendanceList');
    list.innerHTML = '';

    const dayData = appState.attendance[selectedDate] || {};
    let presentCount = 0;

    appState.workers.forEach(w => {
        const rec = dayData[w.id] || { rate: 0 };
        if (rec.rate > 0) presentCount++;
        const dailyRate = getDailyRate(w, selectedDate);
        const monthly = getSalaryForDate(w, selectedDate);
        const earnedToday = dailyRate * (rec.rate || 0);
        const isLocked = Boolean(rec.locked || rec.rate > 0);

        const plan = (appState.dailyPlans[selectedDate] || {})[w.id];
        let planBadge = '';
        if (plan === 'yes') planBadge = `<span class="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/30">✅ Chiqaman</span>`;
        else if (plan === 'no') planBadge = `<span class="text-[10px] px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-400/30">❌ Chiqmayman</span>`;

        const segs = getRecordSegments(rec);
        let shiftText = 'Hali kelmagan';
        if (segs.length > 0) {
            const segStr = segs.map((s, idx) => `${segs.length > 1 ? (idx + 1) + '-sm: ' : ''}${s.checkIn} – ${s.checkOut || 'ishlamoqda...'}`).join(' | ');
            shiftText = `⏰ ${segStr}${rec.hours ? ` (${rec.hours} soat)` : ''}`;
        }

        list.innerHTML += `
            <div class="liquid-card rounded-3xl p-4 space-y-3">
                <div class="flex items-start justify-between gap-2">
                    <div>
                        <div class="flex items-center gap-2 flex-wrap">
                            <h5 class="text-sm font-bold text-white">${w.name}</h5>
                            ${planBadge}
                        </div>
                        <p class="text-[11px] text-slate-400 mt-0.5">Oylik: ${formatMoney(monthly).replace(" so'm",'')} | Kunlik: ${formatMoney(dailyRate)}</p>
                        <p class="text-[11px] text-sky-300 mt-1">${shiftText}</p>
                    </div>
                    <div class="text-right shrink-0">
                        <span class="text-xs font-bold px-2.5 py-1 rounded-full ${rec.rate > 0 ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30' : 'bg-slate-800 text-slate-400'}">
                            ${rec.rate > 0 ? rec.rate + ' kun • 🔒' : '0 kun'}
                        </span>
                        <p class="text-xs font-semibold text-emerald-400 mt-1">${formatMoney(earnedToday)}</p>
                    </div>
                </div>

                <div class="p-2.5 rounded-xl bg-slate-900/60 border border-white/10 flex items-center justify-between gap-2 text-[11px]">
                    <span class="text-slate-400">Avtomatik stavka hisobi:</span>
                    <div class="flex items-center gap-2">
                        <span class="font-bold ${isLocked ? 'text-emerald-300' : 'text-slate-300'}">
                            ${isLocked ? `🔒 ${rec.rate} kun (${rec.hours || 0} soat) — O‘zgarmaydi` : '⏳ Ish tugagach avtomatik belgilanadi'}
                        </span>
                        ${rec.rate > 0 && Number(rec.hours || 0) < 2 ? `<button onclick="resetShortAttendance(${w.id})" class="px-2 py-1 rounded-lg bg-rose-500/20 border border-rose-400/30 text-rose-300 text-[10px] font-bold">🗑️ <2 soat (0 kun qilish)</button>` : ''}
                    </div>
                </div>
            </div>
        `;
    });

    document.getElementById('todayPresentCount').textContent = `Keldi: ${presentCount} / ${appState.workers.length}`;
}

function resetShortAttendance(workerId) {
    const rec = (appState.attendance[selectedDate] || {})[workerId];
    if (!rec || Number(rec.hours || 0) >= 2) {
        showToast('🔒 2 soat va undan ko‘p ishlangan kunni o‘zgartirib bo‘lmaydi!');
        return;
    }
    rec.rate = 0;
    rec.locked = false;
    saveState();
    renderCalendar();
    renderSelectedDateAttendance();
    renderFinanceSection();
    showToast('✅ 2 soatga yetmagan kun 0 kun qilib tozalandi');
}

function renderManualAttendanceTab() {
    const sel = document.getElementById('manualAttWorkerSelect');
    const dateInp = document.getElementById('manualAttDate');
    if (sel) {
        sel.innerHTML = appState.workers.map(w => {
            const daily = getDailyRate(w, todayStr());
            return `<option value="${w.id}">${w.name} (${formatMoney(daily)}/kun)</option>`;
        }).join('');
    }
    if (dateInp && !dateInp.value) dateInp.value = selectedDate || todayStr();

    const histBox = document.getElementById('manualAttendanceHistoryList');
    if (!histBox) return;
    const list = appState.manualAttendanceHistory || [];
    if (!list.length) {
        histBox.innerHTML = `<div class="liquid-card rounded-2xl p-4 text-center text-xs text-slate-400">Hozircha qo‘lda kiritilgan davomatlar yo‘q</div>`;
        return;
    }
    histBox.innerHTML = list.slice(0, 30).map(item => `
        <div class="liquid-card rounded-2xl p-3 flex items-center justify-between gap-2">
            <div>
                <p class="text-xs font-bold text-white">${item.workerName} <span class="text-sky-300 font-normal">• ${item.date}</span></p>
                <p class="text-[11px] text-slate-400 mt-0.5">⏰ ${item.checkIn} – ${item.checkOut} (${item.hours} soat) • Kiritdi: ${item.by}</p>
            </div>
            <span class="text-xs font-bold text-emerald-300 px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-400/30 shrink-0">
                ${item.rate} kun • 🔒
            </span>
        </div>
    `).join('');
}

function saveManualAttendance() {
    const workerId = Number(document.getElementById('manualAttWorkerSelect').value);
    const dateStr = document.getElementById('manualAttDate').value;
    const checkIn = document.getElementById('manualAttIn').value;
    const checkOut = document.getElementById('manualAttOut').value;

    if (!workerId || !dateStr || !checkIn || !checkOut) {
        showToast('⚠️ Barcha maydonlarni to‘ldiring!');
        return;
    }
    if (timeToMinutes(checkOut) <= timeToMinutes(checkIn)) {
        showToast('⚠️ Ketgan vaqt kelgan vaqtdan katta bo‘lishi kerak!');
        return;
    }

    if (!appState.attendance[dateStr]) appState.attendance[dateStr] = {};
    const existing = appState.attendance[dateStr][workerId];
    if (existing && (existing.locked || existing.rate > 0)) {
        showToast('🔒 Bu sana uchun davomat allaqachon hisoblangan, o‘zgartirib bo‘lmaydi!');
        return;
    }

    const w = appState.workers.find(item => item.id === workerId);
    const hours = +((timeToMinutes(checkOut) - timeToMinutes(checkIn)) / 60).toFixed(2);
    const rate = rateFromTotalHours(hours);
    if (rate <= 0) {
        showToast('⚠️ Kamida 2 soat ishlangan bo‘lishi kerak!');
        return;
    }

    appState.attendance[dateStr][workerId] = {
        checkIn,
        checkOut,
        sessions: [{ checkIn, checkOut }],
        hours,
        rate,
        locked: true,
        manualBy: currentUser.name
    };

    appState.manualAttendanceHistory.unshift({
        id: Date.now(),
        workerId,
        workerName: w ? w.name : 'Ishchi',
        date: dateStr,
        checkIn,
        checkOut,
        hours,
        rate,
        by: currentUser.name
    });

    selectedDate = dateStr;
    saveState();
    renderCalendar();
    renderSelectedDateAttendance();
    renderManualAttendanceTab();
    renderFinanceSection();
    showToast(`✅ ${w ? w.name : 'Ishchi'} uchun ${dateStr} davomati saqlandi (${rate} kun)!`);
}

// EXCEL HISOBOT YUKLAB OLISH (.XLS)
function exportMonthlyExcel() {
    const months = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentyabr', 'Oktyabr', 'Noyabr', 'Dekabr'];
    const monthLabel = `${months[viewMonth]} ${viewYear}`;
    const prefix = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}`;
    const workDays = getWorkingDaysInMonth(viewYear, viewMonth);

    let totalSalaryBase = 0;
    let totalDaysSum = 0;
    let totalHoursSum = 0;
    let totalGrossSum = 0;
    let totalAdvSum = 0;
    let totalPenSum = 0;
    let totalBonSum = 0;
    let totalNetSum = 0;

    const rowsHtml = appState.workers.map((w, idx) => {
        const fin = getWorkerBalance(w, viewYear, viewMonth);
        const monthly = getSalaryForDate(w, `${prefix}-01`);
        let totalHours = 0;
        Object.keys(appState.attendance).forEach(dateStr => {
            if (dateStr.startsWith(prefix) && appState.attendance[dateStr][w.id]) {
                totalHours += Number(appState.attendance[dateStr][w.id].hours || 0);
            }
        });
        totalHours = +totalHours.toFixed(1);

        totalSalaryBase += monthly;
        totalDaysSum += fin.totalDays;
        totalHoursSum += totalHours;
        totalGrossSum += fin.earned;
        totalAdvSum += fin.advances;
        totalPenSum += fin.penalties;
        totalBonSum += fin.bonuses;
        totalNetSum += fin.balance;

        const bg = idx % 2 === 0 ? '#ffffff' : '#f8fafc';
        return `
            <tr style="background:${bg};">
                <td style="border:1px solid #cbd5e1;padding:6px;text-align:center;">${idx + 1}</td>
                <td style="border:1px solid #cbd5e1;padding:6px;font-weight:bold;">${w.name}</td>
                <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">${Math.round(monthly)}</td>
                <td style="border:1px solid #cbd5e1;padding:6px;text-align:center;">${fin.totalDays}</td>
                <td style="border:1px solid #cbd5e1;padding:6px;text-align:center;">${totalHours}</td>
                <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">${Math.round(fin.earned)}</td>
                <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;color:#d97706;">${Math.round(fin.advances)}</td>
                <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;color:#dc2626;">${Math.round(fin.penalties)}</td>
                <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;color:#059669;">${Math.round(fin.bonuses)}</td>
                <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;font-weight:bold;background:#ecfdf5;color:#065f46;">${Math.round(fin.balance)}</td>
            </tr>
        `;
    }).join('');

    const htmlTable = `
        <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
        <head><meta charset="UTF-8"></head>
        <body style="font-family:Arial,sans-serif;">
            <table style="border-collapse:collapse;width:100%;">
                <tr>
                    <td colspan="10" style="background:#0b2e21;color:#ffffff;font-size:16px;font-weight:bold;padding:12px;text-align:center;">
                        SAMRAF DAVOMAT — OYLIK HISOB-KITOB VEDOMOSTER (${monthLabel} • Ish kunlari: ${workDays} kun)
                    </td>
                </tr>
                <tr>
                    <td colspan="10" style="background:#e2e8f0;color:#334155;font-size:11px;padding:6px;text-align:right;">
                        Shakllantirilgan sana: ${todayStr()} ${nowTimeStr()}
                    </td>
                </tr>
                <tr style="background:#1e293b;color:#ffffff;font-weight:bold;font-size:12px;">
                    <th style="border:1px solid #475569;padding:8px;">№</th>
                    <th style="border:1px solid #475569;padding:8px;">Ishchi Ismi</th>
                    <th style="border:1px solid #475569;padding:8px;">Oylik Stavka (so'm)</th>
                    <th style="border:1px solid #475569;padding:8px;">Ishlangan Kun</th>
                    <th style="border:1px solid #475569;padding:8px;">Jami Soat</th>
                    <th style="border:1px solid #475569;padding:8px;">Hisoblangan Maosh</th>
                    <th style="border:1px solid #475569;padding:8px;">Olingan Avans</th>
                    <th style="border:1px solid #475569;padding:8px;">Jarima</th>
                    <th style="border:1px solid #475569;padding:8px;">Bonus</th>
                    <th style="border:1px solid #475569;padding:8px;background:#065f46;">Qo'lga Tegadigan Qoldiq</th>
                </tr>
                ${rowsHtml}
                <tr style="background:#f1f5f9;font-weight:bold;font-size:12px;">
                    <td colspan="2" style="border:1px solid #94a3b8;padding:8px;text-align:right;">JAMI UMUMIY YIG'INDI:</td>
                    <td style="border:1px solid #94a3b8;padding:8px;text-align:right;">${Math.round(totalSalaryBase)}</td>
                    <td style="border:1px solid #94a3b8;padding:8px;text-align:center;">${+totalDaysSum.toFixed(2)}</td>
                    <td style="border:1px solid #94a3b8;padding:8px;text-align:center;">${+totalHoursSum.toFixed(1)}</td>
                    <td style="border:1px solid #94a3b8;padding:8px;text-align:right;">${Math.round(totalGrossSum)}</td>
                    <td style="border:1px solid #94a3b8;padding:8px;text-align:right;color:#d97706;">${Math.round(totalAdvSum)}</td>
                    <td style="border:1px solid #94a3b8;padding:8px;text-align:right;color:#dc2626;">${Math.round(totalPenSum)}</td>
                    <td style="border:1px solid #94a3b8;padding:8px;text-align:right;color:#059669;">${Math.round(totalBonSum)}</td>
                    <td style="border:1px solid #94a3b8;padding:8px;text-align:right;background:#d1fae5;color:#065f46;">${Math.round(totalNetSum)}</td>
                </tr>
            </table>
        </body>
        </html>
    `;

    const blob = new Blob(['\uFEFF' + htmlTable], { type: 'application/vnd.ms-excel;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `SamRaf_Hisobot_${prefix}.xls`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast(`📥 ${monthLabel} oyi Excel jadvali yuklab olindi!`);
}

// GPS XARITA
function initAdminMap() {
    const { lat, lng, radius } = appState.workLocation;
    document.getElementById('workLatInput').value = lat;
    document.getElementById('workLngInput').value = lng;
    document.getElementById('workRadiusInput').value = radius;

    setTimeout(() => {
        if (!leafletMap) {
            leafletMap = L.map('adminMap').setView([lat, lng], 14);
            L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
                attribution: '© OpenStreetMap'
            }).addTo(leafletMap);

            leafletMap.on('click', function (e) {
                document.getElementById('workLatInput').value = e.latlng.lat.toFixed(6);
                document.getElementById('workLngInput').value = e.latlng.lng.toFixed(6);
                drawWorkMarker(e.latlng.lat, e.latlng.lng, Number(document.getElementById('workRadiusInput').value) || 250);
            });
        } else {
            leafletMap.invalidateSize();
            leafletMap.setView([lat, lng], 14);
        }
        drawWorkMarker(lat, lng, radius);
    }, 150);
}

function drawWorkMarker(lat, lng, radius) {
    if (!leafletMap) return;
    if (workMarker) leafletMap.removeLayer(workMarker);
    if (workCircle) leafletMap.removeLayer(workCircle);
    orderMapLayers.forEach(layer => leafletMap.removeLayer(layer));
    orderMapLayers = [];

    workMarker = L.marker([lat, lng]).addTo(leafletMap).bindPopup('🏢 Asosiy ish joyi (Ustaxona)');
    workCircle = L.circle([lat, lng], {
        color: '#38bdf8',
        fillColor: '#38bdf8',
        fillOpacity: 0.16,
        radius: radius
    }).addTo(leafletMap);

    const activeOrdersWithGps = (appState.orders || []).filter(o => o.status !== 'done' && o.lat && o.lng);
    activeOrdersWithGps.forEach(o => {
        const assignedNames = (o.workerIds || [])
            .map(id => appState.workers.find(w => w.id === id)?.name)
            .filter(Boolean);
        const popupHtml = `<b>🏗️ Zakaz: ${o.title}</b><br>Mijoz: ${o.client}<br>Ishchilar: ${assignedNames.length ? assignedNames.join(', ') : 'Biriktirilmagan'}`;
        const m = L.circleMarker([o.lat, o.lng], {
            radius: 9,
            color: '#f59e0b',
            fillColor: '#fbbf24',
            fillOpacity: 0.9,
            weight: 2
        }).addTo(leafletMap).bindPopup(popupHtml);
        const c = L.circle([o.lat, o.lng], {
            color: '#f59e0b',
            fillColor: '#f59e0b',
            fillOpacity: 0.12,
            radius: radius
        }).addTo(leafletMap);
        orderMapLayers.push(m, c);
    });

    (appState.workers || []).forEach(w => {
        if (w.lastGps && w.lastGps.lat && w.lastGps.lng) {
            const workerOrders = (appState.orders || [])
                .filter(o => o.status !== 'done' && (o.workerIds || []).includes(w.id))
                .map(o => o.title);
            const wm = L.circleMarker([w.lastGps.lat, w.lastGps.lng], {
                radius: 8,
                color: '#10b981',
                fillColor: '#34d399',
                fillOpacity: 0.95,
                weight: 2
            }).addTo(leafletMap).bindPopup(`<b>👷 ${w.name}</b><br>Vaqt: ${w.lastGps.date} ${w.lastGps.time}<br>Zakaz: ${workerOrders.length ? workerOrders.join(', ') : 'Asosiy obyekt'}`);
            orderMapLayers.push(wm);
        }
    });

    const legendBox = document.getElementById('mapLegendSummary');
    if (legendBox) {
        const orderSummaryHtml = activeOrdersWithGps.length
            ? activeOrdersWithGps.map(o => {
                const names = (o.workerIds || []).map(id => appState.workers.find(w => w.id === id)?.name).filter(Boolean);
                return `<div class="flex items-center justify-between gap-2 text-amber-200"><span>🟠 <b>${o.title}</b> (${o.client})</span><span>👷 ${names.length ? names.join(', ') : '—'}</span></div>`;
            }).join('')
            : `<p class="text-slate-400">Hozircha GPS kiritilgan faol zakazlar yo‘q</p>`;
        legendBox.innerHTML = `
            <div class="text-sky-300 font-semibold">🔵 Asosiy ish joyi (${lat.toFixed(4)}, ${lng.toFixed(4)})</div>
            ${orderSummaryHtml}
        `;
    }
}

function setCurrentLocationAsWork() {
    if (!navigator.geolocation) {
        showToast('❌ Qurilmada GPS qo‘llab-quvvatlanmaydi');
        return;
    }
    navigator.geolocation.getCurrentPosition(pos => {
        const lat = +pos.coords.latitude.toFixed(6);
        const lng = +pos.coords.longitude.toFixed(6);
        document.getElementById('workLatInput').value = lat;
        document.getElementById('workLngInput').value = lng;
        if (leafletMap) leafletMap.setView([lat, lng], 16);
        drawWorkMarker(lat, lng, Number(document.getElementById('workRadiusInput').value) || 250);
        showToast('📍 Hozirgi joylashuv olindi! Saqlash tugmasini bosing.');
    }, () => showToast('❌ GPS ruxsati berilmadi'));
}

function saveWorkLocation() {
    const lat = parseFloat(document.getElementById('workLatInput').value);
    const lng = parseFloat(document.getElementById('workLngInput').value);
    const radius = parseInt(document.getElementById('workRadiusInput').value, 10) || 250;
    if (isNaN(lat) || isNaN(lng)) {
        showToast('❌ Koordinatalarni to‘g‘ri kiriting');
        return;
    }
    appState.workLocation = { lat, lng, radius };
    saveState();
    drawWorkMarker(lat, lng, radius);
    showToast('✅ Ish joyi manzili saqlandi!');
}

function renderWorkersLastGps() {
    const box = document.getElementById('workersLastGpsList');
    box.innerHTML = '<h4 class="text-xs font-semibold text-slate-300 px-1">Ishchilarning oxirgi GPS belgilari va biriktirilgan zakazlari:</h4>';
    appState.workers.forEach(w => {
        const g = w.lastGps;
        const activeZakazlar = (appState.orders || [])
            .filter(o => o.status !== 'done' && (o.workerIds || []).includes(w.id))
            .map(o => o.title);
        const zakazTag = activeZakazlar.length
            ? `<span class="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-400/30">🏗️ ${activeZakazlar.join(', ')}</span>`
            : `<span class="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-400">Asosiy obyekt</span>`;
        box.innerHTML += `
            <div class="liquid-card rounded-2xl p-3 flex items-center justify-between gap-2 text-xs">
                <div>
                    <div class="flex items-center gap-1.5 flex-wrap">
                        <p class="font-bold text-white">${w.name}</p>
                        ${zakazTag}
                    </div>
                    <p class="text-[11px] text-slate-400 mt-0.5">${g ? `${g.type} • ${g.date} ${g.time} (${g.distance} m)` : 'Hali GPS belgilanmagan'}</p>
                </div>
                ${g ? `<a href="https://maps.google.com/?q=${g.lat},${g.lng}" target="_blank" class="px-2.5 py-1.5 rounded-xl bg-sky-500/20 text-sky-300 text-[11px] font-semibold shrink-0">Xaritada</a>` : ''}
            </div>
        `;
    });
}

// ZAKAZLAR VA LOYIHALAR
function toggleNewOrderMap() {
    const wrap = document.getElementById('newOrderMapWrap');
    if (!wrap) return;
    wrap.classList.toggle('hidden');
    if (!wrap.classList.contains('hidden')) {
        const initLat = parseFloat(document.getElementById('newOrderLat').value) || appState.workLocation.lat;
        const initLng = parseFloat(document.getElementById('newOrderLng').value) || appState.workLocation.lng;
        setTimeout(() => {
            if (!newOrderMiniMap) {
                newOrderMiniMap = L.map('newOrderMiniMap').setView([initLat, initLng], 14);
                L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '© OSM' }).addTo(newOrderMiniMap);
                newOrderMiniMap.on('click', (e) => {
                    const lat = +e.latlng.lat.toFixed(6);
                    const lng = +e.latlng.lng.toFixed(6);
                    document.getElementById('newOrderLat').value = lat;
                    document.getElementById('newOrderLng').value = lng;
                    if (newOrderMarker) newOrderMiniMap.removeLayer(newOrderMarker);
                    newOrderMarker = L.marker([lat, lng]).addTo(newOrderMiniMap);
                });
            } else {
                newOrderMiniMap.invalidateSize();
                newOrderMiniMap.setView([initLat, initLng], 14);
            }
            if (newOrderMarker) newOrderMiniMap.removeLayer(newOrderMarker);
            newOrderMarker = L.marker([initLat, initLng]).addTo(newOrderMiniMap);
        }, 120);
    }
}

function useMyGpsForNewOrder() {
    if (!navigator.geolocation) {
        showToast('❌ Qurilmada GPS yo‘q');
        return;
    }
    navigator.geolocation.getCurrentPosition(pos => {
        const lat = +pos.coords.latitude.toFixed(6);
        const lng = +pos.coords.longitude.toFixed(6);
        document.getElementById('newOrderLat').value = lat;
        document.getElementById('newOrderLng').value = lng;
        if (newOrderMiniMap) {
            newOrderMiniMap.setView([lat, lng], 16);
            if (newOrderMarker) newOrderMiniMap.removeLayer(newOrderMarker);
            newOrderMarker = L.marker([lat, lng]).addTo(newOrderMiniMap);
        }
        showToast('📍 Mening GPS nuqtam zakazga qo‘yildi!');
    }, () => showToast('❌ GPS ruxsati berilmadi'));
}

function toggleEditOrderMap() {
    const wrap = document.getElementById('editOrderMapWrap');
    if (!wrap) return;
    wrap.classList.toggle('hidden');
    if (!wrap.classList.contains('hidden')) {
        const initLat = parseFloat(document.getElementById('editOrderLat').value) || appState.workLocation.lat;
        const initLng = parseFloat(document.getElementById('editOrderLng').value) || appState.workLocation.lng;
        setTimeout(() => {
            if (!editOrderMiniMap) {
                editOrderMiniMap = L.map('editOrderMiniMap').setView([initLat, initLng], 14);
                L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '© OSM' }).addTo(editOrderMiniMap);
                editOrderMiniMap.on('click', (e) => {
                    const lat = +e.latlng.lat.toFixed(6);
                    const lng = +e.latlng.lng.toFixed(6);
                    document.getElementById('editOrderLat').value = lat;
                    document.getElementById('editOrderLng').value = lng;
                    if (editOrderMarker) editOrderMiniMap.removeLayer(editOrderMarker);
                    editOrderMarker = L.marker([lat, lng]).addTo(editOrderMiniMap);
                });
            } else {
                editOrderMiniMap.invalidateSize();
                editOrderMiniMap.setView([initLat, initLng], 14);
            }
            if (editOrderMarker) editOrderMiniMap.removeLayer(editOrderMarker);
            editOrderMarker = L.marker([initLat, initLng]).addTo(editOrderMiniMap);
        }, 120);
    }
}

function renderOrdersSection() {
    const cbBox = document.getElementById('orderWorkersCheckboxes');
    if (cbBox) {
        cbBox.innerHTML = appState.workers.map(w => `
            <label class="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/10 text-xs text-slate-200 cursor-pointer">
                <input type="checkbox" value="${w.id}" class="order-worker-cb accent-sky-400">
                <span>${w.name}</span>
            </label>
        `).join('');
    }
    const dlInput = document.getElementById('orderDeadlineInput');
    if (dlInput && !dlInput.value) dlInput.value = todayStr();

    renderOrdersList();
    renderStockItems();
}

document.getElementById('stockAddForm').addEventListener('submit', function (e) {
    e.preventDefault();
    const name = document.getElementById('stockNameInput').value.trim();
    const qty = parseFloat(document.getElementById('stockQtyInput').value) || 0;
    const unit = document.getElementById('stockUnitInput').value;
    if (!name) return;

    appState.stockItems.unshift({
        id: Date.now(),
        name,
        qty,
        unit,
        updatedAt: todayStr()
    });
    saveState();
    e.target.reset();
    renderStockItems();
    showToast(`✅ Ombor: ${name} (${qty} ${unit}) qo‘shildi`);
});

function changeStockQty(id, delta) {
    const item = appState.stockItems.find(s => s.id === id);
    if (!item) return;
    item.qty = Math.max(0, +(Number(item.qty) + delta).toFixed(2));
    item.updatedAt = todayStr();
    saveState();
    renderStockItems();
}

function deleteStockItem(id) {
    appState.stockItems = appState.stockItems.filter(s => s.id !== id);
    saveState();
    renderStockItems();
}

function renderStockItems() {
    const box = document.getElementById('stockItemsList');
    if (!box) return;
    const list = appState.stockItems || [];
    if (!list.length) {
        box.innerHTML = `<p class="text-[11px] text-slate-400 text-center py-2">Omborda hozircha materiallar kiritilmagan</p>`;
        return;
    }
    box.innerHTML = list.map(s => {
        const isLow = Number(s.qty) <= 3;
        return `
            <div class="liquid-card rounded-2xl p-2.5 flex items-center justify-between gap-2 ${isLow ? 'border border-rose-500/40' : ''}">
                <div>
                    <p class="text-xs font-bold text-white">${s.name} ${isLow ? '<span class="text-[10px] text-rose-400">(⚠️ Kam qoldi)</span>' : ''}</p>
                    <p class="text-[11px] text-slate-400">Qoldiq: <strong class="${isLow ? 'text-rose-300' : 'text-emerald-300'}">${s.qty} ${s.unit}</strong> • ${s.updatedAt}</p>
                </div>
                <div class="flex items-center gap-1 shrink-0">
                    <button onclick="changeStockQty(${s.id}, -1)" class="w-7 h-7 rounded-lg bg-rose-500/20 text-rose-300 font-bold text-xs">-1</button>
                    <button onclick="changeStockQty(${s.id}, 1)" class="w-7 h-7 rounded-lg bg-emerald-500/20 text-emerald-300 font-bold text-xs">+1</button>
                    <button onclick="deleteStockItem(${s.id})" class="px-2 py-1 rounded-lg bg-white/10 text-slate-400 text-[10px]">✕</button>
                </div>
            </div>
        `;
    }).join('');
}

document.getElementById('newOrderForm').addEventListener('submit', function (e) {
    e.preventDefault();
    const title = document.getElementById('orderTitleInput').value.trim();
    const client = document.getElementById('orderClientInput').value.trim();
    const phone = document.getElementById('orderPhoneInput').value.trim();
    const totalAmount = Number(document.getElementById('orderTotalInput').value) || 0;
    const initialAdvance = Number(document.getElementById('orderAdvanceInput').value) || 0;
    const deadline = document.getElementById('orderDeadlineInput').value;
    const note = document.getElementById('orderNoteInput').value.trim();
    const latVal = parseFloat(document.getElementById('newOrderLat').value);
    const lngVal = parseFloat(document.getElementById('newOrderLng').value);
    const workerIds = Array.from(document.querySelectorAll('.order-worker-cb:checked')).map(cb => Number(cb.value));

    const payments = [];
    if (initialAdvance > 0) {
        payments.push({
            id: Date.now() + 1,
            amount: initialAdvance,
            date: todayStr(),
            time: nowTimeStr(),
            note: '1-Avans (zakaz olinganda)'
        });
        appState.financeLogs.unshift({
            id: Date.now() + 2,
            type: 'income',
            workerId: null,
            amount: initialAdvance,
            note: `Zakaz 1-Avans: ${title} (${client})`,
            date: todayStr()
        });
    }

    const newOrder = {
        id: Date.now(),
        title,
        client,
        phone,
        totalAmount,
        payments,
        deadline,
        note,
        lat: !isNaN(latVal) ? latVal : null,
        lng: !isNaN(lngVal) ? lngVal : null,
        workerIds,
        status: 'progress',
        createdAt: todayStr()
    };

    appState.orders.unshift(newOrder);
    saveState();
    e.target.reset();
    document.getElementById('orderDeadlineInput').value = todayStr();
    document.getElementById('newOrderMapWrap').classList.add('hidden');
    renderOrdersList();
    showToast('✅ Yangi zakaz ro‘yxatga qo‘shildi!');
});

function renderOrdersList() {
    const box = document.getElementById('ordersList');
    if (!box) return;

    let totalSum = 0;
    let paidSum = 0;
    appState.orders.forEach(o => {
        totalSum += Number(o.totalAmount || 0);
        const oPaid = (o.payments || []).reduce((s, p) => s + Number(p.amount || 0), 0);
        paidSum += oPaid;
    });
    const remainSum = Math.max(0, totalSum - paidSum);

    document.getElementById('statTotalOrders').textContent = `${appState.orders.length} ta`;
    document.getElementById('statOrdersTotalSum').textContent = formatMoney(totalSum);
    document.getElementById('statOrdersPaidSum').textContent = formatMoney(paidSum);
    document.getElementById('statOrdersRemainSum').textContent = formatMoney(remainSum);

    if (!appState.orders.length) {
        box.innerHTML = `<div class="liquid-card rounded-2xl p-5 text-center text-xs text-slate-400">Hozircha zakazlar kiritilmagan</div>`;
        return;
    }

    const today = todayStr();
    box.innerHTML = appState.orders.map(o => {
        const oPaid = (o.payments || []).reduce((s, p) => s + Number(p.amount || 0), 0);
        const oRemain = Math.max(0, Number(o.totalAmount || 0) - oPaid);
        const pct = o.totalAmount > 0 ? Math.min(100, Math.round((oPaid / o.totalAmount) * 100)) : 0;
        const assignedNames = (o.workerIds || [])
            .map(id => appState.workers.find(w => w.id === id)?.name)
            .filter(Boolean);

        const isOverdue = o.status !== 'done' && o.deadline && o.deadline < today;
        const isDueToday = o.status !== 'done' && o.deadline === today;

        const paymentsHtml = (o.payments || []).map((p, idx) => `
            <div class="flex items-center justify-between text-[11px] px-2.5 py-1.5 rounded-lg bg-white/5">
                <span class="text-slate-300">💵 ${idx + 1}-to'lov (${p.date}): ${p.note || 'Avans'}</span>
                <span class="font-bold text-emerald-300">+${formatMoney(p.amount)}</span>
            </div>
        `).join('');

        return `
            <div class="liquid-card rounded-3xl p-4 space-y-3 ${o.status === 'done' ? 'border-emerald-500/35' : isOverdue ? 'border-rose-500/45' : isDueToday ? 'border-amber-400/45' : ''}">
                <div class="flex items-start justify-between gap-2">
                    <div>
                        <div class="flex items-center gap-1.5 flex-wrap">
                            <h4 class="text-sm font-bold text-white">${o.title}</h4>
                            ${isOverdue ? '<span class="text-[10px] px-2 py-0.5 rounded-full bg-rose-500/25 text-rose-300 border border-rose-400/30 font-bold">⚠️ Muddati o‘tgan</span>' : ''}
                            ${isDueToday ? '<span class="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/25 text-amber-200 border border-amber-400/30 font-bold">⏰ Bugun topshiriladi</span>' : ''}
                        </div>
                        <p class="text-[11px] text-slate-300 mt-0.5">👤 Mijoz: <strong>${o.client}</strong> ${o.phone ? `• <a href="tel:${o.phone}" class="text-sky-300 underline">${o.phone}</a>` : ''}</p>
                        <p class="text-[11px] text-slate-400 mt-0.5">📅 Muddat: <span class="${isOverdue ? 'text-rose-400 font-bold' : 'text-amber-300'}">${o.deadline}</span> • 👷 ${assignedNames.length ? assignedNames.join(', ') : 'Biriktirilmagan'}</p>
                        ${o.lat && o.lng ? `<p class="text-[11px] text-sky-300 mt-0.5">📍 GPS: ${Number(o.lat).toFixed(4)}, ${Number(o.lng).toFixed(4)} <a href="https://maps.google.com/?q=${o.lat},${o.lng}" target="_blank" class="underline ml-1">Xaritada</a></p>` : ''}
                    </div>
                    <span class="text-[11px] font-bold px-2.5 py-1 rounded-full shrink-0 ${o.status === 'done' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'}">
                        ${o.status === 'done' ? '✅ Tayyor' : '🔨 Jarayonda'}
                    </span>
                </div>

                <div class="p-3 rounded-2xl bg-slate-900/65 border border-white/10 space-y-2">
                    <div class="grid grid-cols-3 gap-2 text-center text-xs">
                        <div>
                            <p class="text-[10px] text-slate-400">Kelishilgan</p>
                            <p class="font-bold text-white">${formatMoney(o.totalAmount)}</p>
                        </div>
                        <div>
                            <p class="text-[10px] text-slate-400">To‘langan (${pct}%)</p>
                            <p class="font-bold text-emerald-400">${formatMoney(oPaid)}</p>
                        </div>
                        <div>
                            <p class="text-[10px] text-slate-400">Qolgan qarz</p>
                            <p class="font-bold ${oRemain > 0 ? 'text-rose-400' : 'text-emerald-300'}">${formatMoney(oRemain)}</p>
                        </div>
                    </div>
                    <div class="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                        <div class="h-full bg-gradient-to-r from-sky-400 to-emerald-400" style="width:${pct}%"></div>
                    </div>
                    ${paymentsHtml ? `<div class="space-y-1 pt-1">${paymentsHtml}</div>` : ''}
                </div>

                ${o.note ? `<p class="text-xs text-slate-300 bg-white/5 p-2.5 rounded-xl">${o.note}</p>` : ''}

                <div id="orderPayBox-${o.id}" class="hidden p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-400/25 space-y-2">
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input type="number" id="orderPayAmount-${o.id}" placeholder="Summa (so'm)" class="liquid-input w-full px-2.5 py-2 rounded-lg text-xs text-white">
                        <input type="text" id="orderPayNote-${o.id}" placeholder="Izoh (2-avans / Qoldiq)" class="liquid-input w-full px-2.5 py-2 rounded-lg text-xs text-white">
                    </div>
                    <button onclick="addOrderPayment(${o.id})" class="w-full py-2 rounded-lg liquid-btn-green text-xs font-bold text-white">
                        ✅ To‘lovni kassaga qo‘shish
                    </button>
                </div>

                <div class="flex flex-wrap gap-1.5 pt-1">
                    <button onclick="toggleOrderPayBox(${o.id})" class="flex-1 py-2 px-2.5 rounded-xl bg-emerald-500/20 border border-emerald-400/30 text-emerald-200 text-[11px] font-semibold">
                        + Avans / To‘lov
                    </button>
                    <button onclick="openEditOrderModal(${o.id})" class="py-2 px-2.5 rounded-xl bg-sky-500/20 border border-sky-400/30 text-sky-200 text-[11px] font-semibold">
                        ✏️ Tahrirlash
                    </button>
                    <button onclick="openOrderReceiptModal(${o.id})" class="py-2 px-2.5 rounded-xl bg-white/10 text-slate-200 text-[11px] font-semibold">
                        🧾 Chek
                    </button>
                    <button onclick="toggleOrderStatus(${o.id})" class="py-2 px-2.5 rounded-xl bg-amber-500/20 border border-amber-400/30 text-amber-200 text-[11px] font-semibold">
                        ${o.status === 'done' ? 'Qayta ochish' : 'Tayyor'}
                    </button>
                    <button onclick="deleteOrder(${o.id})" class="py-2 px-2.5 rounded-xl bg-rose-500/20 text-rose-300 text-[11px] font-semibold">
                        🗑️
                    </button>
                </div>
            </div>
        `;
    }).join('');
}

function toggleOrderPayBox(id) {
    const box = document.getElementById(`orderPayBox-${id}`);
    if (box) box.classList.toggle('hidden');
}

function addOrderPayment(id) {
    const order = appState.orders.find(o => o.id === id);
    if (!order) return;
    const amount = Number(document.getElementById(`orderPayAmount-${id}`).value) || 0;
    const note = document.getElementById(`orderPayNote-${id}`).value.trim() || `${(order.payments || []).length + 1}-to'lov`;
    if (amount <= 0) {
        showToast('⚠️ To‘lov summasini kiriting!');
        return;
    }
    if (!Array.isArray(order.payments)) order.payments = [];
    order.payments.push({
        id: Date.now(),
        amount,
        date: todayStr(),
        time: nowTimeStr(),
        note
    });
    appState.financeLogs.unshift({
        id: Date.now() + 1,
        type: 'income',
        workerId: null,
        amount,
        note: `Zakaz to‘lovi (${order.title} - ${order.client}): ${note}`,
        date: todayStr()
    });
    saveState();
    renderOrdersList();
    showToast(`✅ ${formatMoney(amount)} to‘lov zakazga va kassaga qo‘shildi!`);
}

function openEditOrderModal(id) {
    const o = appState.orders.find(item => item.id === id);
    if (!o) return;
    document.getElementById('editOrderId').value = o.id;
    document.getElementById('editOrderTitle').value = o.title;
    document.getElementById('editOrderClient').value = o.client;
    document.getElementById('editOrderPhone').value = o.phone || '';
    document.getElementById('editOrderTotal').value = o.totalAmount || 0;
    document.getElementById('editOrderDeadline').value = o.deadline || todayStr();
    document.getElementById('editOrderLat').value = o.lat || '';
    document.getElementById('editOrderLng').value = o.lng || '';
    document.getElementById('editOrderNote').value = o.note || '';
    document.getElementById('editOrderMapWrap').classList.add('hidden');

    const checks = document.getElementById('editOrderWorkersChecks');
    checks.innerHTML = appState.workers.map(w => {
        const checked = (o.workerIds || []).includes(w.id) ? 'checked' : '';
        return `
            <label class="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-white/10 text-xs text-slate-200 cursor-pointer">
                <input type="checkbox" value="${w.id}" ${checked} class="edit-order-worker-cb accent-sky-400">
                <span>${w.name}</span>
            </label>
        `;
    }).join('');

    document.getElementById('editOrderModal').classList.remove('hidden');
}

function closeEditOrderModal() {
    document.getElementById('editOrderModal').classList.add('hidden');
}

document.getElementById('editOrderForm').addEventListener('submit', function (e) {
    e.preventDefault();
    const id = Number(document.getElementById('editOrderId').value);
    const o = appState.orders.find(item => item.id === id);
    if (!o) return;

    o.title = document.getElementById('editOrderTitle').value.trim();
    o.client = document.getElementById('editOrderClient').value.trim();
    o.phone = document.getElementById('editOrderPhone').value.trim();
    o.totalAmount = Number(document.getElementById('editOrderTotal').value) || 0;
    o.deadline = document.getElementById('editOrderDeadline').value;
    const latVal = parseFloat(document.getElementById('editOrderLat').value);
    const lngVal = parseFloat(document.getElementById('editOrderLng').value);
    o.lat = !isNaN(latVal) ? latVal : null;
    o.lng = !isNaN(lngVal) ? lngVal : null;
    o.note = document.getElementById('editOrderNote').value.trim();
    o.workerIds = Array.from(document.querySelectorAll('.edit-order-worker-cb:checked')).map(cb => Number(cb.value));

    saveState();
    closeEditOrderModal();
    renderOrdersList();
    showToast('✅ Zakaz ma’lumotlari yangilandi!');
});

function openOrderReceiptModal(id) {
    const o = appState.orders.find(item => item.id === id);
    if (!o) return;
    const oPaid = (o.payments || []).reduce((s, p) => s + Number(p.amount || 0), 0);
    const oRemain = Math.max(0, Number(o.totalAmount || 0) - oPaid);

    const rows = (o.payments || []).length
        ? o.payments.map((p, i) => `
            <div class="flex justify-between py-1.5 border-b border-white/10">
                <span>${i + 1}-to'lov (${p.date} ${p.time || ''}) — ${p.note}</span>
                <span class="font-bold text-emerald-300">+${formatMoney(p.amount)}</span>
            </div>`).join('')
        : '<p class="text-slate-400">Hali to‘lov kiritilmagan</p>';

    document.getElementById('orderReceiptContent').innerHTML = `
        <div class="p-3 rounded-2xl bg-slate-900/70 border border-white/10 space-y-1">
            <p class="text-sm font-bold text-white">${o.title}</p>
            <p class="text-slate-300">Mijoz: <strong>${o.client}</strong> ${o.phone ? `(${o.phone})` : ''}</p>
            <p class="text-slate-400">Topshirish sanasi: ${o.deadline}</p>
        </div>
        <div class="space-y-1">${rows}</div>
        <div class="p-3 rounded-2xl bg-emerald-500/15 border border-emerald-400/30 space-y-1">
            <div class="flex justify-between"><span>Kelishilgan jami summa:</span><strong>${formatMoney(o.totalAmount)}</strong></div>
            <div class="flex justify-between text-emerald-300"><span>Jami to‘langan:</span><strong>${formatMoney(oPaid)}</strong></div>
            <div class="flex justify-between text-amber-300"><span>Qolgan qoldiq:</span><strong>${formatMoney(oRemain)}</strong></div>
        </div>
    `;
    document.getElementById('orderReceiptModal').classList.remove('hidden');
}

function closeOrderReceiptModal() {
    document.getElementById('orderReceiptModal').classList.add('hidden');
}

function toggleOrderStatus(id) {
    const o = appState.orders.find(item => item.id === id);
    if (!o) return;
    o.status = o.status === 'done' ? 'progress' : 'done';
    saveState();
    renderOrdersList();
}

function deleteOrder(id) {
    appState.orders = appState.orders.filter(o => o.id !== id);
    saveState();
    renderOrdersList();
    showToast('🗑️ Zakaz o‘chirildi');
}

// ZAYAVKALAR VA BILDIRISHNOMALAR
function updateNotifBadge() {
    const pendingReqs = (appState.requests || []).filter(r => r.status === 'pending').length;
    const unreadNotifs = (appState.adminNotifications || []).filter(n => !n.read).length;
    const total = pendingReqs + unreadNotifs;
    const badge = document.getElementById('notifBadge');
    if (!badge) return;
    if (total > 0) {
        badge.textContent = total;
        badge.classList.remove('hidden');
    } else {
        badge.classList.add('hidden');
    }
}

function renderAdminNotifications() {
    const box = document.getElementById('adminNotificationsList');
    if (!box) return;
    (appState.adminNotifications || []).forEach(n => n.read = true);
    updateNotifBadge();

    let html = '';
    const reqs = appState.requests || [];
    if (reqs.length) {
        html += `<h4 class="text-xs font-bold text-amber-300 px-1">📝 Ishchilar zayavkalari (${reqs.length}):</h4>`;
        html += reqs.map(r => `
            <div class="liquid-card rounded-2xl p-3.5 space-y-2 border ${r.status === 'pending' ? 'border-amber-400/35' : 'border-white/10'}">
                <div class="flex items-center justify-between text-xs">
                    <span class="font-bold text-white">${r.workerName} • <span class="text-sky-300">${r.type}</span></span>
                    <span class="text-[11px] px-2 py-0.5 rounded-full ${r.status === 'approved' ? 'bg-emerald-500/20 text-emerald-300' : r.status === 'rejected' ? 'bg-rose-500/20 text-rose-300' : 'bg-amber-500/20 text-amber-300'}">
                        ${r.status === 'approved' ? '✅ Tasdiqlandi' : r.status === 'rejected' ? '❌ Rad etildi' : '⏳ Kutilmoqda'}
                    </span>
                </div>
                ${r.amount > 0 ? `<p class="text-xs font-bold text-emerald-400">So‘ralgan summa: ${formatMoney(r.amount)}</p>` : ''}
                <p class="text-xs text-slate-300">${r.reason}</p>
                <p class="text-[10px] text-slate-400">${r.date} ${r.time}</p>
                ${r.status === 'pending' ? `
                    <div class="flex gap-2 pt-1">
                        <button onclick="handleWorkerRequest(${r.id}, 'approved')" class="flex-1 py-2 rounded-xl liquid-btn-green text-xs font-bold text-white">✅ Tasdiqlash</button>
                        <button onclick="handleWorkerRequest(${r.id}, 'rejected')" class="flex-1 py-2 rounded-xl liquid-btn-red text-xs font-bold text-white">❌ Rad etish</button>
                    </div>
                ` : ''}
            </div>
        `).join('');
    }

    const notifs = appState.adminNotifications || [];
    if (notifs.length) {
        html += `<h4 class="text-xs font-bold text-sky-300 px-1 pt-2">🔔 Oxirgi harakatlar:</h4>`;
        html += notifs.slice(0, 30).map(n => `
            <div class="liquid-card rounded-2xl p-3 flex items-center justify-between gap-2 text-xs">
                <div>
                    <p class="font-bold text-white">${n.workerName}</p>
                    <p class="text-[11px] text-slate-300 mt-0.5">${n.message}</p>
                </div>
                <span class="text-[10px] text-slate-400 shrink-0">${n.date}<br>${n.time}</span>
            </div>
        `).join('');
    }

    if (!html) {
        html = `<div class="liquid-card rounded-2xl p-6 text-center text-xs text-slate-400">Hozircha yangi zayavka yoki xabarnomalar yo‘q</div>`;
    }
    box.innerHTML = html;
}

function handleWorkerRequest(reqId, status) {
    const req = appState.requests.find(r => r.id === reqId);
    if (!req) return;
    req.status = status;
    if (status === 'approved' && req.type === "Avans so'rovi" && req.amount > 0) {
        appState.financeLogs.unshift({
            id: Date.now(),
            type: 'advance',
            workerId: req.workerId,
            amount: req.amount,
            note: `Tasdiqlangan avans zayavkasi: ${req.reason}`,
            date: todayStr()
        });
    }
    saveState();
    renderAdminNotifications();
    renderFinanceSection();
    showToast(status === 'approved' ? '✅ Zayavka tasdiqlandi!' : '❌ Zayavka rad etildi!');
}

function clearAdminNotifications() {
    appState.adminNotifications = [];
    saveState();
    renderAdminNotifications();
    showToast('🧹 Bildirishnomalar tozalandi');
}

// E'LONLAR VA ICHKI CHAT
function publishAnnouncement() {
    const inp = document.getElementById('adminAnnouncementInput');
    const text = inp.value.trim();
    if (!text) return;
    appState.announcements.unshift({
        id: Date.now(),
        text,
        author: currentUser.name,
        date: todayStr(),
        time: nowTimeStr()
    });
    inp.value = '';
    saveState();
    renderAdminAnnouncements();
    showToast('📢 E’lon barcha ishchilarga yuborildi!');
}

function clearAnnouncements() {
    appState.announcements = [];
    saveState();
    renderAdminAnnouncements();
}

function renderAdminAnnouncements() {
    const box = document.getElementById('adminAnnouncementsList');
    if (!box) return;
    const list = appState.announcements || [];
    box.innerHTML = list.slice(0, 5).map(a => `
        <div class="p-2.5 rounded-xl bg-amber-500/10 border border-amber-400/20 text-xs flex items-center justify-between gap-2">
            <span class="text-amber-100">📢 ${a.text}</span>
            <span class="text-[10px] text-amber-300/80 shrink-0">${a.date} ${a.time}</span>
        </div>
    `).join('');
}

function populateChatWorkers() {
    const sel = document.getElementById('adminChatWorkerSelect');
    if (!sel) return;
    const prev = sel.value;
    sel.innerHTML = appState.workers.map(w => `<option value="${w.id}">${w.name}</option>`).join('');
    if (prev && appState.workers.some(w => String(w.id) === String(prev))) sel.value = prev;
}

function switchAdminChatMode(mode) {
    adminChatMode = mode;
    document.getElementById('adminChatTabGroup').classList.toggle('nav-active', mode === 'group');
    document.getElementById('adminChatTabDirect').classList.toggle('nav-active', mode === 'direct');
    document.getElementById('adminChatWorkerSelect').classList.toggle('hidden', mode !== 'direct');
    renderChatMessages('admin');
}

function switchWorkerChatMode(mode) {
    workerChatMode = mode;
    document.getElementById('workerChatTabGroup').classList.toggle('nav-active', mode === 'group');
    document.getElementById('workerChatTabDirect').classList.toggle('nav-active', mode === 'direct');
    renderChatMessages('worker');
}

function setChatReply(who, msgId) {
    const msg = (appState.messages || []).find(m => m.id === msgId);
    if (!msg) return;
    const previewText = msg.type === 'image' ? '📷 Rasm' : msg.type === 'video' ? '🎥 Video' : msg.type === 'audio' ? '🎤 Ovozli xabar' : msg.content;
    activeReplyTarget[who] = { id: msg.id, senderName: msg.senderName, text: previewText };
    document.getElementById(`${who}ReplyAuthor`).textContent = `↩️ ${msg.senderName} ga javob`;
    document.getElementById(`${who}ReplyText`).textContent = previewText;
    document.getElementById(`${who}ReplyPreview`).classList.remove('hidden');
    document.getElementById(`${who}ChatInput`).focus();
}

function cancelChatReply(who) {
    activeReplyTarget[who] = null;
    const box = document.getElementById(`${who}ReplyPreview`);
    if (box) box.classList.add('hidden');
}

function deleteChatMessage(msgId, who) {
    appState.messages = (appState.messages || []).filter(m => m.id !== msgId);
    saveState();
    renderChatMessages(who);
    showToast('🗑️ Xabar o‘chirildi');
}

function updateChatUnreadBadges() {
    const unread = Math.max(0, (appState.messages || []).length - lastChatCount);
    ['adminChatUnreadBadge', 'workerChatUnreadBadge'].forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        if (unread > 0) {
            el.textContent = unread;
            el.classList.remove('hidden');
        } else {
            el.classList.add('hidden');
        }
    });
}

function renderChatMessages(who) {
    const isAdminView = who === 'admin';
    const box = document.getElementById(isAdminView ? 'adminChatMessagesBox' : 'workerChatMessagesBox');
    if (!box) return;

    const mode = isAdminView ? adminChatMode : workerChatMode;
    const selectedWId = isAdminView ? Number(document.getElementById('adminChatWorkerSelect').value) : currentUser.id;

    const list = (appState.messages || []).filter(m => {
        if (mode === 'group') return m.channel === 'group';
        return m.channel === 'direct' && Number(m.workerId) === Number(selectedWId);
    });

    if (!list.length) {
        box.innerHTML = `<div class="h-full flex items-center justify-center text-xs text-slate-400">Hozircha xabarlar yo‘q. Birinchi xabarni yozing!</div>`;
        return;
    }

    box.innerHTML = list.map(m => {
        const isMine = isAdminView ? (m.senderRole === 'admin' || m.senderRole === 'prorab') : (Number(m.senderId) === Number(currentUser.id));
        const capHtml = m.caption ? `<p class="text-xs leading-relaxed break-words whitespace-pre-wrap mt-1.5">${m.caption}</p>` : '';
        let contentHtml = `<p class="text-xs leading-relaxed break-words whitespace-pre-wrap">${m.content}</p>`;
        if (m.type === 'image') contentHtml = `<img src="${m.content}" onclick="window.open(this.src,'_blank')" class="max-h-44 rounded-xl mt-1 cursor-pointer border border-white/10">${capHtml}`;
        else if (m.type === 'video') contentHtml = `<video src="${m.content}" controls class="max-h-44 rounded-xl mt-1"></video>${capHtml}`;
        else if (m.type === 'audio') contentHtml = `<audio src="${m.content}" controls class="w-48 h-8 mt-1"></audio>${capHtml}`;

        const replyQuoteHtml = m.replyTo
            ? `<div class="mb-1.5 px-2 py-1 rounded-lg bg-black/25 border-l-2 border-sky-300 text-[10px]">
                   <p class="font-bold text-sky-200">${m.replyTo.senderName}</p>
                   <p class="text-slate-200 truncate">${m.replyTo.text}</p>
               </div>`
            : '';

        const avatarChar = (m.senderName || '?').charAt(0).toUpperCase();

        return `
            <div class="flex items-end gap-2 ${isMine ? 'justify-end' : 'justify-start'}">
                ${!isMine ? `<div class="w-7 h-7 rounded-full bg-gradient-to-br from-emerald-500 to-teal-700 text-white text-[11px] font-bold flex items-center justify-center shrink-0">${avatarChar}</div>` : ''}
                <div class="max-w-[78%] rounded-2xl px-3 py-2 ${isMine ? 'bg-gradient-to-br from-sky-600/80 to-blue-700/80 text-white rounded-br-sm' : 'bg-white/10 text-slate-100 rounded-bl-sm'}">
                    <div class="flex items-center justify-between gap-3 mb-0.5">
                        <span class="text-[10px] font-bold ${isMine ? 'text-sky-200' : 'text-emerald-300'}">${m.senderName}</span>
                        <div class="flex items-center gap-1.5">
                            <button type="button" onclick="setChatReply('${who}', ${m.id})" title="Javob berish" class="text-[10px] text-slate-300 hover:text-white">↩️</button>
                            ${isMine ? `<button type="button" onclick="deleteChatMessage(${m.id}, '${who}')" title="O'chirish" class="text-[10px] text-rose-300 hover:text-rose-200">🗑️</button>` : ''}
                        </div>
                    </div>
                    ${replyQuoteHtml}
                    ${contentHtml}
                    <div class="text-right text-[9px] mt-1 ${isMine ? 'text-sky-200/80' : 'text-slate-400'}">
                        ${m.time} ${isMine ? '<span class="text-sky-300 font-bold ml-0.5">✓✓</span>' : ''}
                    </div>
                </div>
            </div>
        `;
    }).join('');

    box.scrollTop = box.scrollHeight;
}

function sendChatText(who) {
    const inp = document.getElementById(who === 'admin' ? 'adminChatInput' : 'workerChatInput');
    const text = inp.value.trim();
    if (!text) return;
    pushChatMessage(who, 'text', text);
    inp.value = '';
}

function prepareWorkProofMedia(type, input) {
    if (!input || !input.files || !input.files[0]) return;
    const file = input.files[0];
    if (type === 'video' && file.size > 12 * 1024 * 1024) {
        showToast('⚠️ Video hajmi 12 MB dan kichik bo‘lishi kerak!');
        input.value = '';
        return;
    }
    const reader = new FileReader();
    reader.onload = () => {
        if (type === 'image') {
            const img = new Image();
            img.onload = () => {
                const canvas = document.createElement('canvas');
                const maxW = 960;
                const scale = Math.min(1, maxW / img.width);
                canvas.width = Math.round(img.width * scale);
                canvas.height = Math.round(img.height * scale);
                canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
                showWorkProofPreview('image', canvas.toDataURL('image/jpeg', 0.78));
            };
            img.src = reader.result;
        } else {
            showWorkProofPreview('video', reader.result);
        }
        input.value = '';
    };
    reader.readAsDataURL(file);
}

function showWorkProofPreview(type, dataUrl) {
    pendingWorkProof = { type, content: dataUrl };
    const box = document.getElementById('workProofPreviewBox');
    const label = document.getElementById('workProofPreviewLabel');
    const contentWrap = document.getElementById('workProofPreviewContent');
    const capInput = document.getElementById('workProofCaptionInput');
    if (!box || !label || !contentWrap) return;

    if (capInput) capInput.value = '';
    if (type === 'image') {
        label.textContent = '📷 Bajarilgan ish rasmi tayyor';
        contentWrap.innerHTML = `<img src="${dataUrl}" class="max-h-44 rounded-xl border border-white/15">`;
    } else {
        label.textContent = '🎥 Bajarilgan ish videosi tayyor';
        contentWrap.innerHTML = `<video src="${dataUrl}" controls class="max-h-44 rounded-xl border border-white/15"></video>`;
    }
    box.classList.remove('hidden');
}

function cancelWorkProofMedia() {
    pendingWorkProof = null;
    const box = document.getElementById('workProofPreviewBox');
    const contentWrap = document.getElementById('workProofPreviewContent');
    const capInput = document.getElementById('workProofCaptionInput');
    if (box) box.classList.add('hidden');
    if (contentWrap) contentWrap.innerHTML = '';
    if (capInput) capInput.value = '';
}

function confirmSendWorkProof() {
    if (!pendingWorkProof || !currentUser || currentUser.role !== 'worker') return;
    const capInput = document.getElementById('workProofCaptionInput');
    const userNote = capInput ? capInput.value.trim() : '';
    const fullCaption = `📸 Bajarilgan ish hisoboti (${currentUser.name} • ${todayStr()})${userNote ? ':\n' + userNote : ''}`;

    appState.messages.push({
        id: Date.now(),
        channel: 'group',
        workerId: currentUser.id,
        senderRole: 'worker',
        senderId: currentUser.id,
        senderName: currentUser.name,
        type: pendingWorkProof.type,
        content: pendingWorkProof.content,
        caption: fullCaption,
        time: nowTimeStr()
    });

    pushAdminNotification(
        'work_proof',
        currentUser.name,
        `${pendingWorkProof.type === 'video' ? '🎥 Video' : '📷 Rasm'} atchot yubordi${userNote ? ': ' + userNote : ''}`
    );

    saveState();
    cancelWorkProofMedia();
    renderChatMessages('worker');
    showToast('✅ Bajarilgan ish hisoboti Boshliqqa yuborildi!');
}

function showPendingMediaPreview(who, type, dataUrl) {
    pendingChatMedia[who] = { type, content: dataUrl };
    const box = document.getElementById(`${who}MediaPreviewBox`);
    const label = document.getElementById(`${who}MediaPreviewLabel`);
    const contentWrap = document.getElementById(`${who}MediaPreviewContent`);
    const capInput = document.getElementById(`${who}MediaCaptionInput`);
    if (!box || !label || !contentWrap) return;

    if (capInput) capInput.value = '';
    if (type === 'image') {
        label.textContent = '📷 Rasm jo‘natishga tayyor';
        contentWrap.innerHTML = `<img src="${dataUrl}" class="max-h-44 rounded-xl border border-white/15">`;
    } else if (type === 'video') {
        label.textContent = '🎥 Video jo‘natishga tayyor';
        contentWrap.innerHTML = `<video src="${dataUrl}" controls class="max-h-44 rounded-xl border border-white/15"></video>`;
    } else if (type === 'audio') {
        label.textContent = '🎤 Ovozli xabar jo‘natishga tayyor';
        contentWrap.innerHTML = `<audio src="${dataUrl}" controls class="w-full h-9"></audio>`;
    }
    box.classList.remove('hidden');
}

function cancelPendingMedia(who) {
    pendingChatMedia[who] = null;
    const box = document.getElementById(`${who}MediaPreviewBox`);
    const contentWrap = document.getElementById(`${who}MediaPreviewContent`);
    const capInput = document.getElementById(`${who}MediaCaptionInput`);
    if (box) box.classList.add('hidden');
    if (contentWrap) contentWrap.innerHTML = '';
    if (capInput) capInput.value = '';
}

function confirmSendPendingMedia(who) {
    const item = pendingChatMedia[who];
    if (!item) return;
    const capInput = document.getElementById(`${who}MediaCaptionInput`);
    const caption = capInput ? capInput.value.trim() : '';
    pushChatMessage(who, item.type, item.content, caption);
    cancelPendingMedia(who);
    showToast('✅ Yuborildi!');
}

function prepareChatMedia(who, type, input) {
    if (!input || !input.files || !input.files[0]) return;
    const file = input.files[0];
    if (type === 'video' && file.size > 12 * 1024 * 1024) {
        showToast('⚠️ Video hajmi 12 MB dan kichik bo‘lishi kerak!');
        input.value = '';
        return;
    }
    const reader = new FileReader();
    reader.onload = () => {
        if (type === 'image') {
            const img = new Image();
            img.onload = () => {
                const canvas = document.createElement('canvas');
                const maxW = 960;
                const scale = Math.min(1, maxW / img.width);
                canvas.width = Math.round(img.width * scale);
                canvas.height = Math.round(img.height * scale);
                canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
                showPendingMediaPreview(who, 'image', canvas.toDataURL('image/jpeg', 0.78));
            };
            img.src = reader.result;
        } else {
            showPendingMediaPreview(who, 'video', reader.result);
        }
        input.value = '';
    };
    reader.readAsDataURL(file);
}

async function toggleVoiceRecord(who) {
    const btn = document.getElementById(who === 'admin' ? 'adminVoiceBtn' : 'workerVoiceBtn');
    if (!isRecording) {
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            mediaRecorder = new MediaRecorder(stream);
            audioChunks = [];
            mediaRecorder.ondataavailable = e => audioChunks.push(e.data);
            mediaRecorder.onstop = () => {
                const blob = new Blob(audioChunks, { type: 'audio/webm' });
                const reader = new FileReader();
                reader.onload = () => showPendingMediaPreview(who, 'audio', reader.result);
                reader.readAsDataURL(blob);
                stream.getTracks().forEach(t => t.stop());
            };
            mediaRecorder.start();
            isRecording = true;
            btn.classList.add('bg-rose-600', 'text-white', 'animate-pulse');
            showToast('🎤 Ovoz yozilmoqda... Tugatish uchun yana 🎤 bosing');
        } catch (e) {
            showToast('❌ Mikrofon ruxsati berilmadi');
        }
    } else {
        mediaRecorder.stop();
        isRecording = false;
        btn.classList.remove('bg-rose-600', 'text-white', 'animate-pulse');
    }
}

function pushChatMessage(who, type, content, caption = '') {
    const isAdmin = who === 'admin';
    const channel = isAdmin ? adminChatMode : workerChatMode;
    const workerId = isAdmin ? Number(document.getElementById('adminChatWorkerSelect').value) : currentUser.id;
    const senderName = currentUser.name;
    const replyObj = activeReplyTarget[who] ? { ...activeReplyTarget[who] } : null;

    appState.messages.push({
        id: Date.now(),
        channel,
        workerId,
        senderRole: currentUser.role,
        senderId: currentUser.id || 0,
        senderName,
        type,
        content,
        caption,
        replyTo: replyObj,
        time: nowTimeStr()
    });

    if (appState.messages.length > 80) {
        appState.messages = appState.messages.slice(-80);
    }
    lastChatCount = appState.messages.length;
    cancelChatReply(who);
    saveState();
    renderChatMessages(who);
}

// SOZLAMALAR
function renderSettingsSection() {
    document.getElementById('setAdminLogin').value = appState.credentials.admin.login;
    document.getElementById('setAdminPass').value = appState.credentials.admin.pass;
    document.getElementById('setProrabLogin').value = appState.credentials.prorab.login;
    document.getElementById('setProrabPass').value = appState.credentials.prorab.pass;
    renderWorkersManageList();
}

function saveRoleCredentials() {
    const aL = document.getElementById('setAdminLogin').value.trim();
    const aP = document.getElementById('setAdminPass').value.trim();
    const pL = document.getElementById('setProrabLogin').value.trim();
    const pP = document.getElementById('setProrabPass').value.trim();
    if (!aL || !aP || !pL || !pP) {
        showToast('⚠️ Barcha login va parollarni to‘ldiring!');
        return;
    }
    appState.credentials.admin.login = aL;
    appState.credentials.admin.pass = aP;
    appState.credentials.prorab.login = pL;
    appState.credentials.prorab.pass = pP;
    saveState();
    showToast('✅ Boshliq va Prorab login/parollari saqlandi!');
}

document.getElementById('addWorkerForm').addEventListener('submit', function (e) {
    e.preventDefault();
    const name = document.getElementById('newWorkerName').value.trim();
    const login = document.getElementById('newWorkerLogin').value.trim();
    const pass = document.getElementById('newWorkerPass').value.trim();
    const monthlySalary = Number(document.getElementById('newWorkerSalary').value) || 0;

    if (!name || !login || !pass) {
        showToast('⚠️ Ism, login va parolni kiriting!');
        return;
    }

    if (appState.workers.some(w => String(w.login || '').toLowerCase() === login.toLowerCase())) {
        showToast('❌ Bu login band! Boshqa login yozing.');
        return;
    }

    appState.workers.push({
        id: Date.now(),
        name,
        login,
        pass,
        salaryHistory: [{ effectiveDate: todayStr(), monthlySalary }],
        lastGps: null
    });
    saveState();
    e.target.reset();
    renderWorkersManageList();
    showToast(`✅ ${name} qo‘shildi!`);
});

function renderWorkersManageList() {
    const box = document.getElementById('workersManageList');
    if (!box) return;
    box.innerHTML = appState.workers.map(w => {
        const curSalary = getSalaryForDate(w, todayStr());
        const daily = getDailyRate(w, todayStr());
        return `
            <div class="liquid-card rounded-3xl p-4 space-y-2.5">
                <div class="flex items-center justify-between gap-2">
                    <div>
                        <h5 class="text-sm font-bold text-white">${w.name}</h5>
                        <p class="text-[11px] text-slate-400">Login: <span class="text-sky-300">${w.login}</span> • Parol: <span class="text-amber-300">${w.pass}</span></p>
                        <p class="text-xs font-semibold text-emerald-400 mt-0.5">Oylik: ${formatMoney(curSalary)} (Kunlik: ${formatMoney(daily)})</p>
                    </div>
                    <button onclick="deleteWorker(${w.id})" class="px-3 py-1.5 rounded-xl bg-rose-500/20 text-rose-300 text-xs font-semibold shrink-0">O‘chirish</button>
                </div>
                <div class="space-y-2 pt-1">
                    <div class="grid grid-cols-2 gap-2">
                        <input type="number" id="updSal-${w.id}" placeholder="Yangi oylik (so'm)" class="liquid-input w-full px-3 py-2 rounded-xl text-xs text-white">
                        <input type="date" id="updDate-${w.id}" value="${todayStr()}" class="liquid-input w-full px-3 py-2 rounded-xl text-xs text-white">
                    </div>
                    <button onclick="updateWorkerSalaryModal(${w.id})" class="w-full py-2 rounded-xl bg-emerald-500/20 border border-emerald-400/30 text-emerald-200 text-xs font-semibold">
                        💾 Oylikni yangilash
                    </button>
                </div>
            </div>
        `;
    }).join('');
}

function deleteWorker(id) {
    const w = appState.workers.find(item => item.id === id);
    appState.workers = appState.workers.filter(item => item.id !== id);
    saveState();
    renderWorkersManageList();
    showToast(`🗑️ ${w ? w.name : 'Ishchi'} o‘chirildi`);
}

function updateWorkerSalaryModal(workerId) {
    const w = appState.workers.find(item => item.id === workerId);
    if (!w) return;
    const newSal = Number(document.getElementById(`updSal-${workerId}`).value);
    const effDate = document.getElementById(`updDate-${workerId}`).value || todayStr();
    if (!newSal || newSal <= 0) {
        showToast('⚠️ Yangi oylik summasini kiriting!');
        return;
    }
    w.salaryHistory = (w.salaryHistory || []).filter(h => h.effectiveDate !== effDate);
    w.salaryHistory.push({ effectiveDate: effDate, monthlySalary: newSal });
    saveState();
    renderWorkersManageList();
    showToast(`✅ ${w.name} uchun ${effDate} dan oylik ${formatMoney(newSal)} qilib belgilandi!`);
}

// KASSA & HISOB-KITOB
document.getElementById('financeType').addEventListener('change', function () {
    const needWorker = ['advance', 'penalty', 'bonus'].includes(this.value);
    document.getElementById('financeWorkerSelect').classList.toggle('hidden', !needWorker);
});

document.getElementById('financeForm').addEventListener('submit', function (e) {
    e.preventDefault();
    const type = document.getElementById('financeType').value;
    const needWorker = ['advance', 'penalty', 'bonus'].includes(type);
    const workerId = needWorker ? Number(document.getElementById('financeWorkerSelect').value) : null;
    const amount = Number(document.getElementById('financeAmount').value) || 0;
    const note = document.getElementById('financeNote').value.trim();

    if (amount <= 0) {
        showToast('⚠️ Summani kiriting!');
        return;
    }

    appState.financeLogs.unshift({
        id: Date.now(),
        type,
        workerId,
        amount,
        note,
        date: todayStr()
    });
    saveState();
    e.target.reset();
    document.getElementById('financeWorkerSelect').classList.add('hidden');
    renderFinanceSection();
    showToast('✅ Moliyaviy amaliyot saqlandi!');
});

function getWorkerBalance(worker, year, month) {
    const prefix = `${year}-${String(month + 1).padStart(2, '0')}`;
    let totalDays = 0;
    let earned = 0;

    Object.keys(appState.attendance).forEach(dateStr => {
        if (dateStr.startsWith(prefix) && appState.attendance[dateStr][worker.id]) {
            const rate = Number(appState.attendance[dateStr][worker.id].rate) || 0;
            totalDays += rate;
            earned += getDailyRate(worker, dateStr) * rate;
        }
    });

    let advances = 0, penalties = 0, bonuses = 0;
    appState.financeLogs.forEach(log => {
        if (log.workerId === worker.id && log.date.startsWith(prefix)) {
            if (log.type === 'advance') advances += log.amount;
            if (log.type === 'penalty') penalties += log.amount;
            if (log.type === 'bonus') bonuses += log.amount;
        }
    });

    return {
        totalDays: +totalDays.toFixed(2),
        earned,
        advances,
        penalties,
        bonuses,
        balance: earned + bonuses - advances - penalties
    };
}

function deleteFinanceLog(logId) {
    appState.financeLogs = (appState.financeLogs || []).filter(l => l.id !== logId);
    saveState();
    renderFinanceSection();
    showToast('🗑️ Amaliyot o‘chirildi');
}

function renderFinanceSection() {
    const wSel = document.getElementById('financeWorkerSelect');
    if (wSel) {
        wSel.innerHTML = appState.workers.map(w => `<option value="${w.id}">${w.name}</option>`).join('');
    }

    const prefix = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}`;
    let kassaTotal = 0;
    let monthIncome = 0;
    let monthExpense = 0;

    (appState.financeLogs || []).forEach(log => {
        const amt = Number(log.amount || 0);
        if (log.type === 'income') {
            kassaTotal += amt;
            if (log.date && log.date.startsWith(prefix)) monthIncome += amt;
        } else if (log.type === 'expense' || log.type === 'advance') {
            kassaTotal -= amt;
            if (log.date && log.date.startsWith(prefix)) monthExpense += amt;
        }
    });

    let totalWorkersDue = 0;
    const summaryBox = document.getElementById('workersFinanceSummary');
    if (summaryBox) summaryBox.innerHTML = '';

    appState.workers.forEach(w => {
        const fin = getWorkerBalance(w, viewYear, viewMonth);
        totalWorkersDue += Math.max(0, fin.balance);

        if (summaryBox) {
            summaryBox.innerHTML += `
                <div class="liquid-card rounded-3xl p-4 space-y-2">
                    <div class="flex items-center justify-between gap-2">
                        <div>
                            <h5 class="text-sm font-bold text-white">${w.name}</h5>
                            <p class="text-[11px] text-slate-400">Ishlangan: ${fin.totalDays} kun • Hisoblangan: ${formatMoney(fin.earned)}</p>
                        </div>
                        <button onclick="openPayslipModal(${w.id})" class="px-2.5 py-1.5 rounded-xl bg-emerald-500/20 border border-emerald-400/30 text-emerald-300 text-[11px] font-bold shrink-0">
                            🧾 Hisobot
                        </button>
                    </div>
                    <div class="grid grid-cols-3 gap-1.5 text-center text-[11px] pt-1">
                        <div class="p-2 rounded-xl bg-white/5">
                            <span class="text-slate-400 block">Avans</span>
                            <strong class="text-amber-300">-${formatMoney(fin.advances)}</strong>
                        </div>
                        <div class="p-2 rounded-xl bg-white/5">
                            <span class="text-slate-400 block">Jarima</span>
                            <strong class="text-rose-400">-${formatMoney(fin.penalties)}</strong>
                        </div>
                        <div class="p-2 rounded-xl bg-white/5">
                            <span class="text-slate-400 block">Bonus</span>
                            <strong class="text-emerald-300">+${formatMoney(fin.bonuses)}</strong>
                        </div>
                    </div>
                    <div class="flex items-center justify-between pt-1.5 border-t border-white/10 text-xs">
                        <span class="text-slate-300">Qo‘lga tegadigan qoldiq:</span>
                        <strong class="text-sm ${fin.balance >= 0 ? 'text-emerald-400' : 'text-rose-400'}">${formatMoney(fin.balance)}</strong>
                    </div>
                </div>
            `;
        }
    });

    document.getElementById('kassaBalanceText').textContent = formatMoney(kassaTotal);
    document.getElementById('totalWorkersDueText').textContent = formatMoney(totalWorkersDue);

    const profitBox = document.getElementById('monthlyProfitSummary');
    if (profitBox) {
        const netProfit = monthIncome - monthExpense;
        profitBox.innerHTML = `
            <div class="p-2.5 rounded-2xl bg-emerald-500/10 border border-emerald-400/20">
                <p class="text-[10px] text-slate-400">Tushum</p>
                <p class="text-xs font-bold text-emerald-300 mt-0.5">+${formatMoney(monthIncome)}</p>
            </div>
            <div class="p-2.5 rounded-2xl bg-rose-500/10 border border-rose-400/20">
                <p class="text-[10px] text-slate-400">Chiqim / Avans</p>
                <p class="text-xs font-bold text-rose-300 mt-0.5">-${formatMoney(monthExpense)}</p>
            </div>
            <div class="p-2.5 rounded-2xl bg-sky-500/10 border border-sky-400/20">
                <p class="text-[10px] text-slate-400">Sof qoldiq</p>
                <p class="text-xs font-bold ${netProfit >= 0 ? 'text-sky-300' : 'text-rose-400'} mt-0.5">${formatMoney(netProfit)}</p>
            </div>
        `;
    }

    renderKassa7DayChart();

    const logsBox = document.getElementById('kassaTransactionsList');
    const countEl = document.getElementById('kassaHistoryCount');
    const allLogs = appState.financeLogs || [];
    if (countEl) countEl.textContent = `${allLogs.length} ta yozuv`;
    if (logsBox) {
        if (!allLogs.length) {
            logsBox.innerHTML = `<div class="liquid-card rounded-2xl p-4 text-center text-xs text-slate-400">Hozircha kassa amaliyotlari yo‘q</div>`;
        } else {
            const typeLabels = {
                income: { icon: '➕', color: 'text-emerald-400', sign: '+' },
                expense: { icon: '➖', color: 'text-rose-400', sign: '-' },
                advance: { icon: '💸', color: 'text-amber-300', sign: '-' },
                penalty: { icon: '⚠️', color: 'text-rose-300', sign: '-' },
                bonus: { icon: '🎁', color: 'text-sky-300', sign: '+' }
            };
            logsBox.innerHTML = allLogs.slice(0, 40).map(l => {
                const meta = typeLabels[l.type] || typeLabels.income;
                const wName = l.workerId ? (appState.workers.find(w => w.id === l.workerId)?.name || '') : '';
                return `
                    <div class="liquid-card rounded-2xl p-3 flex items-center justify-between gap-2 text-xs">
                        <div class="min-w-0">
                            <p class="font-semibold text-white truncate">${meta.icon} ${l.note}${wName ? ` (${wName})` : ''}</p>
                            <p class="text-[10px] text-slate-400 mt-0.5">${l.date}</p>
                        </div>
                        <div class="flex items-center gap-2 shrink-0">
                            <span class="font-bold ${meta.color}">${meta.sign}${formatMoney(l.amount)}</span>
                            <button onclick="deleteFinanceLog(${l.id})" class="px-2 py-1 rounded-lg bg-white/10 text-slate-400 hover:text-rose-300 text-[10px]">✕</button>
                        </div>
                    </div>
                `;
            }).join('');
        }
    }
}

function renderKassa7DayChart() {
    const chartBox = document.getElementById('kassa7DayChart');
    if (!chartBox) return;
    const days = [];
    for (let i = 6; i >= 0; i--) {
        const d = new Date();
        d.setDate(d.getDate() - i);
        const dStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        let inc = 0, exp = 0;
        (appState.financeLogs || []).forEach(l => {
            if (l.date === dStr) {
                if (l.type === 'income') inc += Number(l.amount || 0);
                else if (l.type === 'expense' || l.type === 'advance') exp += Number(l.amount || 0);
            }
        });
        days.push({ label: dStr.slice(8), inc, exp });
    }
    const maxVal = Math.max(1, ...days.map(d => Math.max(d.inc, d.exp)));
    chartBox.innerHTML = days.map(d => {
        const incH = Math.max(4, Math.round((d.inc / maxVal) * 76));
        const expH = Math.max(4, Math.round((d.exp / maxVal) * 76));
        return `
            <div class="flex flex-col items-center gap-1">
                <div class="flex items-end gap-1 h-20">
                    <div title="Tushum: ${formatMoney(d.inc)}" class="w-2.5 rounded-t bg-emerald-400" style="height:${incH}px"></div>
                    <div title="Chiqim: ${formatMoney(d.exp)}" class="w-2.5 rounded-t bg-rose-400" style="height:${expH}px"></div>
                </div>
                <span class="text-[10px] text-slate-400">${d.label}</span>
            </div>
        `;
    }).join('');
}

// PAYSLIP (RASMIY VEDOMOST)
function openPayslipModal(workerId) {
    const w = appState.workers.find(item => item.id === Number(workerId));
    if (!w) return;
    const months = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentyabr', 'Oktyabr', 'Noyabr', 'Dekabr'];
    const prefix = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}`;
    const fin = getWorkerBalance(w, viewYear, viewMonth);
    const monthly = getSalaryForDate(w, `${prefix}-01`);

    let totalHours = 0;
    Object.keys(appState.attendance).forEach(dateStr => {
        if (dateStr.startsWith(prefix) && appState.attendance[dateStr][w.id]) {
            totalHours += Number(appState.attendance[dateStr][w.id].hours || 0);
        }
    });

    document.getElementById('payslipMonthLabel').textContent = `${w.name} • ${months[viewMonth]} ${viewYear}`;
    document.getElementById('payslipBody').innerHTML = `
        <div class="p-3 rounded-2xl bg-slate-900/70 border border-white/10 space-y-1.5">
            <div class="flex justify-between"><span class="text-slate-400">Xodim:</span><strong class="text-white">${w.name}</strong></div>
            <div class="flex justify-between"><span class="text-slate-400">Oylik stavka:</span><strong class="text-white">${formatMoney(monthly)}</strong></div>
            <div class="flex justify-between"><span class="text-slate-400">Ishlangan kun / soat:</span><strong class="text-sky-300">${fin.totalDays} kun (${+totalHours.toFixed(1)} soat)</strong></div>
            <div class="flex justify-between"><span class="text-slate-400">Hisoblangan ish haqi:</span><strong class="text-emerald-300">${formatMoney(fin.earned)}</strong></div>
            <div class="flex justify-between"><span class="text-slate-400">Bonus / Mukofot:</span><strong class="text-emerald-400">+${formatMoney(fin.bonuses)}</strong></div>
            <div class="flex justify-between"><span class="text-slate-400">Olingan avanslar:</span><strong class="text-amber-300">-${formatMoney(fin.advances)}</strong></div>
            <div class="flex justify-between"><span class="text-slate-400">Jarimalar:</span><strong class="text-rose-400">-${formatMoney(fin.penalties)}</strong></div>
        </div>
        <div class="p-3.5 rounded-2xl bg-emerald-500/15 border border-emerald-400/35 flex items-center justify-between">
            <span class="font-bold text-emerald-200">Qo‘lga tegadigan yakuniy summa:</span>
            <span class="text-base font-extrabold text-emerald-300">${formatMoney(fin.balance)}</span>
        </div>
    `;
    document.getElementById('payslipModal').classList.remove('hidden');
}

function closePayslipModal() {
    document.getElementById('payslipModal').classList.add('hidden');
}

// ISHCHI PANELI FUNKSIYALARI
function openWorkerTab(tabName) {
    currentWorkerTab = tabName;
    ['hisob', 'zakaz', 'zayavka', 'chat'].forEach(t => {
        const sec = document.getElementById(`worker-${t}`);
        if (sec) sec.classList.add('hidden');
    });
    const active = document.getElementById(`worker-${tabName}`);
    if (active) active.classList.remove('hidden');

    document.querySelectorAll('.worker-tab-btn').forEach(btn => {
        btn.classList.toggle('nav-active', btn.dataset.wtab === tabName);
    });

    if (tabName === 'chat') {
        lastChatCount = (appState.messages || []).length;
        updateChatUnreadBadges();
        renderChatMessages('worker');
    }
}

function renderWorkerAll() {
    if (!currentUser || currentUser.role !== 'worker') return;
    renderWorkerAnnouncementsBanner();
    updateWorkerPlanUI();
    updateWorkerShiftUI();
    renderWorkerFinanceAndHistory();
    renderWorkerOrders();
    renderWorkerRequests();
    if (currentWorkerTab === 'chat') {
        lastChatCount = (appState.messages || []).length;
        renderChatMessages('worker');
    }
    updateChatUnreadBadges();
}

function renderWorkerAnnouncementsBanner() {
    const box = document.getElementById('workerAnnouncementsBanner');
    if (!box) return;
    const list = appState.announcements || [];
    if (!list.length) {
        box.classList.add('hidden');
        return;
    }
    box.classList.remove('hidden');
    box.innerHTML = list.slice(0, 3).map(a => `
        <div class="p-3 rounded-2xl bg-amber-500/15 border border-amber-400/35 text-xs flex items-center justify-between gap-2">
            <span class="text-amber-100 font-medium">📢 ${a.text}</span>
            <span class="text-[10px] text-amber-300 shrink-0">${a.time}</span>
        </div>
    `).join('');
}

function selectDailyPlan(choice) {
    if (!currentUser || currentUser.role !== 'worker') return;
    const today = todayStr();
    if (!appState.dailyPlans[today]) appState.dailyPlans[today] = {};
    appState.dailyPlans[today][currentUser.id] = choice;
    pushAdminNotification(
        'plan',
        currentUser.name,
        choice === 'yes' ? '✅ Bugun ishga chiqishini tasdiqladi' : '❌ Bugun ishga chiqmasligini bildirdi'
    );
    saveState();
    updateWorkerPlanUI();
    showToast(choice === 'yes' ? '✅ Bugun ishga chiqishingiz belgilandi' : '❌ Bugun chiqmasligingiz belgilandi');
}

function updateWorkerPlanUI() {
    const today = todayStr();
    const choice = (appState.dailyPlans[today] || {})[currentUser.id];
    const statusEl = document.getElementById('workerDailyPlanStatus');
    const yesBtn = document.getElementById('planYesBtn');
    const noBtn = document.getElementById('planNoBtn');
    if (!statusEl || !yesBtn || !noBtn) return;

    yesBtn.className = 'py-2.5 rounded-xl border text-xs font-semibold transition ' +
        (choice === 'yes' ? 'liquid-btn-green border-emerald-300 text-white' : 'bg-white/10 border-white/15 text-white');
    noBtn.className = 'py-2.5 rounded-xl border text-xs font-semibold transition ' +
        (choice === 'no' ? 'liquid-btn-red border-rose-300 text-white' : 'bg-white/10 border-white/15 text-white');
    statusEl.textContent = choice === 'yes' ? '✅ Chiqaman' : choice === 'no' ? '❌ Chiqmayman' : 'Tanlanmagan';
}

function updateWorkerShiftUI() {
    const today = todayStr();
    const rec = (appState.attendance[today] || {})[currentUser.id];
    const segs = getRecordSegments(rec);
    const activeSeg = segs.find(s => s.checkIn && !s.checkOut);
    const hasCompletedSeg = segs.some(s => s.checkIn && s.checkOut);

    const badge = document.getElementById('workerGpsStatusBadge');
    const timeline = document.getElementById('workerShiftTimeline');
    const btnIn = document.getElementById('btnCheckIn');

    if (activeSeg) {
        badge.textContent = `🟢 Ish jarayonida (${activeSeg.checkIn} dan)`;
        badge.className = 'text-[11px] px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/30';
        btnIn.innerHTML = `<span class="text-base">🟢</span><span>Ishga keldim</span>`;
    } else if (hasCompletedSeg) {
        badge.textContent = `✅ ${rec.rate || 0} kun (${rec.hours || 0} soat)`;
        badge.className = 'text-[11px] px-2.5 py-0.5 rounded-full bg-sky-500/20 text-sky-300 border border-sky-400/30';
        btnIn.innerHTML = `<span class="text-base">🔄</span><span>Qo‘shimcha ish (2-smena)</span>`;
    } else {
        badge.textContent = 'Kutilmoqda';
        badge.className = 'text-[11px] px-2.5 py-0.5 rounded-full bg-slate-800 text-slate-300';
        btnIn.innerHTML = `<span class="text-base">🟢</span><span>Ishga keldim</span>`;
    }

    if (segs.length > 0) {
        timeline.classList.remove('hidden');
        timeline.innerHTML = segs.map((s, idx) =>
            `<div>⏰ ${segs.length > 1 ? (idx + 1) + '-smena: ' : 'Ish vaqti: '}<strong>${s.checkIn}</strong> – <strong>${s.checkOut || 'davom etmoqda...'}</strong></div>`
        ).join('');
    } else {
        timeline.classList.add('hidden');
    }
}

function startWorkerLiveClock() {
    clearInterval(window._workerClockTimer);
    const tick = () => {
        const now = new Date();
        const clockEl = document.getElementById('workerLiveClock');
        const timerEl = document.getElementById('workerWorkTimerDisplay');
        if (clockEl) {
            clockEl.textContent = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
        }
        if (timerEl && currentUser && currentUser.role === 'worker') {
            const rec = (appState.attendance[todayStr()] || {})[currentUser.id];
            const segs = getRecordSegments(rec);
            let totalSec = 0;
            const nowSec = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
            segs.forEach(s => {
                if (s.checkIn) {
                    const inSec = (timeToMinutes(s.checkIn) || 0) * 60;
                    const outSec = s.checkOut ? (timeToMinutes(s.checkOut) || 0) * 60 : nowSec;
                    if (outSec >= inSec) totalSec += (outSec - inSec);
                }
            });
            timerEl.textContent = formatDurationClock(totalSec);
        }
    };
    tick();
    window._workerClockTimer = setInterval(tick, 1000);
}

function workerCheckInGPS() {
    if (!currentUser || currentUser.role !== 'worker') return;
    const today = todayStr();
    if (!appState.attendance[today]) appState.attendance[today] = {};
    const existing = appState.attendance[today][currentUser.id];
    const segs = getRecordSegments(existing);
    if (segs.some(s => s.checkIn && !s.checkOut)) {
        showToast('⚠️ Siz allaqachon ishdasiz! Avval "Ishdan ketdim" ni bosing.');
        return;
    }
    const isSecondShift = segs.length > 0;

    const completeCheckIn = (lat, lng, distance) => {
        const t = nowTimeStr();
        const updatedSegs = [...segs, { checkIn: t, checkOut: null }];
        appState.attendance[today][currentUser.id] = {
            ...(existing || {}),
            checkIn: existing?.checkIn || t,
            checkOut: null,
            sessions: updatedSegs,
            locked: false
        };

        const wObj = appState.workers.find(w => w.id === currentUser.id);
        if (wObj && lat !== null) {
            wObj.lastGps = {
                type: isSecondShift ? '2-smena kirish' : 'Ishga keldi',
                lat,
                lng,
                distance: Math.round(distance),
                date: today,
                time: t
            };
        }

        pushAdminNotification(
            'checkin',
            currentUser.name,
            `${isSecondShift ? '🔄 Qo‘shimcha 2-smenani' : '🟢 Ishga keldi'} (${t}) boshladi`
        );
        saveState();
        updateWorkerShiftUI();
        showToast(isSecondShift ? `🔄 2-smena boshlandi (${t})!` : `🟢 Ishga keldingiz (${t})!`);
    };

    if (!navigator.geolocation) {
        completeCheckIn(null, null, 0);
        return;
    }

    showToast('📡 GPS joylashuv tekshirilmoqda...');
    navigator.geolocation.getCurrentPosition(pos => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        const { lat: wLat, lng: wLng, radius } = appState.workLocation;
        let minDist = getDistanceMeters(lat, lng, wLat, wLng);

        (appState.orders || []).forEach(o => {
            if (o.status !== 'done' && o.lat && o.lng && (o.workerIds || []).includes(currentUser.id)) {
                const d = getDistanceMeters(lat, lng, o.lat, o.lng);
                if (d < minDist) minDist = d;
            }
        });

        if (!isSecondShift && minDist > (radius || 250)) {
            showToast(`❌ Siz ish joyidan ${Math.round(minDist)} m uzoqdasiz (ruxsat: ${radius || 250} m)!`);
            return;
        }
        completeCheckIn(lat, lng, minDist);
    }, () => {
        if (isSecondShift) completeCheckIn(null, null, 0);
        else showToast('❌ GPS ruxsati yoqilmagan! Telefon joylashuvini yoqing.');
    }, { enableHighAccuracy: true, timeout: 10000 });
}

function workerCheckOutGPS() {
    if (!currentUser || currentUser.role !== 'worker') return;
    const today = todayStr();
    const rec = (appState.attendance[today] || {})[currentUser.id];
    const segs = getRecordSegments(rec);
    const openIdx = segs.findIndex(s => s.checkIn && !s.checkOut);
    if (openIdx === -1) {
        showToast('⚠️ Siz hali "Ishga keldim" tugmasini bosmagansiz!');
        return;
    }

    const t = nowTimeStr();
    segs[openIdx].checkOut = t;
    const totalHours = calculateTotalHoursFromSegments(segs);
    const rate = rateFromTotalHours(totalHours);

    appState.attendance[today][currentUser.id] = {
        ...rec,
        checkOut: t,
        sessions: segs,
        hours: totalHours,
        rate,
        locked: true
    };

    dismissEighteenBanner();
    pushAdminNotification(
        'checkout',
        currentUser.name,
        `🔴 Ishdan ketdi (${t}) • Jami: ${totalHours} soat (${rate} kun)`
    );
    saveState();
    renderWorkerAll();
    showToast(`🔴 Ish tugatildi! Jami: ${totalHours} soat (${rate} kun)`);
}

function renderWorkerFinanceAndHistory() {
    const w = appState.workers.find(item => item.id === currentUser.id) || currentUser;
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth();
    const prefix = `${y}-${String(m + 1).padStart(2, '0')}`;
    const fin = getWorkerBalance(w, y, m);
    const baseSal = getSalaryForDate(w, todayStr());

    let totalHours = 0;
    const histItems = [];
    Object.keys(appState.attendance).sort((a, b) => b.localeCompare(a)).forEach(dateStr => {
        if (dateStr.startsWith(prefix) && appState.attendance[dateStr][w.id]) {
            const r = appState.attendance[dateStr][w.id];
            totalHours += Number(r.hours || 0);
            histItems.push({ dateStr, ...r });
        }
    });

    document.getElementById('wSalaryBase').textContent = formatMoney(baseSal);
    document.getElementById('wWorkedDays').textContent = `${fin.totalDays} kun (${+totalHours.toFixed(1)} soat)`;
    document.getElementById('wEarnedGross').textContent = formatMoney(fin.earned);
    const adjNet = fin.bonuses - fin.advances - fin.penalties;
    document.getElementById('wAdjustments').textContent = `${adjNet >= 0 ? '+' : ''}${formatMoney(adjNet)}`;
    document.getElementById('wNetBalance').textContent = formatMoney(fin.balance);

    const histBox = document.getElementById('workerHistoryList');
    if (!histItems.length) {
        histBox.innerHTML = `<div class="liquid-card rounded-2xl p-4 text-center text-xs text-slate-400">Shu oyda hali ish kunlari qayd etilmagan</div>`;
    } else {
        histBox.innerHTML = histItems.map(item => `
            <div class="liquid-card rounded-2xl p-3 flex items-center justify-between text-xs">
                <div>
                    <p class="font-bold text-white">${item.dateStr}</p>
                    <p class="text-[11px] text-slate-400">⏰ ${item.checkIn || '--'} – ${item.checkOut || 'ishlamoqda'} (${item.hours || 0} soat)</p>
                </div>
                <span class="px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-300 font-bold">${item.rate || 0} kun</span>
            </div>
        `).join('');
    }
}

function renderWorkerOrders() {
    const box = document.getElementById('workerOrdersList');
    if (!box) return;
    const myOrders = (appState.orders || []).filter(o => (o.workerIds || []).includes(currentUser.id));
    if (!myOrders.length) {
        box.innerHTML = `<div class="liquid-card rounded-2xl p-5 text-center text-xs text-slate-400">Sizga biriktirilgan faol zakazlar yo‘q</div>`;
        return;
    }
    box.innerHTML = myOrders.map(o => `
        <div class="liquid-card rounded-3xl p-4 space-y-2">
            <div class="flex items-center justify-between">
                <h4 class="text-sm font-bold text-white">${o.title}</h4>
                <span class="text-[11px] px-2.5 py-0.5 rounded-full ${o.status === 'done' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'}">
                    ${o.status === 'done' ? '✅ Tayyor' : '🔨 Jarayonda'}
                </span>
            </div>
            <p class="text-xs text-slate-300">👤 Mijoz: <strong>${o.client}</strong> • 📅 Muddat: <span class="text-amber-300">${o.deadline}</span></p>
            ${o.lat && o.lng ? `<a href="https://maps.google.com/?q=${o.lat},${o.lng}" target="_blank" class="inline-block text-[11px] text-sky-300 underline">📍 Obyekt lokatsiyasini xaritada ochish</a>` : ''}
            ${o.note ? `<p class="text-xs text-slate-300 bg-white/5 p-2.5 rounded-xl">${o.note}</p>` : ''}
        </div>
    `).join('');
}

document.getElementById('workerRequestForm').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!currentUser || currentUser.role !== 'worker') return;
    const type = document.getElementById('reqType').value;
    const amount = Number(document.getElementById('reqAmount').value) || 0;
    const reason = document.getElementById('reqReason').value.trim();
    if (!reason) return;

    appState.requests.unshift({
        id: Date.now(),
        workerId: currentUser.id,
        workerName: currentUser.name,
        type,
        amount,
        reason,
        status: 'pending',
        date: todayStr(),
        time: nowTimeStr()
    });
    pushAdminNotification('request', currentUser.name, `📝 Yangi zayavka (${type}): ${reason}`);
    saveState();
    e.target.reset();
    renderWorkerRequests();
    showToast('✅ Zayavkangiz Boshliqqa yuborildi!');
});

function renderWorkerRequests() {
    const box = document.getElementById('workerMyRequestsList');
    if (!box) return;
    const mine = (appState.requests || []).filter(r => r.workerId === currentUser.id);
    if (!mine.length) {
        box.innerHTML = '';
        return;
    }
    box.innerHTML = mine.map(r => `
        <div class="liquid-card rounded-2xl p-3 space-y-1 text-xs">
            <div class="flex items-center justify-between">
                <strong class="text-white">${r.type}</strong>
                <span class="text-[11px] px-2 py-0.5 rounded-full ${r.status === 'approved' ? 'bg-emerald-500/20 text-emerald-300' : r.status === 'rejected' ? 'bg-rose-500/20 text-rose-300' : 'bg-amber-500/20 text-amber-300'}">
                    ${r.status === 'approved' ? '✅ Tasdiqlandi' : r.status === 'rejected' ? '❌ Rad etildi' : '⏳ Kutilmoqda'}
                </span>
            </div>
            <p class="text-slate-300">${r.reason}</p>
            <p class="text-[10px] text-slate-400">${r.date} ${r.time}</p>
        </div>
    `).join('');
}

// 18:00 ESLATMA
let lastEighteenAlertSlot = '';
function checkEighteenReminder() {
    if (!currentUser || currentUser.role !== 'worker') return;
    const now = new Date();
    if (now.getHours() < 18) return;
    const rec = (appState.attendance[todayStr()] || {})[currentUser.id];
    const segs = getRecordSegments(rec);
    const stillWorking = segs.some(s => s.checkIn && !s.checkOut);
    if (!stillWorking) return;

    const slot = `${todayStr()}-${now.getHours()}-${Math.floor(now.getMinutes() / 5)}`;
    if (slot === lastEighteenAlertSlot) return;
    lastEighteenAlertSlot = slot;

    playSmsNotificationSound();
    const banner = document.getElementById('eighteenAlertBanner');
    if (banner) banner.classList.remove('hidden');
    if ('Notification' in window && Notification.permission === 'granted') {
        new Notification('SamRaf Davomat — 18:00 eslatma', {
            body: 'Ishni tugatgan bo‘lsangiz "Ishdan ketdim" tugmasini bosing!'
        });
    }
}

function dismissEighteenBanner() {
    const banner = document.getElementById('eighteenAlertBanner');
    if (banner) banner.classList.add('hidden');
}

// SERVICE WORKER VA INITIALIZATION
if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
}

window.addEventListener('DOMContentLoaded', async () => {
    try {
        const savedSession = localStorage.getItem(SESSION_KEY);
        if (savedSession) {
            currentUser = JSON.parse(savedSession);
            initAppByRole();
        }
    } catch (e) {}

    await pullStateFromFirebase(true, true);

    setInterval(() => {
        pullStateFromFirebase(true, false);
        checkEighteenReminder();
    }, 6000);
});
