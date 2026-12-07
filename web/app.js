/* Nisa Maarif Koçu — Frontend Application Logic (iPad + iPhone + PC) */
(() => {
  const DAYS_TR = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
  const WEEKDAYS = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma'];
  const ALL_DAYS = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];
  const THEMES = [
    { id: 'modern', label: '🎨 Modern' },
    { id: 'dark', label: '🌙 Koyu' },
    { id: 'academic', label: '📖 Akademik' }
  ];

  const app = {
    meb: {},
    bank: {},
    networkUrl: '',
    state: null,
    aiConfig: { provider: 'gemini', hasGeminiKey: false, hasOpenaiKey: false },
    activeTab: 'today',
    qaSubTab: 'solve',        // solve | wrong
    currSubTab: 'curriculum', // curriculum | tools
    currSubject: '',
    flashSubject: 'Matematik Dersi',
    flashIdx: 0,
    flashFlipped: false,
    // Pomodoro runtime
    pomoSeconds: 25 * 60,
    pomoDurationMin: 25,
    pomoRunning: false,
    pomoTimer: null,
    pomoSubject: 'Matematik Dersi',
    // Exam runtime
    examSession: null,
    examTimer: null,
    // AI Solver temp image & voice
    aiImageData: '',
    aiQuestionDraft: '',
    aiLastAnswer: '',
    aiLastResult: null,
    aiLastProvider: '',
    aiSolving: false,
    voiceListening: false,
    voiceRec: null,
    // Wrong question temp image
    wrongImageData: '',
    wrongFilter: 'ALL',
    // Interactive simulation state
    simA: 2,
    simB: -4,
    simV0: 0,
    simAcc: 4,
    // Baba <-> Nisa live messages
    messages: [],
    msgPopupOpen: false,
    lastPoppedMsgId: ''
  };

  function esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function todayIso() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function showToast(msg) {
    const el = document.getElementById('toastEl');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.add('hidden'), 2800);
  }

  async function apiJson(url, opts = {}) {
    if (window.__NISA_OFFLINE_BUNDLE__ && String(url).startsWith('/api/')) {
      throw new Error('OFFLINE_BUNDLE');
    }
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), opts.timeoutMs || 6000);
    try {
      const res = await fetch(url, {
        headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
        signal: ctrl.signal,
        ...opts
      });
      return await res.json();
    } finally {
      clearTimeout(t);
    }
  }

  function generatePlanLocally(cfg, schedule) {
    const nextMap = { Pazar: 'Pazartesi', Pazartesi: 'Salı', Salı: 'Çarşamba', Çarşamba: 'Perşembe', Perşembe: 'Cuma' };
    const parseM = (s, fb) => { const m = String(s || '').match(/^(\d{1,2}):(\d{2})$/); return m ? Number(m[1]) * 60 + Number(m[2]) : fb; };
    const fmtM = (mins) => `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
    const level = String(cfg?.level || 'orta').toLowerCase();
    const blockLen = level === 'baslangic' ? 25 : level === 'ileri' ? 35 : 30;
    const focus = (cfg?.focusSubjects || []).length ? cfg.focusSubjects : ['Matematik Dersi', 'Fizik Dersi', 'Kimya Dersi', 'Türk Dili Ve Edebiyatı Dersi'];
    const avail = cfg?.availability || {};
    let fIdx = 0;
    return ALL_DAYS.map((day) => {
      const sl = avail[day] || { enabled: true, start: '17:00', end: '19:30' };
      if (!sl.enabled) return { day, enabled: false, blocks: [] };
      let cur = parseM(sl.start, 1020);
      let end = parseM(sl.end, 1170);
      if (end <= cur + 20) end = cur + 90;
      const blocks = [];
      const todayL = schedule?.[day] || [];
      const tomDay = nextMap[day] || '';
      const tomL = tomDay ? (schedule?.[tomDay] || []) : [];
      if (todayL.length && cur + blockLen <= end) {
        blocks.push({ id: `${day}_r1`, start: fmtM(cur), end: fmtM(cur + blockLen), type: 'pekistirme', typeLabel: '🌙 Pekiştirme', subject: todayL[0], task: `${todayL[0].replace(' Dersi', '')} — bugünkü konuyu tekrar et + 10 soru`, done: false });
        cur += blockLen + 10;
      }
      while (cur + blockLen <= end && blocks.length < 4) {
        if (tomL.length && cur + 20 + blockLen > end) break;
        const sub = focus[fIdx++ % focus.length];
        blocks.push({ id: `${day}_f${blocks.length + 1}`, start: fmtM(cur), end: fmtM(cur + blockLen), type: 'odak', typeLabel: '🎯 Hedef Çalışma', subject: sub, task: `${sub.replace(' Dersi', '')} — özet + test & flashcard`, done: false });
        cur += blockLen + 10;
      }
      if (tomL.length && cur + 15 <= end) {
        blocks.push({ id: `${day}_prep`, start: fmtM(cur), end: fmtM(Math.min(end, cur + 20)), type: 'on_hazirlik', typeLabel: '🌅 Ön Hazırlık', subject: tomL[0], task: `Yarın (${tomDay}): ${tomL.slice(0, 3).map((x) => x.replace(' Dersi', '')).join(', ')}`, done: false });
      }
      return { day, enabled: true, blocks };
    });
  }

  function solveOfflineLocally(subject, question, hasImage) {
    const meta = getSubjectMeta(subject);
    const formulas = meta.formulas || [];
    const tips = meta.prepTips || [];
    const ex = (meta.examQuestions || [])[0];
    const qClean = (question || '').trim() || '(Fotoğrafla yüklenen soru)';
    const solLines = [
      `1. Verilenleri Ayır: '${qClean}' sorusundaki temel değerleri ve isteneni alt alta yaz.`,
      `2. Kuralı Uygula: ${formulas[0] || 'Dersin temel kavram ve birim ilişkilerini kur.'}`,
      '3. Kontrol Et: İşlemi adım adım tamamlayıp birimi ve işareti (+/-) doğrula.'
    ];
    return {
      ok: true,
      provider: 'Çevrimdışı Maarif Koçu (Offline)',
      solution: solLines.join('\n'),
      shortcuts: formulas.length ? formulas.slice(0, 3) : ['Verilen-İstenen tablosu kurmak çözüm süresini yarıya indirir.'],
      tips: tips.length ? tips.slice(0, 3) : ['Soru kökündeki olumsuz ifadelere (değildir/olamaz) dikkat et.'],
      example: ex ? `Örnek Soru (${ex.theme || meta.short}):\n${ex.q}\n\nÇözüm:\n${ex.solution || ex.modelAnswer || ''}` : `${meta.short} dersinde benzer soruyu formülü yerine koyarak 3 adımda çözebilirsin.`,
      videoQuery: `9. sınıf ${meta.short} ${qClean.slice(0, 45)} konu anlatımı`,
      visualSteps: [
        { step: '1. Oku & Ayır', desc: 'Verilen ve istenen yazılır' },
        { step: '2. Kural / Formül', desc: (formulas[0] || 'Temel Maarif kuralı').slice(0, 46) },
        { step: '3. Kontrol', desc: 'İşaret ve birim doğrulanır' }
      ],
      answer: solLines.join('\n')
    };
  }

  function buildDefaultOfflineState() {
    const sched = app.bank?.defaultWeeklySchedule || {
      Pazartesi: ['Matematik Dersi', 'Türk Dili Ve Edebiyatı Dersi', 'Fizik Dersi', 'İngilizce Dersi (9-12)'],
      Salı: ['Matematik Dersi', 'Kimya Dersi', 'Tarih Dersi', 'Biyoloji Dersi'],
      Çarşamba: ['Türk Dili Ve Edebiyatı Dersi', 'Matematik Dersi', 'Coğrafya Dersi', 'İngilizce Dersi (9-12)'],
      Perşembe: ['Fizik Dersi', 'Kimya Dersi', 'Türk Dili Ve Edebiyatı Dersi', 'Tarih Dersi'],
      Cuma: ['Matematik Dersi', 'Biyoloji Dersi', 'Coğrafya Dersi', 'İngilizce Dersi (9-12)']
    };
    const planConfig = {
      status: 'active', goal: '90+ Yazılı Ortalaması', level: 'orta',
      focusSubjects: ['Matematik Dersi', 'Fizik Dersi', 'Kimya Dersi', 'Türk Dili Ve Edebiyatı Dersi', 'Biyoloji Dersi'],
      availability: Object.fromEntries(ALL_DAYS.map((d) => [d, { enabled: true, start: d === 'Cumartesi' || d === 'Pazar' ? '11:00' : '17:00', end: d === 'Cumartesi' || d === 'Pazar' ? '14:00' : '19:30' }])),
      generatedPlan: []
    };
    planConfig.generatedPlan = generatePlanLocally(planConfig, sched);
    return {
      profile: { studentName: 'Nisa', grade: '9. Sınıf', schoolType: 'Anadolu Lisesi', dailyGoalMinutes: 90, theme: 'modern' },
      weeklySchedule: sched,
      planConfig,
      progress: { outcomes: {}, activeUnitBySubject: {}, dailyPrepDone: {}, dailyReinforceDone: {} },
      pomodoro: { sessions: [], totalMinutes: 0 },
      gamification: { xp: 120, streakDays: 1, lastActiveDate: todayIso(), badges: ['hosgeldin'] },
      flashcards: { mastery: {} },
      wrongQuestions: [], examHistory: [], upcomingExams: [], grades: [], aiHistory: []
    };
  }

  async function saveState() {
    if (!app.state) return;
    app.state.updatedAt = new Date().toISOString();
    try {
      localStorage.setItem('nisa_maarif_state_cache', JSON.stringify(app.state));
    } catch {}
    try {
      await apiJson('/api/state', { method: 'POST', body: JSON.stringify({ state: app.state }) });
      try { localStorage.removeItem('nisa_maarif_pending_sync'); } catch {}
    } catch {
      // İnternet yokken yapılan değişiklikleri işaretle — internet gelince otomatik gönderilecek!
      try { localStorage.setItem('nisa_maarif_pending_sync', '1'); } catch {}
    }
    updateHeaderBadges();
  }

  async function syncPendingWhenOnline() {
    try {
      if (localStorage.getItem('nisa_maarif_pending_sync') === '1' && app.state) {
        await apiJson('/api/state', { method: 'POST', body: JSON.stringify({ state: app.state }), timeoutMs: 8000 });
        localStorage.removeItem('nisa_maarif_pending_sync');
        showToast('🌐 İnternet bağlandı — çevrimdışı çalışmaların buluta senkronlandı!');
      }
    } catch {}
  }

  window.addEventListener('online', () => {
    syncPendingWhenOnline();
  });
  window.addEventListener('offline', () => {
    showToast('📴 İnternet yok — kayıtlı verilerle çevrimdışı çalışmaya devam edebilirsin!');
  });

  function celebrateXp(pts) {
    const pop = document.createElement('div');
    pop.className = 'xp-float-badge';
    pop.textContent = `+${pts} XP ✨`;
    document.body.appendChild(pop);
    setTimeout(() => pop.remove(), 1200);
    const colors = ['#6366f1', '#ec4899', '#10b981', '#f59e0b', '#38bdf8', '#a855f7'];
    for (let i = 0; i < 18; i++) {
      const dot = document.createElement('div');
      dot.className = 'confetti-dot';
      dot.style.left = `${45 + (Math.random() * 14 - 7)}%`;
      dot.style.top = `${42 + (Math.random() * 8 - 4)}%`;
      dot.style.background = colors[i % colors.length];
      dot.style.setProperty('--dx', `${Math.round(Math.random() * 260 - 130)}px`);
      dot.style.setProperty('--dy', `${Math.round(120 + Math.random() * 180)}px`);
      document.body.appendChild(dot);
      setTimeout(() => dot.remove(), 1150);
    }
  }

  function awardXp(pts, badgeId = '') {
    if (!app.state) return;
    const g = app.state.gamification || (app.state.gamification = { xp: 0, streakDays: 1, lastActiveDate: todayIso(), badges: [] });
    g.xp = (g.xp || 0) + pts;
    const td = todayIso();
    if (g.lastActiveDate !== td) {
      g.streakDays = (g.streakDays || 0) + 1;
      g.lastActiveDate = td;
    }
    celebrateXp(pts);
    if (badgeId && !g.badges.includes(badgeId)) {
      g.badges.push(badgeId);
      showToast(`🏆 Yeni Rozet Kazandın! (+${pts} XP)`);
    }
    updateHeaderBadges();
  }

  function getLevelInfo(xp) {
    const lvl = Math.floor((xp || 0) / 250) + 1;
    const titles = ['Başlangıç Kaşifi', 'Maarif Çırağı', 'Konu Avcısı', 'Sınav Ustası', 'Maarif Yıldızı', 'Lise Şampiyonu'];
    const title = titles[Math.min(titles.length - 1, lvl - 1)];
    const pct = Math.round((((xp || 0) % 250) / 250) * 100);
    return { lvl, title, pct };
  }

  function getCurrentGradeSubjects() {
    const g = app.state?.profile?.grade || '9. Sınıf';
    const raw = app.meb?.grades?.[g]?.dersler || [];
    return raw.filter((d) => !/hazırlık|beden\s*eğitim|görsel\s*sanat|müzik/i.test(d.dersAdi || ''));
  }

  function getSubjectMeta(dersAdi) {
    const meta = app.bank?.subjectsMeta?.[dersAdi];
    if (meta) return meta;
    const short = String(dersAdi || '').replace(/\s*Dersi.*$/i, '').trim();
    const icons = { Matematik: '📐', Fizik: '⚡', Kimya: '🧪', Biyoloji: '🧬', Tarih: '🏛️', Coğrafya: '🌍', Felsefe: '🧠', İngilizce: '🇬🇧', Türk: '📚', İnkılap: '🇹🇷' };
    const found = Object.keys(icons).find((k) => short.includes(k));
    return {
      short,
      icon: found ? icons[found] : '📘',
      color: '#6366f1',
      videoQuery: `${app.state?.profile?.grade || '9. Sınıf'} ${short} maarif modeli konu anlatımı`,
      prepTips: ['Temanın temel kavramlarını dersten önce 3 dakika gözden geçir.', 'Önemli başlıkları defterine not ederek derse hazır gir.'],
      formulas: [],
      flashcards: [],
      examQuestions: []
    };
  }

  function getActiveUnitForSubject(dersAdi) {
    const subs = getCurrentGradeSubjects();
    const s = subs.find((x) => x.dersAdi === dersAdi);
    if (!s || !s.uniteler?.length) return null;
    const idx = Number(app.state?.progress?.activeUnitBySubject?.[dersAdi] || 0);
    return s.uniteler[Math.min(idx, s.uniteler.length - 1)];
  }

  function applyTheme(themeId) {
    const valid = THEMES.find((t) => t.id === themeId) || THEMES[0];
    document.documentElement.setAttribute('data-theme', valid.id);
    const btn = document.getElementById('btnTheme');
    if (btn) btn.textContent = valid.label;
    if (app.state?.profile) app.state.profile.theme = valid.id;
    try { localStorage.setItem('nisa_theme', valid.id); } catch {}
  }

  function computeStudentScorecard() {
    const now = new Date();
    const todayName = DAYS_TR[now.getDay()];
    const tomorrowName = DAYS_TR[(now.getDay() + 1) % 7];
    const sched = app.state?.weeklySchedule || {};
    const todayLessons = sched[todayName] || sched['Pazartesi'] || [];
    const tomorrowLessons = sched[tomorrowName] || sched['Pazartesi'] || [];
    const td = todayIso();
    const prepMap = app.state?.progress?.dailyPrepDone || {};
    const reinMap = app.state?.progress?.dailyReinforceDone || {};

    const missingPrep = tomorrowLessons.filter((d) => !prepMap[`${td}|${d}`]);
    const missingRein = todayLessons.filter((d) => !reinMap[`${td}|${d}`]);
    const prepPct = tomorrowLessons.length ? Math.round(((tomorrowLessons.length - missingPrep.length) / tomorrowLessons.length) * 100) : 100;
    const reinPct = todayLessons.length ? Math.round(((todayLessons.length - missingRein.length) / todayLessons.length) * 100) : 100;

    const exams = app.state?.examHistory || [];
    const examAvg = exams.length ? Math.round(exams.slice(0, 5).reduce((s, e) => s + Number(e.score || 0), 0) / Math.min(5, exams.length)) : 0;

    const todayPomoMin = (app.state?.pomodoro?.sessions || [])
      .filter((s) => s.date === td)
      .reduce((sum, s) => sum + (Number(s.minutes) || 0), 0);
    const goalMin = Math.max(15, Number(app.state?.profile?.dailyGoalMinutes || 90));
    const pomoPct = Math.min(100, Math.round((todayPomoMin / goalMin) * 100));

    // 100 üzerinden toplam hazırlık & başarı puanı
    const totalScore = Math.round(
      prepPct * 0.30 +
      reinPct * 0.35 +
      (exams.length ? examAvg : 50) * 0.20 +
      pomoPct * 0.15
    );

    const unresolvedWrongs = (app.state?.wrongQuestions || []).filter((w) => !w.resolved);
    const weakExamThemes = [];
    for (const ex of exams.slice(0, 4)) {
      for (const th of (ex.weakThemes || [])) {
        weakExamThemes.push({ subject: ex.subject, theme: th });
      }
    }

    const gaps = [];
    if (missingPrep.length) {
      gaps.push({
        icon: '🌅',
        text: `Yarınki ${missingPrep.length} derste Ön Hazırlık eksik: ${missingPrep.map((d) => getSubjectMeta(d).short).join(', ')}`,
        actionTab: 'today',
        actionLabel: 'Aşağıda Hazırlan ↓'
      });
    }
    if (missingRein.length) {
      gaps.push({
        icon: '🌙',
        text: `Bugünkü ${missingRein.length} derste Ders Sonrası Pekiştirme eksik: ${missingRein.map((d) => getSubjectMeta(d).short).join(', ')}`,
        actionTab: 'today',
        actionLabel: 'Pekiştir ↓'
      });
    }
    if (weakExamThemes.length) {
      const top = weakExamThemes[0];
      gaps.push({
        icon: '📝',
        text: `Yazılı provasında eksik tema: ${getSubjectMeta(top.subject).short} → ${top.theme}`,
        actionTab: 'exam',
        actionLabel: 'Tekrar Prova →'
      });
    }
    if (unresolvedWrongs.length) {
      gaps.push({
        icon: '📸',
        text: `Yanlış Soru Defterinde tekrar çözülmemiş ${unresolvedWrongs.length} soru bekliyor.`,
        actionTab: 'wrong',
        actionLabel: 'Sorulara Bak →'
      });
    }
    if (todayPomoMin < goalMin) {
      gaps.push({
        icon: '⏱️',
        text: `Günlük odak hedefi için ${goalMin - todayPomoMin} dk daha çalışma gerekiyor (${todayPomoMin}/${goalMin} dk).`,
        actionTab: 'tools',
        actionLabel: 'Sayaç Aç →'
      });
    }

    return { totalScore, prepPct, reinPct, examAvg, hasExams: exams.length > 0, pomoPct, todayPomoMin, goalMin, gaps };
  }

  function updateHeaderBadges() {
    const g = app.state?.gamification || { xp: 120, streakDays: 1 };
    const grade = app.state?.profile?.grade || '9. Sınıf';
    const name = app.state?.profile?.studentName || 'Nisa';
    const sc = computeStudentScorecard();
    const elTitle = document.getElementById('topTitle');
    const elSub = document.getElementById('topSub');
    if (elTitle) elTitle.textContent = `${name} Akademi+`;
    if (elSub) elSub.textContent = `${grade} • Anadolu Lisesi • 🔥 ${g.streakDays || 1} Gün Seri`;
    const px = document.getElementById('pillXp');
    if (px) px.textContent = `🏆 Puan: ${sc.totalScore}/100`;
    const sel = document.getElementById('selGrade');
    if (sel && sel.value !== grade) sel.value = grade;
  }

  async function syncGradeFromMeb(grade, silent = false) {
    const btn = document.getElementById('btnSyncMeb');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ MEB...'; }
    if (!silent) showToast(`🌐 ${grade} MEB Maarif müfredatı internetten çekiliyor...`);
    try {
      const res = await apiJson('/api/curriculum/sync-meb', {
        method: 'POST',
        body: JSON.stringify({ grade })
      });
      if (res?.ok && res.meb) {
        app.meb = res.meb;
        showToast(`✅ ${grade} MEB'den güncellendi (${res.subjectCount} ders, ${res.enrichedUnitCount} tema)!`);
        render();
      } else {
        showToast(`⚠️ ${res?.error || 'MEB güncellemesi başarısız'}`);
      }
    } catch {
      showToast('⚠️ İnternet/MEB bağlantısı kurulamadı');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '🔄 MEB'; }
    }
  }

  // ==================== TAB 1: BUGÜN (SADE, ODAKLI, PUANLAMA + ÖN HAZIRLIK & PEKİŞTİRME) ====================
  function renderTodayTab() {
    const now = new Date();
    const todayName = DAYS_TR[now.getDay()];
    const tomorrowName = DAYS_TR[(now.getDay() + 1) % 7];
    const sched = app.state.weeklySchedule || {};
    const todayLessons = sched[todayName] || sched['Pazartesi'] || [];
    const tomorrowLessons = sched[tomorrowName] || sched['Pazartesi'] || [];
    const td = todayIso();
    const prepDoneMap = app.state.progress?.dailyPrepDone || {};
    const reinDoneMap = app.state.progress?.dailyReinforceDone || {};
    const sc = computeStudentScorecard();
    const todayPlanObj = (app.state.planConfig?.generatedPlan || []).find((d) => d.day === todayName);
    const isPaused = app.state.planConfig?.status === 'paused';

    const scoreColor = sc.totalScore >= 80 ? 'var(--ok)' : sc.totalScore >= 55 ? 'var(--warn)' : 'var(--danger)';

    const renderSimpleLessonCards = (lessons, mode) => {
      if (!lessons.length) return `<div style="color:var(--muted);font-size:0.92rem;">Bu gün için okul dersi seçilmemiş. Planım sekmesinden ekleyebilirsin.</div>`;
      const isPrep = mode === 'prep';
      return lessons.map((dersAdi) => {
        const meta = getSubjectMeta(dersAdi);
        const unit = getActiveUnitForSubject(dersAdi);
        const doneKey = `${td}|${dersAdi}`;
        const isDone = isPrep ? Boolean(prepDoneMap[doneKey]) : Boolean(reinDoneMap[doneKey]);
        const videoUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent((unit?.title ? `${app.state.profile.grade} ${meta.short} ${unit.title}` : meta.videoQuery) + ' maarif modeli')}`;
        const tipLine = isPrep
          ? (meta.prepTips?.[0] || 'Temel kavramlara 5 dk göz at.')
          : ((unit?.outcomes?.[0] || 'Bugün işlenen konudan 10 pekiştirme sorusu çöz.').slice(0, 115));
        return `
          <div class="lesson-item ${isDone ? 'done' : ''}" style="background:var(--card);">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
              <div>
                <div style="font-size:1.1rem;font-weight:800;">${meta.icon} ${esc(meta.short)}</div>
                <div style="font-size:0.88rem;font-weight:700;color:${isPrep ? '#4f46e5' : '#059669'};">${esc(unit?.title || 'Aktif Maarif Teması')}</div>
              </div>
              <button type="button" class="btn sm ${isDone ? 'ok' : 'primary'}" data-toggle-daily="${mode}" data-ders="${esc(dersAdi)}">
                ${isDone ? '✅ Yapıldı' : (isPrep ? '✅ Hazırlandım' : '✅ Pekiştirdim')}
              </button>
            </div>
            <div style="font-size:0.86rem;color:var(--muted);margin-top:6px;">${isPrep ? '💡 ' : '🎯 '}${esc(tipLine)}</div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">
              <a class="btn sm" href="${videoUrl}" target="_blank" rel="noopener">🎬 Video</a>
              <button type="button" class="btn sm" data-jump-exam="${esc(dersAdi)}">📝 Yazılı Provası</button>
            </div>
          </div>
        `;
      }).join('');
    };

    return `
      <section class="card">
        <div class="score-hero">
          <div class="score-ring" style="border-color:${scoreColor};">
            <span class="num" style="color:${scoreColor};">${sc.totalScore}</span>
            <span class="lbl">100 PUAN</span>
          </div>
          <div style="flex:1;min-width:240px;">
            <h3 style="margin:0 0 6px;font-size:1.15rem;">📊 ${esc(app.state.profile?.studentName || 'Nisa')}'nın Günlük Başarı Puanı &amp; Eksikleri</h3>
            <div class="grid-4" style="gap:8px;">
              <div style="background:var(--card-alt);padding:8px 10px;border-radius:10px;border:1px solid var(--border);">
                <div style="font-size:0.76rem;color:var(--muted);font-weight:700;">🌅 Ön Hazırlık</div>
                <div style="font-size:1.1rem;font-weight:900;color:#4f46e5;">%${sc.prepPct}</div>
              </div>
              <div style="background:var(--card-alt);padding:8px 10px;border-radius:10px;border:1px solid var(--border);">
                <div style="font-size:0.76rem;color:var(--muted);font-weight:700;">🌙 Pekiştirme</div>
                <div style="font-size:1.1rem;font-weight:900;color:#059669;">%${sc.reinPct}</div>
              </div>
              <div style="background:var(--card-alt);padding:8px 10px;border-radius:10px;border:1px solid var(--border);">
                <div style="font-size:0.76rem;color:var(--muted);font-weight:700;">📝 Yazılı Ort.</div>
                <div style="font-size:1.1rem;font-weight:900;">${sc.hasExams ? `${sc.examAvg}/100` : '—'}</div>
              </div>
              <div style="background:var(--card-alt);padding:8px 10px;border-radius:10px;border:1px solid var(--border);">
                <div style="font-size:0.76rem;color:var(--muted);font-weight:700;">⏱️ Odak Süresi</div>
                <div style="font-size:1.1rem;font-weight:900;">${sc.todayPomoMin}/${sc.goalMin} dk</div>
              </div>
            </div>
          </div>
        </div>

        <div style="margin-top:14px;">
          <div style="font-size:0.9rem;font-weight:800;margin-bottom:6px;">🎯 Şu Anki Eksiklerim &amp; Yapılacaklar:</div>
          ${sc.gaps.length ? sc.gaps.map((g) => `
            <div class="gap-item">
              <span>${g.icon} ${esc(g.text)}</span>
              ${g.actionTab !== 'today' ? `<button type="button" class="btn sm primary" data-goto-tab="${esc(g.actionTab)}">${esc(g.actionLabel)}</button>` : ''}
            </div>
          `).join('') : `
            <div class="gap-item ok">
              <span>🌟 Harika! Bugün hiçbir eksiğin kalmadı, tam puanla gidiyorsun!</span>
            </div>
          `}
        </div>
      </section>

      ${isPaused ? `<div class="card" style="border-color:var(--warn);display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
        <div><strong>⏸️ Çalışma Planın Duraklatıldı</strong></div>
        <button type="button" class="btn sm primary" id="btnResumeFromToday">▶️ Devam Ettir</button>
      </div>` : ''}

      <div class="grid-2">
        <section class="card prep-panel">
          <h2 class="prep-panel-head">
            <span>🌅 DERSE ÖN HAZIRLIK</span>
            <span class="badge brand">${esc(tomorrowName)} Dersleri</span>
          </h2>
          <div style="font-size:0.9rem;color:var(--muted);margin-bottom:12px;">
            Yarın derse girmeden 10 dk göz at — konuyu sınıfta çok rahat anla.
          </div>
          ${renderSimpleLessonCards(tomorrowLessons, 'prep')}
        </section>

        <section class="card reinforce-panel">
          <h2 class="reinforce-panel-head">
            <span>🌙 DERSTEN SONRA PEKİŞTİRME</span>
            <span class="badge ok">${esc(todayName)} Dersleri</span>
          </h2>
          <div style="font-size:0.9rem;color:var(--muted);margin-bottom:12px;">
            Bugün işlediğin dersleri aynı gün pekiştir — yazılıda hiç zorlanma.
          </div>
          ${renderSimpleLessonCards(todayLessons, 'reinforce')}
        </section>
      </div>

      ${todayPlanObj?.blocks?.length ? `
        <section class="card">
          <h3 class="card-title">
            <span>🗓️ Bugünün Saatlik Çalışma Planı (${esc(todayName)})</span>
            <button type="button" class="btn sm" data-goto-tab="plan">⚙️ Planı Düzenle</button>
          </h3>
          <div class="grid-3">
            ${todayPlanObj.blocks.map((b) => `
              <div class="lesson-item ${b.done ? 'done' : ''}" style="margin:0;">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                  <strong>⏰ ${esc(b.start)} – ${esc(b.end)}</strong>
                  <span class="badge">${esc(b.typeLabel)}</span>
                </div>
                <div style="font-size:0.88rem;margin:6px 0;">${esc(b.task)}</div>
                <button type="button" class="btn sm ${b.done ? 'ok' : 'primary'}" data-toggle-block="${esc(todayName)}|${esc(b.id)}">
                  ${b.done ? '✅ Yapıldı' : 'Tamamladım'}
                </button>
              </div>
            `).join('')}
          </div>
        </section>
      ` : ''}
    `;
  }

  // ==================== TAB 2: KİŞİSEL PLANIM ====================
  function renderPlanTab() {
    const cfg = app.state.planConfig || {};
    const avail = cfg.availability || {};
    const subs = getCurrentGradeSubjects();
    const focusSet = new Set(cfg.focusSubjects || []);
    const planDays = cfg.generatedPlan || [];
    const isPaused = cfg.status === 'paused';
    const sched = app.state.weeklySchedule || {};

    return `
      <div class="grid-2">
        <section class="card">
          <h3 class="card-title">
            <span>🎯 Kişiye Özel Akıllı Plan Ayarları</span>
            <span class="badge ${isPaused ? 'warn' : 'ok'}">${isPaused ? '⏸️ Duraklatıldı' : '▶️ Aktif'}</span>
          </h3>
          <div style="display:grid;gap:10px;">
            <div>
              <label style="font-size:0.84rem;font-weight:700;display:block;margin-bottom:4px;">Öğrenci Adı &amp; Hedef</label>
              <div class="grid-2" style="gap:8px;">
                <input id="inpStudentName" class="inp" value="${esc(app.state.profile?.studentName || 'Nisa')}" placeholder="Adın" />
                <input id="inpPlanGoal" class="inp" value="${esc(cfg.goal || '90+ Yazılı Ortalaması')}" placeholder="Örn: 90+ Yazılı Ortalaması" />
              </div>
            </div>
            <div class="grid-2" style="gap:8px;">
              <div>
                <label style="font-size:0.84rem;font-weight:700;display:block;margin-bottom:4px;">Mevcut Seviye</label>
                <select id="selPlanLevel" class="inp">
                  <option value="baslangic" ${cfg.level === 'baslangic' ? 'selected' : ''}>🌱 Başlangıç (25 dk bloklar, temel ağırlıklı)</option>
                  <option value="orta" ${cfg.level === 'orta' || !cfg.level ? 'selected' : ''}>⚡ Orta (30 dk bloklar, dengeli)</option>
                  <option value="ileri" ${cfg.level === 'ileri' ? 'selected' : ''}>🚀 İleri (35 dk bloklar, YKS + yeni nesil)</option>
                </select>
              </div>
              <div>
                <label style="font-size:0.84rem;font-weight:700;display:block;margin-bottom:4px;">Günlük Hedef (Dakika)</label>
                <input id="inpDailyGoal" type="number" min="30" max="360" step="15" class="inp" value="${esc(app.state.profile?.dailyGoalMinutes || 90)}" />
              </div>
            </div>
            <div>
              <label style="font-size:0.84rem;font-weight:700;display:block;margin-bottom:6px;">Öncelikli Çalışılacak Dersler</label>
              <div style="display:flex;flex-wrap:wrap;gap:6px;">
                ${subs.map((d) => {
                  const m = getSubjectMeta(d.dersAdi);
                  const chk = focusSet.has(d.dersAdi);
                  return `<label class="pill" style="cursor:pointer;${chk ? 'border-color:var(--brand);background:rgba(99,102,241,0.16);' : ''}">
                    <input type="checkbox" class="chk-focus-sub" value="${esc(d.dersAdi)}" ${chk ? 'checked' : ''} /> ${m.icon} ${esc(m.short)}
                  </label>`;
                }).join('')}
              </div>
            </div>
            <div>
              <label style="font-size:0.84rem;font-weight:700;display:block;margin-bottom:6px;">Müsait Gün ve Saat Aralıkların</label>
              <div style="display:grid;gap:6px;">
                ${ALL_DAYS.map((day) => {
                  const sl = avail[day] || { enabled: true, start: '17:00', end: '19:30' };
                  return `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;background:var(--card-alt);padding:7px 10px;border-radius:10px;border:1px solid var(--border);">
                    <label style="min-width:105px;font-weight:700;font-size:0.88rem;display:flex;align-items:center;gap:6px;">
                      <input type="checkbox" data-avail-day="${day}" class="chk-avail-en" ${sl.enabled ? 'checked' : ''} /> ${day}
                    </label>
                    <input type="time" data-avail-start="${day}" class="inp" style="width:118px;padding:6px 8px;" value="${esc(sl.start || '17:00')}" />
                    <span>–</span>
                    <input type="time" data-avail-end="${day}" class="inp" style="width:118px;padding:6px 8px;" value="${esc(sl.end || '19:30')}" />
                  </div>`;
                }).join('')}
              </div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;">
              <button type="button" class="btn primary" id="btnGenPlan">✨ Haftalık Planımı Otomatik Oluştur</button>
              <button type="button" class="btn ${isPaused ? 'ok' : 'warn'}" id="btnTogglePausePlan">${isPaused ? '▶️ Devam Ettir' : '⏸️ Programı Duraklat'}</button>
              <button type="button" class="btn" id="btnResetPlan">🔄 Sıfırdan Başlat</button>
            </div>
          </div>
        </section>

        <section class="card">
          <h3 class="card-title"><span>🗓️ Haftalık Okul Ders Programı</span><span class="badge">Ön Hazırlık &amp; Pekiştirme Kaynağı</span></h3>
          <div style="font-size:0.84rem;color:var(--muted);margin-bottom:10px;">
            Her gün okulda hangi derslerin olduğunu seç; sistem <strong>dersten önce ön hazırlık</strong>, <strong>ders bitiminde aynı gün pekiştirme</strong> listesini buradan otomatik çıkarır.
          </div>
          <div style="display:grid;gap:8px;">
            ${WEEKDAYS.map((day) => {
              const daySubs = sched[day] || [];
              return `<div style="background:var(--card-alt);padding:9px 11px;border-radius:12px;border:1px solid var(--border);">
                <strong style="font-size:0.9rem;display:block;margin-bottom:6px;">${day}</strong>
                <div style="display:flex;flex-wrap:wrap;gap:5px;">
                  ${subs.slice(0, 9).map((d) => {
                    const m = getSubjectMeta(d.dersAdi);
                    const on = daySubs.includes(d.dersAdi);
                    return `<button type="button" class="btn sm ${on ? 'primary' : ''}" data-sched-toggle="${day}|${esc(d.dersAdi)}" style="min-height:30px;padding:4px 9px;font-size:0.78rem;">${m.icon} ${esc(m.short)}</button>`;
                  }).join('')}
                </div>
              </div>`;
            }).join('')}
          </div>
        </section>
      </div>

      <section class="card">
        <h3 class="card-title"><span>📋 Oluşturulan Haftalık Kişisel Çalışma Takvimin</span><span class="badge brand">${planDays.reduce((s, d) => s + (d.blocks?.length || 0), 0)} Çalışma Bloğu</span></h3>
        <div class="grid-3">
          ${planDays.map((d) => `
            <div class="lesson-item" style="margin:0;">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                <strong>${esc(d.day)}</strong>
                <span class="badge ${d.enabled ? 'ok' : ''}">${d.enabled ? `${d.blocks.length} blok` : 'Dinlenme'}</span>
              </div>
              ${d.blocks.length ? d.blocks.map((b) => `
                <div style="background:var(--card);border:1px solid ${b.done ? 'var(--ok)' : 'var(--border)'};border-radius:10px;padding:8px;margin-bottom:6px;">
                  <div style="display:flex;justify-content:space-between;font-size:0.8rem;font-weight:700;">
                    <span>⏰ ${esc(b.start)}–${esc(b.end)}</span>
                    <span>${esc(b.typeLabel)}</span>
                  </div>
                  <div style="font-size:0.84rem;margin:4px 0;">${esc(b.task)}</div>
                  <button type="button" class="btn sm ${b.done ? 'ok' : ''}" style="min-height:28px;padding:3px 9px;font-size:0.76rem;" data-toggle-block="${esc(d.day)}|${esc(b.id)}">
                    ${b.done ? '✅ Tamamlandı' : 'İşaretle'}
                  </button>
                </div>
              `).join('') : '<div style="font-size:0.84rem;color:var(--muted);">Dinlenme / serbest gün</div>'}
            </div>
          `).join('')}
        </div>
      </section>
    `;
  }

  // ==================== TAB 3: YAZILI ANTRENMANI ====================
  function renderExamTab() {
    const subs = Object.keys(app.bank?.subjectsMeta || {});
    if (app.examSession) {
      const ex = app.examSession;
      const mins = Math.floor(ex.remainingSec / 60);
      const secs = ex.remainingSec % 60;
      return `
        <section class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
            <div>
              <h3 style="margin:0;font-size:1.18rem;">📝 ${esc(getSubjectMeta(ex.subject).short)} — MEB Maarif Ön Yazılı Provası</h3>
              <div style="font-size:0.85rem;color:var(--muted);">Toplam 100 Puan • Çoktan Seçmeli + Doğru/Yanlış + Açık Uçlu (Klasik)</div>
            </div>
            <div style="display:flex;gap:8px;align-items:center;">
              <span class="pill streak" id="examClockPill">⏱️ ${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}</span>
              ${!ex.submitted ? `<button type="button" class="btn ok" id="btnSubmitExam">✅ Yazılıyı Bitir &amp; Puanla</button>` : `<button type="button" class="btn primary" id="btnExitExam">← Yeni Yazılı Seç</button>`}
            </div>
          </div>

          ${ex.submitted ? `
            <div class="card" style="background:linear-gradient(135deg,rgba(99,102,241,0.14),rgba(16,185,129,0.14));border-color:var(--brand);">
              <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
                <div>
                  <div style="font-size:0.85rem;color:var(--muted);font-weight:700;">ÖN YAZILI SONUCUN</div>
                  <div style="font-size:2rem;font-weight:900;color:var(--brand);">${ex.score} / 100 Puan</div>
                  <div style="font-size:0.9rem;">${ex.score >= 85 ? '🌟 Harika! Gerçek yazılıya tam hazırsın!' : ex.score >= 65 ? '👍 İyi gidiyorsun, eksik temalara 1 tur daha bak.' : '💪 Eksik kazanımları yakaladık — yazılıdan önce bunları kapatalım!'}</div>
                </div>
                <button type="button" class="btn primary" id="btnAiAnalyzeExam">🤖 Yapay Zeka Test Analizi Al</button>
              </div>
              ${ex.weakThemes?.length ? `<div style="margin-top:10px;font-size:0.88rem;"><strong>🎯 Tekrar Etmen Gereken Temalar:</strong> ${ex.weakThemes.map((t) => `<span class="badge warn">${esc(t)}</span>`).join(' ')}</div>` : ''}
              ${ex.aiAnalysis ? `<div class="ai-answer-box" style="margin-top:12px;">${esc(ex.aiAnalysis)}</div>` : ''}
            </div>
          ` : ''}

          ${ex.questions.map((q, idx) => {
            const ans = ex.answers[q.id];
            const isCorrectMcq = ex.submitted && q.type === 'mcq' && Number(ans) === Number(q.answer);
            const isCorrectTf = ex.submitted && q.type === 'tf' && String(ans) === String(q.answer);
            return `
              <div class="lesson-item ${ex.submitted && (isCorrectMcq || isCorrectTf) ? 'done' : ''}">
                <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
                  <strong>Soru ${idx + 1} (${q.points} Puan)</strong>
                  <span class="badge">${esc(q.theme || 'Maarif Kazanım')} • ${q.type === 'mcq' ? 'Çoktan Seçmeli' : q.type === 'tf' ? 'Doğru / Yanlış' : 'Açık Uçlu (Klasik)'}</span>
                </div>
                <div style="font-size:0.98rem;font-weight:600;margin-bottom:10px;">${esc(q.q)}</div>
                ${q.type === 'mcq' ? `
                  <div style="display:grid;gap:6px;">
                    ${q.options.map((opt, oi) => `
                      <label style="display:flex;align-items:center;gap:8px;padding:8px 10px;border-radius:10px;border:1px solid ${ex.submitted && oi === q.answer ? 'var(--ok)' : 'var(--border)'};background:${ex.submitted && oi === q.answer ? 'rgba(16,185,129,0.14)' : 'var(--card)'};cursor:pointer;">
                        <input type="radio" name="exq_${q.id}" value="${oi}" ${Number(ans) === oi ? 'checked' : ''} ${ex.submitted ? 'disabled' : ''} data-exam-ans="${q.id}" />
                        <span><strong>${['A', 'B', 'C', 'D'][oi]})</strong> ${esc(opt)}</span>
                      </label>
                    `).join('')}
                  </div>
                ` : q.type === 'tf' ? `
                  <div style="display:flex;gap:10px;">
                    <label class="btn sm" style="flex:1;"><input type="radio" name="exq_${q.id}" value="true" ${String(ans) === 'true' ? 'checked' : ''} ${ex.submitted ? 'disabled' : ''} data-exam-ans="${q.id}" /> ✅ Doğru</label>
                    <label class="btn sm" style="flex:1;"><input type="radio" name="exq_${q.id}" value="false" ${String(ans) === 'false' ? 'checked' : ''} ${ex.submitted ? 'disabled' : ''} data-exam-ans="${q.id}" /> ❌ Yanlış</label>
                  </div>
                ` : `
                  <textarea class="inp" rows="3" placeholder="Açık uçlu cevabını buraya yaz (MEB ortak yazılı pratiği)..." data-exam-open="${q.id}" ${ex.submitted ? 'disabled' : ''}>${esc(ans || '')}</textarea>
                  ${ex.submitted ? `
                    <div style="margin-top:8px;display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                      <span style="font-size:0.84rem;font-weight:700;">Kendi cevabını model çözümle karşılaştır ve puanını seç:</span>
                      <button type="button" class="btn sm ${ex.openScores[q.id] === q.points ? 'ok' : ''}" data-open-score="${q.id}|${q.points}">Tam (${q.points}p)</button>
                      <button type="button" class="btn sm ${ex.openScores[q.id] === Math.round(q.points / 2) ? 'warn' : ''}" data-open-score="${q.id}|${Math.round(q.points / 2)}">Kısmi (${Math.round(q.points / 2)}p)</button>
                      <button type="button" class="btn sm ${ex.openScores[q.id] === 0 ? 'danger' : ''}" data-open-score="${q.id}|0">Eksik (0p)</button>
                    </div>
                  ` : ''}
                `}
                ${ex.submitted ? `
                  <div style="margin-top:8px;padding:9px 11px;border-radius:10px;background:rgba(99,102,241,0.1);font-size:0.88rem;white-space:pre-wrap;">
                    <strong>✅ Model Çözüm:</strong> ${esc(q.solution || q.modelAnswer || '')}
                  </div>
                ` : ''}
              </div>
            `;
          }).join('')}
        </section>
      `;
    }

    const upcoming = app.state.upcomingExams || [];
    const history = app.state.examHistory || [];
    return `
      <div class="grid-2">
        <section class="card">
          <h3 class="card-title"><span>📝 Yazılı Antrenmanı Başlat (Ön Yazılı Provası)</span></h3>
          <div style="font-size:0.88rem;color:var(--muted);margin-bottom:12px;">
            Hangi dersten yazılı olacaksan onu seç — 40 dakikalık gerçek <strong>MEB Maarif Modeli Ön Yazılı Provası</strong> (çoktan seçmeli + açık uçlu klasik) karşına gelsin, eksik kazanımların otomatik çıksın!
          </div>
          <div class="grid-2" style="gap:8px;">
            ${subs.map((s) => {
              const m = getSubjectMeta(s);
              return `<button type="button" class="btn" style="justify-content:flex-start;padding:12px;" data-start-exam="${esc(s)}">
                <span style="font-size:1.3rem;">${m.icon}</span>
                <span style="text-align:left;"><strong>${esc(m.short)}</strong><br><small style="color:var(--muted);font-weight:600;">${(m.examQuestions || []).length} soru • 100 puan</small></span>
              </button>`;
            }).join('')}
          </div>
        </section>

        <section class="card">
          <h3 class="card-title"><span>📆 Yaklaşan Yazılılarım &amp; Geri Sayım</span></h3>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">
            <select id="selUpExamSub" class="inp" style="flex:1;min-width:140px;">
              ${subs.map((s) => `<option value="${esc(s)}">${esc(getSubjectMeta(s).short)}</option>`).join('')}
            </select>
            <input id="inpUpExamDate" type="date" class="inp" style="width:155px;" />
            <button type="button" class="btn primary" id="btnAddUpExam">+ Ekle</button>
          </div>
          ${upcoming.length ? upcoming.map((u) => {
            const diff = Math.ceil((new Date(u.dateIso) - new Date(todayIso())) / 86400000);
            return `<div class="lesson-item" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
              <div>
                <strong>${getSubjectMeta(u.subject).icon} ${esc(getSubjectMeta(u.subject).short)} Yazılısı</strong>
                <div style="font-size:0.82rem;color:var(--muted);">Tarih: ${esc(u.dateIso)} • ${diff >= 0 ? `<strong>${diff} gün kaldı</strong>` : 'Geçti'}</div>
              </div>
              <div style="display:flex;gap:6px;">
                <button type="button" class="btn sm primary" data-start-exam="${esc(u.subject)}">🚀 Prova Yap</button>
                <button type="button" class="btn sm" data-del-upexam="${esc(u.id)}">🗑️</button>
              </div>
            </div>`;
          }).join('') : '<div style="color:var(--muted);font-size:0.88rem;">Henüz yazılı tarihi eklenmedi. Sınav takvimini ekleyince geri sayım ve ön hazırlık planı otomatik açılır.</div>'}
        </section>
      </div>

      ${history.length ? `
        <section class="card">
          <h3 class="card-title"><span>📊 Geçmiş Yazılı Antrenmanı Sonuçların</span></h3>
          <div class="grid-3">
            ${history.slice(0, 6).map((h) => `
              <div class="lesson-item" style="margin:0;">
                <div style="display:flex;justify-content:space-between;"><strong>${getSubjectMeta(h.subject).icon} ${esc(getSubjectMeta(h.subject).short)}</strong><span class="badge ${h.score >= 80 ? 'ok' : 'warn'}">${h.score}/100</span></div>
                <div style="font-size:0.8rem;color:var(--muted);margin-top:4px;">${esc(h.date)}</div>
                ${h.weakThemes?.length ? `<div style="font-size:0.8rem;margin-top:4px;">Eksik: ${esc(h.weakThemes.join(', '))}</div>` : ''}
              </div>
            `).join('')}
          </div>
        </section>
      ` : ''}
    `;
  }

  // ==================== TAB: SORU / ÇÖZÜM (FOTOĞRAF + SESLİ + YAZILI + ÖRNEKLİ/VİDEOLU/GÖRSELLİ) ====================
  function renderAiTab() {
    const subs = getCurrentGradeSubjects();
    const hist = app.state.aiHistory || [];
    const hasLiveAi = app.aiConfig.hasGeminiKey || app.aiConfig.hasOpenaiKey;
    const r = app.aiLastResult;
    const ytUrl = r?.videoQuery
      ? `https://www.youtube.com/results?search_query=${encodeURIComponent(r.videoQuery)}`
      : '';
    const imgSearchUrl = r?.videoQuery
      ? `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(r.videoQuery + ' şema özet')}`
      : '';

    return `
      <div class="grid-2">
        <section class="card">
          <h3 class="card-title">
            <span>📸 Soru Sor (Fotoğraf • Sesli • Yazılı)</span>
            <span class="badge ${hasLiveAi ? 'ok' : 'brand'}">${hasLiveAi ? '⚡ Canlı Vision AI' : '📘 Maarif Koçu'}</span>
          </h3>
          <div style="font-size:0.88rem;color:var(--muted);margin-bottom:10px;">
            Takıldığın soruyu <strong>fotoğraf çekerek</strong>, <strong>mikrofonla sesli anlatarak</strong> ya da <strong>yazarak</strong> sor — çözüm, kısa yollar, ipuçları, benzer örnek ve video anlatım ayrı kartlarda gelsin!
          </div>
          <div style="display:grid;gap:10px;">
            <select id="selAiSub" class="inp">
              ${subs.map((d) => `<option value="${esc(d.dersAdi)}">${getSubjectMeta(d.dersAdi).icon} ${esc(d.dersAdi)}</option>`).join('')}
            </select>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <label class="btn primary" style="flex:1;">
                📸 Fotoğraf Çek / Yükle
                <input type="file" id="inpAiPhoto" accept="image/*" capture="environment" style="display:none;" />
              </label>
              <button type="button" class="btn mic-btn ${app.voiceListening ? 'recording' : ''}" id="btnVoiceAsk" style="flex:1;">
                ${app.voiceListening ? '⏹️ Dinliyor... (Durdur)' : '🎙️ Sesli Sor (Mikrofon)'}
              </button>
              ${app.aiImageData ? `<button type="button" class="btn sm danger" id="btnClearAiPhoto">✕ Foto Sil</button>` : ''}
            </div>
            ${app.aiImageData ? `<img class="img-preview" src="${app.aiImageData}" alt="Soru Fotoğrafı" />` : ''}
            <textarea id="txtAiQuestion" class="inp" rows="4" placeholder="Sorunu buraya yaz veya 🎙️ Sesli Sor'a basıp konuş (Örn: 'f(x) = 2x - 8 doğrusunun eksenleri kestiği noktaları nasıl bulurum?')...">${esc(app.aiQuestionDraft || '')}</textarea>
            <button type="button" class="btn primary" id="btnAiSolve" ${app.aiSolving ? 'disabled' : ''}>
              ${app.aiSolving ? '⏳ Çözüm, Kısa Yollar & Örnek Hazırlanıyor...' : '✨ Çözümü, Kısa Yolları & Videoyu Getir'}
            </button>
          </div>
        </section>

        <section class="card">
          <h3 class="card-title">
            <span>🎯 Adım Adım Çözüm &amp; Görsel Destek</span>
            <div style="display:flex;gap:6px;align-items:center;">
              ${r ? `<button type="button" class="btn sm" id="btnSpeakAnswer">🔊 Sesli Dinle</button>` : ''}
              ${app.aiLastProvider ? `<span class="badge brand">${esc(app.aiLastProvider)}</span>` : ''}
            </div>
          </h3>
          ${r ? `
            <div class="ai-answer-box">${esc(r.solution || app.aiLastAnswer)}</div>

            ${(r.visualSteps || []).length ? `
              <div style="margin-top:12px;">
                <div style="font-size:0.86rem;font-weight:800;color:var(--brand);">🖼️ Görsel Çözüm Akış Şeması:</div>
                <div class="qa-visual-flow">
                  ${r.visualSteps.map((st) => `
                    <div class="qa-step-node">
                      <strong>${esc(st.step)}</strong>
                      <span>${esc(st.desc)}</span>
                    </div>
                  `).join('')}
                </div>
              </div>
            ` : ''}

            <div class="qa-shortcut-card">
              <div style="font-size:1rem;font-weight:900;color:#b45309;margin-bottom:6px;">⚡ Kısa Yollar &amp; 💡 Sınav İpuçları</div>
              ${(r.shortcuts || []).map((s) => `<div style="font-size:0.9rem;margin-bottom:4px;">⚡ <strong>Kısa Yol:</strong> ${esc(s)}</div>`).join('')}
              ${(r.tips || []).map((t) => `<div style="font-size:0.88rem;margin-bottom:4px;">💡 <strong>İpucu:</strong> ${esc(t)}</div>`).join('')}
            </div>

            <div class="qa-example-card">
              <div style="font-size:1rem;font-weight:900;color:#047857;margin-bottom:6px;">📝 Benzer Çözümlü Örnek &amp; 🎬 Video / Görsel</div>
              <div style="font-size:0.9rem;white-space:pre-wrap;line-height:1.5;">${esc(r.example || '')}</div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">
                <a class="btn sm primary" href="${ytUrl}" target="_blank" rel="noopener">🎬 İlgili Video Anlatımı İzle</a>
                <a class="btn sm" href="${imgSearchUrl}" target="_blank" rel="noopener">🖼️ Görsel Özet / Şema Gör</a>
                <button type="button" class="btn sm ok" id="btnSaveAiToWrong">📓 Yanlış Defterime Ekle</button>
              </div>
            </div>
          ` : `
            <div style="padding:32px 14px;text-align:center;color:var(--muted);">
              <div style="font-size:2.5rem;margin-bottom:8px;">📸 🎙️ ✍️</div>
              Sorunu fotoğraf çekerek, sesli konuşarak ya da yazarak gönder:<br/>
              <strong>Adım adım çözüm • Görsel şema • Kısa yollar &amp; ipuçları • Benzer örnek • Video anlatım</strong> anında burada açılacak!
            </div>
          `}
        </section>
      </div>

      ${hist.length ? `
        <section class="card">
          <h3 class="card-title"><span>🕘 Son Sorduğun Sorular</span></h3>
          ${hist.slice(0, 5).map((h) => `
            <details class="lesson-item">
              <summary style="cursor:pointer;font-weight:700;">${getSubjectMeta(h.subject).icon} ${esc(getSubjectMeta(h.subject).short)} — ${esc((h.question || 'Fotoğraflı Soru').slice(0, 75))} <span class="badge">${esc(h.provider)}</span></summary>
              <div class="ai-answer-box" style="margin-top:8px;">${esc(h.answer)}</div>
            </details>
          `).join('')}
        </section>
      ` : ''}
    `;
  }

  // ==================== TAB 5: MÜFREDAT & İNTERAKTİF SİMÜLASYON ====================
  function renderCurriculumTab() {
    const subs = getCurrentGradeSubjects();
    if (!app.currSubject || !subs.some((s) => s.dersAdi === app.currSubject)) {
      app.currSubject = subs[0]?.dersAdi || '';
    }
    const selSub = subs.find((s) => s.dersAdi === app.currSubject);
    const meta = getSubjectMeta(app.currSubject);
    const activeIdx = Number(app.state.progress?.activeUnitBySubject?.[app.currSubject] || 0);
    const outcomesState = app.state.progress?.outcomes || {};

    return `
      <section class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
          <h3 style="margin:0;">📚 ${esc(app.state.profile?.grade || '9. Sınıf')} MEB Türkiye Yüzyılı Maarif Modeli Müfredatı</h3>
          <button type="button" class="btn sm primary" id="btnSyncMebInline">🔄 MEB'den Canlı Yenile</button>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          ${subs.map((d) => {
            const m = getSubjectMeta(d.dersAdi);
            return `<button type="button" class="btn sm ${d.dersAdi === app.currSubject ? 'primary' : ''}" data-curr-sub="${esc(d.dersAdi)}">${m.icon} ${esc(m.short)} (${d.uniteler?.length || 0})</button>`;
          }).join('')}
        </div>
      </section>

      ${meta.formulas?.length ? `
        <section class="card">
          <h3 class="card-title"><span>⚡ ${esc(meta.short)} — Özet Notlar &amp; Temel Formül Kartı</span></h3>
          <div class="grid-2" style="gap:8px;">
            ${meta.formulas.map((f) => `<div style="background:var(--card-alt);border-left:4px solid var(--brand);padding:9px 12px;border-radius:10px;font-size:0.9rem;font-weight:600;">${esc(f)}</div>`).join('')}
          </div>
        </section>
      ` : ''}

      <section class="card">
        <h3 class="card-title"><span>🎬 İnteraktif Görsel Simülasyon Laboratuvarı (9. Sınıf Maarif)</span><span class="badge brand">Dokun &amp; Dene</span></h3>
        <div class="grid-2">
          <div class="lesson-item" style="margin:0;">
            <strong>📐 Matematik — Doğrusal Fonksiyon f(x) = a·x + b</strong>
            <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin:8px 0;font-size:0.86rem;">
              <label>Eğim (a): <strong id="lblSimA">${app.simA}</strong> <input type="range" id="rngSimA" min="-5" max="5" step="0.5" value="${app.simA}" /></label>
              <label>Sabit (b): <strong id="lblSimB">${app.simB}</strong> <input type="range" id="rngSimB" min="-8" max="8" step="1" value="${app.simB}" /></label>
            </div>
            <canvas id="canvasMathSim" class="sim-canvas" width="440" height="210"></canvas>
            <div id="mathSimInfo" style="font-size:0.84rem;margin-top:6px;font-weight:700;color:var(--brand);"></div>
          </div>
          <div class="lesson-item" style="margin:0;">
            <strong>⚡ Fizik — Sabit İvmeli Hareket (v = v₀ + a·t)</strong>
            <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin:8px 0;font-size:0.86rem;">
              <label>İlk Hız v₀: <strong id="lblSimV0">${app.simV0}</strong> m/s <input type="range" id="rngSimV0" min="0" max="20" step="2" value="${app.simV0}" /></label>
              <label>İvme a: <strong id="lblSimAcc">${app.simAcc}</strong> m/s² <input type="range" id="rngSimAcc" min="1" max="10" step="1" value="${app.simAcc}" /></label>
            </div>
            <canvas id="canvasPhysSim" class="sim-canvas" width="440" height="210"></canvas>
            <div id="physSimInfo" style="font-size:0.84rem;margin-top:6px;font-weight:700;color:var(--warn);"></div>
          </div>
        </div>
      </section>

      ${selSub ? `
        <section class="card">
          <h3 class="card-title"><span>${meta.icon} ${esc(selSub.dersAdi)} — Resmi MEB Temaları ve Öğrenme Çıktıları</span></h3>
          ${(selSub.uniteler || []).map((u, ui) => {
            const isActive = ui === activeIdx;
            const videoUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(`${app.state.profile.grade} ${meta.short} ${u.title} maarif modeli konu anlatımı`)}`;
            return `
              <div class="lesson-item ${isActive ? 'done' : ''}">
                <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap;">
                  <div>
                    <strong style="font-size:1.02rem;">${esc(u.title)}</strong>
                    ${isActive ? ' <span class="badge ok">📍 Şu An İşlenen Tema</span>' : ''}
                  </div>
                  <div style="display:flex;gap:6px;flex-wrap:wrap;">
                    ${!isActive ? `<button type="button" class="btn sm" data-set-active-unit="${esc(selSub.dersAdi)}|${ui}">📍 Aktif Tema Yap</button>` : ''}
                    <a class="btn sm primary" href="${videoUrl}" target="_blank" rel="noopener">🎬 Video Ders</a>
                    ${u.sourceUrl ? `<a class="btn sm" href="${esc(u.sourceUrl)}" target="_blank" rel="noopener">🏛️ MEB Resmi</a>` : ''}
                  </div>
                </div>
                ${u.summary ? `<div style="font-size:0.88rem;color:var(--muted);margin-top:6px;">${esc(u.summary)}</div>` : ''}
                ${u.concepts?.length ? `<div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:8px;">${u.concepts.map((c) => `<span class="badge brand">${esc(c)}</span>`).join('')}</div>` : ''}
                ${u.outcomes?.length ? `
                  <div style="margin-top:10px;display:grid;gap:5px;">
                    ${u.outcomes.map((o, oi) => {
                      const okey = `${app.state.profile.grade}|${selSub.dersAdi}|${u.id}|${oi}`;
                      const checked = Boolean(outcomesState[okey]);
                      return `<label style="display:flex;align-items:flex-start;gap:8px;font-size:0.85rem;cursor:pointer;padding:4px 6px;border-radius:8px;background:var(--card);">
                        <input type="checkbox" data-outcome-key="${esc(okey)}" ${checked ? 'checked' : ''} style="margin-top:3px;" />
                        <span style="${checked ? 'text-decoration:line-through;opacity:0.65;' : ''}">${esc(o)}</span>
                      </label>`;
                    }).join('')}
                  </div>
                ` : ''}
              </div>
            `;
          }).join('')}
        </section>
      ` : ''}
    `;
  }

  function drawSimulations() {
    const mc = document.getElementById('canvasMathSim');
    if (mc) {
      const ctx = mc.getContext('2d');
      const w = mc.width, h = mc.height, cx = w / 2, cy = h / 2, sc = 18;
      ctx.clearRect(0, 0, w, h);
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(0, cy); ctx.lineTo(w, cy); ctx.moveTo(cx, 0); ctx.lineTo(cx, h); ctx.stroke();
      const a = Number(app.simA), b = Number(app.simB);
      ctx.strokeStyle = '#6366f1';
      ctx.lineWidth = 3;
      ctx.beginPath();
      for (let px = 0; px <= w; px += 4) {
        const x = (px - cx) / sc;
        const y = a * x + b;
        const py = cy - y * sc;
        if (px === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.stroke();
      const info = document.getElementById('mathSimInfo');
      if (info) {
        const root = a !== 0 ? (-b / a).toFixed(2) : 'Yok';
        info.textContent = `f(x) = ${a}x ${b >= 0 ? '+' : ''}${b}  |  y-kesen: (0, ${b})  |  x-kesen (sıfır): (${root}, 0)  |  ${a > 0 ? '↗️ Artan' : a < 0 ? '↘️ Azalan' : '➡️ Sabit'}`;
      }
    }
    const pc = document.getElementById('canvasPhysSim');
    if (pc) {
      const ctx = pc.getContext('2d');
      const w = pc.width, h = pc.height;
      ctx.clearRect(0, 0, w, h);
      const v0 = Number(app.simV0), a = Number(app.simAcc), tMax = 5;
      const v5 = v0 + a * tMax;
      const dist = v0 * tMax + 0.5 * a * tMax * tMax;
      const pad = 32;
      const x0 = pad, y0 = h - pad, x1 = w - 20, yTop = 20;
      const maxV = Math.max(40, v5 + 5);
      const py0 = y0 - (v0 / maxV) * (y0 - yTop);
      const py1 = y0 - (v5 / maxV) * (y0 - yTop);
      ctx.fillStyle = 'rgba(245, 158, 11, 0.22)';
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x0, py0); ctx.lineTo(x1, py1); ctx.lineTo(x1, y0); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(x0, py0); ctx.lineTo(x1, py1); ctx.stroke();
      ctx.strokeStyle = '#94a3b8'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x0, yTop); ctx.lineTo(x0, y0); ctx.lineTo(x1, y0); ctx.stroke();
      ctx.fillStyle = '#64748b'; ctx.font = '12px sans-serif';
      ctx.fillText('v (m/s)', 4, 16); ctx.fillText('t = 5 s', x1 - 40, y0 + 18);
      const pinfo = document.getElementById('physSimInfo');
      if (pinfo) pinfo.textContent = `5. saniyedeki hız: ${v5} m/s  |  Grafik Altındaki Alan (Alınan Yol): Δx = ${dist.toFixed(1)} metre`;
    }
  }

  // ==================== TAB 6: FLASHCARD & POMODORO ====================
  function renderToolsTab() {
    const subs = Object.keys(app.bank?.subjectsMeta || {});
    const cards = app.bank?.subjectsMeta?.[app.flashSubject]?.flashcards || [];
    const card = cards[app.flashIdx % Math.max(1, cards.length)];
    const mins = Math.floor(app.pomoSeconds / 60);
    const secs = app.pomoSeconds % 60;

    return `
      <div class="grid-2">
        <section class="card">
          <h3 class="card-title"><span>🃏 Kavram &amp; Formül Tekrar Kartları (Flashcard)</span></h3>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px;">
            ${subs.map((s) => `<button type="button" class="btn sm ${s === app.flashSubject ? 'primary' : ''}" data-flash-sub="${esc(s)}">${getSubjectMeta(s).icon} ${esc(getSubjectMeta(s).short)}</button>`).join('')}
          </div>
          ${card ? `
            <div class="flashcard-box ${app.flashFlipped ? 'flipped' : ''}" id="flashcardBox">
              <div style="font-size:0.8rem;opacity:0.85;margin-bottom:10px;">${app.flashFlipped ? '✅ CEVAP / AÇIKLAMA' : `❓ SORU (${(app.flashIdx % cards.length) + 1} / ${cards.length}) — Çevirmek için dokun`}</div>
              <div style="font-size:1.14rem;font-weight:800;line-height:1.45;">${esc(app.flashFlipped ? card.a : card.q)}</div>
            </div>
            <div style="display:flex;gap:8px;margin-top:12px;">
              <button type="button" class="btn warn" style="flex:1;" id="btnFlashReview">🔁 Tekrar Et</button>
              <button type="button" class="btn ok" style="flex:1;" id="btnFlashKnown">✅ Bildim (+10 XP)</button>
            </div>
          ` : '<div style="color:var(--muted);">Bu ders için kart bulunamadı.</div>'}
        </section>

        <section class="card">
          <h3 class="card-title"><span>⏱️ Pomodoro Odak Zamanlayıcısı</span></h3>
          <select id="selPomoSub" class="inp" style="margin-bottom:10px;">
            ${getCurrentGradeSubjects().map((d) => `<option value="${esc(d.dersAdi)}" ${d.dersAdi === app.pomoSubject ? 'selected' : ''}>${getSubjectMeta(d.dersAdi).icon} ${esc(d.dersAdi)}</option>`).join('')}
          </select>
          <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:center;">
            ${[15, 25, 40, 50].map((m) => `<button type="button" class="btn sm ${app.pomoDurationMin === m ? 'primary' : ''}" data-pomo-min="${m}">${m} dk</button>`).join('')}
          </div>
          <div style="text-align:center;"><div class="pomo-clock ${app.pomoRunning ? 'running' : ''}" id="pomoClockDisplay">${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}</div></div>
          <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;">
            <button type="button" class="btn ${app.pomoRunning ? 'warn' : 'primary'}" id="btnPomoToggle">${app.pomoRunning ? '⏸️ Duraklat' : '▶️ Başlat'}</button>
            <button type="button" class="btn" id="btnPomoReset">🔄 Sıfırla</button>
            <button type="button" class="btn ok" id="btnPomoCompleteNow">✅ Seansı Kaydet (+25 XP)</button>
          </div>
          <div style="text-align:center;font-size:0.84rem;color:var(--muted);margin-top:12px;">
            Toplam Odaklanma Süren: <strong>${app.state.pomodoro?.totalMinutes || 0} dakika</strong>
          </div>
        </section>
      </div>
    `;
  }

  // ==================== TAB 7: YANLIŞ SORU DEFTERİ ====================
  function renderWrongTab() {
    const subs = getCurrentGradeSubjects();
    const list = (app.state.wrongQuestions || []).filter((w) => app.wrongFilter === 'ALL' || w.subject === app.wrongFilter);
    return `
      <div class="grid-2">
        <section class="card">
          <h3 class="card-title"><span>📸 Yanlış Soru Ekle (iPad / iPhone Kamera Destekli)</span></h3>
          <div style="display:grid;gap:9px;">
            <select id="selWrongSub" class="inp">
              ${subs.map((d) => `<option value="${esc(d.dersAdi)}">${getSubjectMeta(d.dersAdi).icon} ${esc(d.dersAdi)}</option>`).join('')}
            </select>
            <input id="inpWrongTheme" class="inp" placeholder="Konu / Tema (Örn: Doğrusal Fonksiyonlar)" />
            <label class="btn primary">
              📸 Soru Fotoğrafı Çek / Seç
              <input type="file" id="inpWrongPhoto" accept="image/*" capture="environment" style="display:none;" />
            </label>
            ${app.wrongImageData ? `<img class="img-preview" src="${app.wrongImageData}" alt="Yanlış Soru" />` : ''}
            <textarea id="txtWrongNote" class="inp" rows="2" placeholder="Nerede hata yaptım? (Örn: Mutlak değer işaretini unuttum)"></textarea>
            <textarea id="txtWrongSol" class="inp" rows="2" placeholder="Doğru çözüm notu..."></textarea>
            <button type="button" class="btn ok" id="btnSaveWrong">💾 Yanlış Defterine Kaydet (+15 XP)</button>
          </div>
        </section>

        <section class="card">
          <h3 class="card-title"><span>📓 Kayıtlı Yanlış Sorular (${list.length})</span></h3>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">
            <button type="button" class="btn sm ${app.wrongFilter === 'ALL' ? 'primary' : ''}" data-wrong-filter="ALL">Tümü</button>
            ${subs.slice(0, 7).map((d) => `<button type="button" class="btn sm ${app.wrongFilter === d.dersAdi ? 'primary' : ''}" data-wrong-filter="${esc(d.dersAdi)}">${getSubjectMeta(d.dersAdi).icon} ${esc(getSubjectMeta(d.dersAdi).short)}</button>`).join('')}
          </div>
          ${list.length ? list.map((w) => `
            <div class="lesson-item ${w.resolved ? 'done' : ''}">
              <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                <strong>${getSubjectMeta(w.subject).icon} ${esc(getSubjectMeta(w.subject).short)} ${w.theme ? `• ${esc(w.theme)}` : ''}</strong>
                <span class="badge ${w.resolved ? 'ok' : 'warn'}">${w.resolved ? '✅ Öğrenildi' : '🔁 Tekrar Çöz'}</span>
              </div>
              ${w.imageData ? `<img class="img-preview" src="${w.imageData}" alt="Soru" />` : ''}
              ${w.note ? `<div style="font-size:0.88rem;margin-top:4px;"><strong>Hata Notu:</strong> ${esc(w.note)}</div>` : ''}
              ${w.solution ? `<div style="font-size:0.86rem;margin-top:4px;color:var(--ok);"><strong>Doğru Çözüm:</strong> ${esc(w.solution)}</div>` : ''}
              <div style="display:flex;gap:6px;margin-top:8px;">
                <button type="button" class="btn sm ${w.resolved ? '' : 'ok'}" data-toggle-wrong="${esc(w.id)}">${w.resolved ? '↩️ Tekrar Aç' : '✅ Artık Biliyorum (+20 XP)'}</button>
                <button type="button" class="btn sm" data-del-wrong="${esc(w.id)}">🗑️ Sil</button>
              </div>
            </div>
          `).join('') : '<div style="color:var(--muted);font-size:0.9rem;">Henüz yanlış soru eklenmedi. Yapamadığın soruları fotoğraf çekip buraya ekleyerek yazılı öncesi sadece bunları tekrar edebilirsin!</div>'}
        </section>
      </div>
    `;
  }

  // ==================== TAB 8: VELİ ÖZETİ, NOTLAR & IPAD/AI AYARLARI ====================
  function renderParentTab() {
    const g = app.state.gamification || { xp: 0, streakDays: 1, badges: [] };
    const lvl = getLevelInfo(g.xp);
    const prepCnt = Object.values(app.state.progress?.dailyPrepDone || {}).filter(Boolean).length;
    const reinCnt = Object.values(app.state.progress?.dailyReinforceDone || {}).filter(Boolean).length;
    const grades = app.state.grades || [];
    const avgGrade = grades.length
      ? (grades.reduce((s, x) => s + ((Number(x.exam1 || 0) + Number(x.exam2 || x.exam1 || 0) + Number(x.perf || x.exam1 || 0)) / 3), 0) / grades.length).toFixed(1)
      : '—';

    return `
      <section class="card" style="background:linear-gradient(135deg,rgba(99,102,241,0.12),rgba(16,185,129,0.1));border-color:var(--brand);">
        <h3 class="card-title"><span>👨‍👧 Veli Özet Paneli — ${esc(app.state.profile?.studentName || 'Nisa')} (${esc(app.state.profile?.grade || '9. Sınıf')})</span><span class="badge ok">Sv.${lvl.lvl} ${esc(lvl.title)}</span></h3>
        <div class="grid-4">
          <div class="kpi-card"><div class="kpi-lbl">⏱️ Toplam Odak Süresi</div><div class="kpi-val">${app.state.pomodoro?.totalMinutes || 0} dk</div></div>
          <div class="kpi-card"><div class="kpi-lbl">🌅 Ön Hazırlık / 🌙 Pekiştirme</div><div class="kpi-val">${prepCnt} / ${reinCnt}</div></div>
          <div class="kpi-card"><div class="kpi-lbl">📝 Yazılı Provası</div><div class="kpi-val">${(app.state.examHistory || []).length} Adet</div></div>
          <div class="kpi-card"><div class="kpi-lbl">📊 Not Ortalaması</div><div class="kpi-val">${avgGrade}</div></div>
        </div>
      </section>

      <div class="grid-2">
        <section class="card">
          <h3 class="card-title"><span>📊 Okul Yazılı &amp; Performans Notlarım</span></h3>
          <div style="display:grid;grid-template-columns:2fr 1fr 1fr 1fr auto;gap:6px;margin-bottom:10px;">
            <select id="selGradeSub" class="inp">${getCurrentGradeSubjects().map((d) => `<option value="${esc(d.dersAdi)}">${esc(getSubjectMeta(d.dersAdi).short)}</option>`).join('')}</select>
            <input id="inpG1" type="number" min="0" max="100" class="inp" placeholder="1.Yz" />
            <input id="inpG2" type="number" min="0" max="100" class="inp" placeholder="2.Yz" />
            <input id="inpGp" type="number" min="0" max="100" class="inp" placeholder="Perf" />
            <button type="button" class="btn primary" id="btnAddGrade">+</button>
          </div>
          ${grades.length ? grades.map((gr) => {
            const vals = [gr.exam1, gr.exam2, gr.perf].filter((v) => v !== '' && v !== null && v !== undefined).map(Number);
            const av = vals.length ? (vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1) : '—';
            return `<div class="lesson-item" style="display:flex;justify-content:space-between;align-items:center;">
              <div><strong>${esc(getSubjectMeta(gr.subject).short)}</strong> <span style="font-size:0.84rem;color:var(--muted);">(1.Yz: ${gr.exam1 || '-'} • 2.Yz: ${gr.exam2 || '-'} • Perf: ${gr.perf || '-'})</span></div>
              <div style="display:flex;gap:6px;align-items:center;"><span class="badge ok">Ort: ${av}</span><button type="button" class="btn sm" data-del-grade="${esc(gr.id)}">🗑️</button></div>
            </div>`;
          }).join('') : '<div style="color:var(--muted);font-size:0.88rem;">Yazılı ve performans notlarını girdikçe dönem ortalaman otomatik hesaplanır.</div>'}
        </section>

        <section class="card">
          <h3 class="card-title"><span>📱 iPad &amp; iPhone (iOS) Bağlantı + 🤖 AI Ayarları</span></h3>
          <div class="lesson-item">
            <strong>📲 iPad &amp; iPhone'dan Uygulama Olarak Açma</strong>
            <div style="font-size:0.86rem;color:var(--muted);margin-top:4px;">
              1) iPad/iPhone ile PC aynı Wi-Fi ağındayken Safari'de şu adresi aç:<br/>
              <code style="display:inline-block;margin:6px 0;padding:5px 10px;border-radius:8px;background:var(--card);border:1px solid var(--brand);font-size:0.96rem;font-weight:800;">${esc(app.networkUrl || location.origin)}</code><br/>
              2) Safari altındaki <strong>Paylaş (⬆️) → "Ana Ekrana Ekle"</strong> butonuna dokun.<br/>
              3) Artık hem dikey hem yatay (landscape) tam ekran iPad/iPhone uygulaması gibi çalışır ve tüm veriler PC ile otomatik senkronlanır!
            </div>
          </div>
          <div class="lesson-item" style="margin-bottom:0;">
            <strong>🤖 Canlı Fotoğraflı Soru Çözücü (Vision AI) Anahtarı</strong>
            <div style="font-size:0.82rem;color:var(--muted);margin:4px 0 8px;">
              Fotoğraftaki soruları otomatik okuyup çözmesi için Google Gemini (ücretsiz) veya OpenAI anahtarı ekleyebilirsin.
            </div>
            <div style="display:grid;gap:7px;">
              <select id="selAiProv" class="inp">
                <option value="gemini" ${app.aiConfig.provider === 'gemini' ? 'selected' : ''}>Google Gemini Vision (Önerilen)</option>
                <option value="openai" ${app.aiConfig.provider === 'openai' ? 'selected' : ''}>OpenAI GPT-4o-mini Vision</option>
              </select>
              <input id="inpGeminiKey" type="password" class="inp" placeholder="${app.aiConfig.hasGeminiKey ? '✅ Gemini Anahtarı Kayıtlı (değiştirmek için yaz)' : 'Google Gemini API Key (AIza...)'}" />
              <input id="inpOpenaiKey" type="password" class="inp" placeholder="${app.aiConfig.hasOpenaiKey ? '✅ OpenAI Anahtarı Kayıtlı (değiştirmek için yaz)' : 'OpenAI API Key (sk-...)'}" />
              <button type="button" class="btn primary" id="btnSaveAiCfg">💾 AI Ayarlarını Kaydet</button>
            </div>
          </div>
        </section>
      </div>
    `;
  }

  function render() {
    const root = document.getElementById('appRoot');
    if (!root || !app.state) return;
    if (app.activeTab === 'ai') { app.activeTab = 'qa'; app.qaSubTab = 'solve'; }
    if (app.activeTab === 'wrong') { app.activeTab = 'qa'; app.qaSubTab = 'wrong'; }
    if (app.activeTab === 'tools') { app.activeTab = 'curriculum'; app.currSubTab = 'tools'; }

    document.querySelectorAll('[data-tab]').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-tab') === app.activeTab);
    });

    if (app.activeTab === 'today') {
      root.innerHTML = renderTodayTab();
    } else if (app.activeTab === 'plan') {
      root.innerHTML = renderPlanTab();
    } else if (app.activeTab === 'exam') {
      root.innerHTML = renderExamTab();
    } else if (app.activeTab === 'curriculum') {
      const subBar = `
        <div class="subtab-bar">
          <button type="button" class="subtab-btn ${app.currSubTab === 'curriculum' ? 'active' : ''}" data-sub-curr="curriculum">📚 MEB Maarif Dersler &amp; Simülasyon</button>
          <button type="button" class="subtab-btn ${app.currSubTab === 'tools' ? 'active' : ''}" data-sub-curr="tools">🃏 Flashcard &amp; ⏱️ Pomodoro</button>
        </div>
      `;
      root.innerHTML = subBar + (app.currSubTab === 'tools' ? renderToolsTab() : renderCurriculumTab());
      if (app.currSubTab === 'curriculum') drawSimulations();
    } else if (app.activeTab === 'qa') {
      const subBar = `
        <div class="subtab-bar">
          <button type="button" class="subtab-btn ${app.qaSubTab === 'solve' ? 'active' : ''}" data-sub-qa="solve">📸 Fotoğraf / 🎙️ Sesli / ✍️ Yazılı Soru Sor</button>
          <button type="button" class="subtab-btn ${app.qaSubTab === 'wrong' ? 'active' : ''}" data-sub-qa="wrong">📓 Yanlış Soru Defterim (${(app.state.wrongQuestions || []).filter((w) => !w.resolved).length})</button>
        </div>
      `;
      root.innerHTML = subBar + (app.qaSubTab === 'wrong' ? renderWrongTab() : renderAiTab());
    } else if (app.activeTab === 'parent') {
      root.innerHTML = renderParentTab();
    }
    wirePageEvents();
    updateHeaderBadges();
  }

  function startExamSession(subject) {
    const meta = getSubjectMeta(subject);
    const qs = (meta.examQuestions || []).length ? meta.examQuestions : (app.bank?.subjectsMeta?.['Matematik Dersi']?.examQuestions || []);
    app.examSession = {
      subject,
      questions: qs,
      answers: {},
      openScores: {},
      remainingSec: 40 * 60,
      submitted: false,
      score: 0,
      weakThemes: [],
      aiAnalysis: ''
    };
    clearInterval(app.examTimer);
    app.examTimer = setInterval(() => {
      if (!app.examSession || app.examSession.submitted) return;
      app.examSession.remainingSec = Math.max(0, app.examSession.remainingSec - 1);
      const pill = document.getElementById('examClockPill');
      if (pill) {
        const m = Math.floor(app.examSession.remainingSec / 60);
        const s = app.examSession.remainingSec % 60;
        pill.textContent = `⏱️ ${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
      }
    }, 1000);
    app.activeTab = 'exam';
    render();
  }

  function recalcExamScore() {
    const ex = app.examSession;
    if (!ex) return;
    let total = 0;
    const weak = new Set();
    for (const q of ex.questions) {
      const ans = ex.answers[q.id];
      if (q.type === 'mcq') {
        if (Number(ans) === Number(q.answer)) total += q.points;
        else if (q.theme) weak.add(q.theme);
      } else if (q.type === 'tf') {
        if (String(ans) === String(q.answer)) total += q.points;
        else if (q.theme) weak.add(q.theme);
      } else if (q.type === 'open') {
        const sc = ex.openScores[q.id] !== undefined ? Number(ex.openScores[q.id]) : (String(ans || '').trim().length >= 15 ? Math.round(q.points * 0.7) : 0);
        ex.openScores[q.id] = sc;
        total += sc;
        if (sc < q.points && q.theme) weak.add(q.theme);
      }
    }
    ex.score = Math.min(100, Math.round(total));
    ex.weakThemes = Array.from(weak);
  }

  function wirePageEvents() {
    const root = document.getElementById('appRoot');
    if (!root) return;

    root.querySelectorAll('[data-goto-tab]').forEach((b) => {
      b.addEventListener('click', () => { app.activeTab = b.getAttribute('data-goto-tab'); render(); });
    });
    root.querySelectorAll('[data-sub-qa]').forEach((b) => {
      b.addEventListener('click', () => { app.qaSubTab = b.getAttribute('data-sub-qa'); render(); });
    });
    root.querySelectorAll('[data-sub-curr]').forEach((b) => {
      b.addEventListener('click', () => { app.currSubTab = b.getAttribute('data-sub-curr'); render(); });
    });

    root.querySelectorAll('[data-toggle-daily]').forEach((b) => {
      b.addEventListener('click', async () => {
        const mode = b.getAttribute('data-toggle-daily');
        const ders = b.getAttribute('data-ders');
        const key = `${todayIso()}|${ders}`;
        const map = mode === 'prep' ? app.state.progress.dailyPrepDone : app.state.progress.dailyReinforceDone;
        map[key] = !map[key];
        if (map[key]) awardXp(mode === 'prep' ? 20 : 30, mode === 'prep' ? 'ilk_on_hazirlik' : 'ilk_pekistirme');
        await saveState();
        render();
      });
    });

    root.querySelectorAll('[data-jump-exam]').forEach((b) => {
      b.addEventListener('click', () => startExamSession(b.getAttribute('data-jump-exam')));
    });

    root.querySelectorAll('[data-jump-pomo]').forEach((b) => {
      b.addEventListener('click', () => { app.pomoSubject = b.getAttribute('data-jump-pomo'); app.activeTab = 'tools'; render(); });
    });

    root.querySelectorAll('[data-toggle-block]').forEach((b) => {
      b.addEventListener('click', async () => {
        const [day, bid] = b.getAttribute('data-toggle-block').split('|');
        const dObj = (app.state.planConfig?.generatedPlan || []).find((d) => d.day === day);
        const blk = dObj?.blocks?.find((x) => x.id === bid);
        if (blk) {
          blk.done = !blk.done;
          if (blk.done) awardXp(25);
          await saveState();
          render();
        }
      });
    });

    document.getElementById('btnResumeFromToday')?.addEventListener('click', async () => {
      app.state.planConfig.status = 'active';
      await saveState();
      showToast('▶️ Çalışma programın devam ediyor!');
      render();
    });

    // Plan tab events
    root.querySelectorAll('[data-sched-toggle]').forEach((b) => {
      b.addEventListener('click', async () => {
        const [day, sub] = b.getAttribute('data-sched-toggle').split('|');
        const arr = app.state.weeklySchedule[day] || (app.state.weeklySchedule[day] = []);
        const idx = arr.indexOf(sub);
        if (idx >= 0) arr.splice(idx, 1); else arr.push(sub);
        await saveState();
        render();
      });
    });

    document.getElementById('btnGenPlan')?.addEventListener('click', async () => {
      const cfg = app.state.planConfig;
      app.state.profile.studentName = document.getElementById('inpStudentName')?.value?.trim() || 'Nisa';
      app.state.profile.dailyGoalMinutes = Number(document.getElementById('inpDailyGoal')?.value || 90);
      cfg.goal = document.getElementById('inpPlanGoal')?.value?.trim() || '90+ Yazılı Ortalaması';
      cfg.level = document.getElementById('selPlanLevel')?.value || 'orta';
      cfg.focusSubjects = Array.from(root.querySelectorAll('.chk-focus-sub:checked')).map((i) => i.value);
      for (const day of ALL_DAYS) {
        cfg.availability[day] = {
          enabled: Boolean(root.querySelector(`[data-avail-day="${day}"]`)?.checked),
          start: root.querySelector(`[data-avail-start="${day}"]`)?.value || '17:00',
          end: root.querySelector(`[data-avail-end="${day}"]`)?.value || '19:30'
        };
      }
      cfg.status = 'active';
      let res = null;
      try {
        res = await apiJson('/api/plan/generate', {
          method: 'POST',
          body: JSON.stringify({ planConfig: cfg, weeklySchedule: app.state.weeklySchedule })
        });
      } catch {}
      cfg.generatedPlan = res?.ok ? res.generatedPlan : generatePlanLocally(cfg, app.state.weeklySchedule);
      cfg.generatedAt = res?.generatedAt || new Date().toISOString();
      await saveState();
      showToast('✨ Kişisel haftalık çalışma planın oluşturuldu!');
      render();
    });

    document.getElementById('btnTogglePausePlan')?.addEventListener('click', async () => {
      app.state.planConfig.status = app.state.planConfig.status === 'paused' ? 'active' : 'paused';
      await saveState();
      showToast(app.state.planConfig.status === 'paused' ? '⏸️ Program duraklatıldı.' : '▶️ Program devam ettirildi.');
      render();
    });

    document.getElementById('btnResetPlan')?.addEventListener('click', async () => {
      for (const d of (app.state.planConfig?.generatedPlan || [])) {
        for (const b of (d.blocks || [])) b.done = false;
      }
      app.state.planConfig.status = 'active';
      await saveState();
      showToast('🔄 Haftalık plan sıfırlandı ve yeniden başlatıldı!');
      render();
    });

    // Exam tab events
    root.querySelectorAll('[data-start-exam]').forEach((b) => {
      b.addEventListener('click', () => startExamSession(b.getAttribute('data-start-exam')));
    });
    root.querySelectorAll('[data-exam-ans]').forEach((inp) => {
      inp.addEventListener('change', () => {
        if (app.examSession) app.examSession.answers[inp.getAttribute('data-exam-ans')] = inp.value;
      });
    });
    root.querySelectorAll('[data-exam-open]').forEach((ta) => {
      ta.addEventListener('input', () => {
        if (app.examSession) app.examSession.answers[ta.getAttribute('data-exam-open')] = ta.value;
      });
    });
    document.getElementById('btnSubmitExam')?.addEventListener('click', async () => {
      if (!app.examSession) return;
      app.examSession.submitted = true;
      recalcExamScore();
      awardXp(app.examSession.score >= 80 ? 60 : 35, app.examSession.score >= 90 ? 'yazili_90' : 'ilk_yazili');
      app.state.examHistory.unshift({
        id: String(Date.now()),
        date: todayIso(),
        subject: app.examSession.subject,
        score: app.examSession.score,
        weakThemes: app.examSession.weakThemes
      });
      await saveState();
      render();
    });
    root.querySelectorAll('[data-open-score]').forEach((b) => {
      b.addEventListener('click', async () => {
        const [qid, pts] = b.getAttribute('data-open-score').split('|');
        if (!app.examSession) return;
        app.examSession.openScores[qid] = Number(pts);
        recalcExamScore();
        if (app.state.examHistory[0]) app.state.examHistory[0].score = app.examSession.score;
        await saveState();
        render();
      });
    });
    document.getElementById('btnAiAnalyzeExam')?.addEventListener('click', async () => {
      if (!app.examSession) return;
      showToast('🤖 Yapay zeka yazılı sonuçlarını analiz ediyor...');
      const res = await apiJson('/api/ai/solve', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'exam_analysis',
          subject: app.examSession.subject,
          question: `Ön yazılı puanım: ${app.examSession.score}/100. Eksik kaldığım temalar: ${app.examSession.weakThemes.join(', ') || 'Yok, tam puan'}. Yazılıya kadar nasıl çalışmalıyım?`
        })
      });
      app.examSession.aiAnalysis = res?.answer || 'Analiz alınamadı.';
      render();
    });
    document.getElementById('btnExitExam')?.addEventListener('click', () => {
      clearInterval(app.examTimer);
      app.examSession = null;
      render();
    });
    document.getElementById('btnAddUpExam')?.addEventListener('click', async () => {
      const subject = document.getElementById('selUpExamSub')?.value;
      const dateIso = document.getElementById('inpUpExamDate')?.value;
      if (!subject || !dateIso) return showToast('Lütfen ders ve tarih seç');
      app.state.upcomingExams.push({ id: String(Date.now()), subject, dateIso });
      app.state.upcomingExams.sort((a, b) => a.dateIso.localeCompare(b.dateIso));
      await saveState();
      render();
    });
    root.querySelectorAll('[data-del-upexam]').forEach((b) => {
      b.addEventListener('click', async () => {
        const id = b.getAttribute('data-del-upexam');
        app.state.upcomingExams = (app.state.upcomingExams || []).filter((x) => x.id !== id);
        await saveState();
        render();
      });
    });

    // AI Solver events (Photo + Voice + Text + Speak)
    document.getElementById('txtAiQuestion')?.addEventListener('input', (ev) => {
      app.aiQuestionDraft = ev.target.value;
    });
    document.getElementById('inpAiPhoto')?.addEventListener('change', (ev) => {
      const f = ev.target.files?.[0];
      if (!f) return;
      const r = new FileReader();
      r.onload = () => { app.aiImageData = String(r.result || ''); render(); };
      r.readAsDataURL(f);
    });
    document.getElementById('btnClearAiPhoto')?.addEventListener('click', () => { app.aiImageData = ''; render(); });
    document.getElementById('btnVoiceAsk')?.addEventListener('click', () => {
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SR) {
        return showToast('🎙️ Bu tarayıcıda sesli tanıma desteklenmiyor; iOS klavyedeki mikrofon tuşunu kullanabilirsin.');
      }
      if (app.voiceListening && app.voiceRec) {
        try { app.voiceRec.stop(); } catch {}
        app.voiceListening = false;
        render();
        return;
      }
      const rec = new SR();
      rec.lang = 'tr-TR';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      app.voiceRec = rec;
      app.voiceListening = true;
      render();
      showToast('🎙️ Dinliyorum, sorunu sesli söyleyebilirsin...');
      rec.onresult = (ev) => {
        const spoken = ev.results?.[0]?.[0]?.transcript || '';
        if (spoken) {
          app.aiQuestionDraft = (app.aiQuestionDraft ? app.aiQuestionDraft + ' ' : '') + spoken;
          showToast('✅ Sesin yazıya aktarıldı!');
        }
      };
      rec.onerror = () => {
        showToast('🎙️ Mikrofon izni verilmedi veya ses algılanamadı.');
      };
      rec.onend = () => {
        app.voiceListening = false;
        render();
      };
      try { rec.start(); } catch { app.voiceListening = false; render(); }
    });
    document.getElementById('btnSpeakAnswer')?.addEventListener('click', () => {
      if (!('speechSynthesis' in window) || !app.aiLastResult) return showToast('Sesli okuma desteklenmiyor');
      window.speechSynthesis.cancel();
      const text = `${app.aiLastResult.solution || ''}. Kısa yollar: ${(app.aiLastResult.shortcuts || []).join('. ')}`;
      const utt = new SpeechSynthesisUtterance(text);
      utt.lang = 'tr-TR';
      utt.rate = 0.96;
      window.speechSynthesis.speak(utt);
      showToast('🔊 Çözüm sesli okunuyor...');
    });
    document.getElementById('btnAiSolve')?.addEventListener('click', async () => {
      const subject = document.getElementById('selAiSub')?.value || 'Matematik Dersi';
      const question = document.getElementById('txtAiQuestion')?.value?.trim() || app.aiQuestionDraft.trim() || '';
      app.aiQuestionDraft = question;
      if (!question && !app.aiImageData) return showToast('Lütfen soru fotoğrafı yükle, sesli sor veya yaz!');
      app.aiSolving = true;
      render();
      try {
        let res = null;
        try {
          res = await apiJson('/api/ai/solve', {
            method: 'POST',
            body: JSON.stringify({ subject, question, imageData: app.aiImageData }),
            timeoutMs: 30000
          });
        } catch {
          res = solveOfflineLocally(subject, question, Boolean(app.aiImageData));
        }
        app.aiLastResult = res || null;
        app.aiLastAnswer = res?.answer || res?.solution || 'Yanıt alınamadı.';
        app.aiLastProvider = res?.provider || 'Maarif Koçu';
        app.state.aiHistory.unshift({ id: String(Date.now()), ts: new Date().toISOString(), subject, question, hasImage: Boolean(app.aiImageData), answer: app.aiLastAnswer, provider: app.aiLastProvider });
        app.state.aiHistory = app.state.aiHistory.slice(0, 20);
        awardXp(15, 'ai_soru_avcisi');
        await saveState();
      } finally {
        app.aiSolving = false;
        render();
      }
    });
    document.getElementById('btnSaveAiToWrong')?.addEventListener('click', async () => {
      const subject = document.getElementById('selAiSub')?.value || 'Matematik Dersi';
      const question = document.getElementById('txtAiQuestion')?.value?.trim() || 'AI ile çözülen soru';
      app.state.wrongQuestions.unshift({
        id: String(Date.now()), date: todayIso(), subject, theme: 'AI Soru Çözücü',
        note: question, solution: app.aiLastAnswer.slice(0, 500), imageData: app.aiImageData, resolved: false
      });
      await saveState();
      showToast('📸 Yanlış Soru Defterine kaydedildi!');
    });

    // Curriculum & Simulations events
    document.getElementById('btnSyncMebInline')?.addEventListener('click', () => syncGradeFromMeb(app.state.profile.grade));
    root.querySelectorAll('[data-curr-sub]').forEach((b) => {
      b.addEventListener('click', () => { app.currSubject = b.getAttribute('data-curr-sub'); render(); });
    });
    root.querySelectorAll('[data-set-active-unit]').forEach((b) => {
      b.addEventListener('click', async () => {
        const [sub, idx] = b.getAttribute('data-set-active-unit').split('|');
        app.state.progress.activeUnitBySubject[sub] = Number(idx);
        await saveState();
        showToast('📍 Aktif tema güncellendi (Ön Hazırlık & Pekiştirme bu temayı gösterecek)!');
        render();
      });
    });
    root.querySelectorAll('[data-outcome-key]').forEach((chk) => {
      chk.addEventListener('change', async () => {
        const k = chk.getAttribute('data-outcome-key');
        app.state.progress.outcomes[k] = chk.checked;
        if (chk.checked) awardXp(10);
        await saveState();
        render();
      });
    });
    ['rngSimA', 'rngSimB', 'rngSimV0', 'rngSimAcc'].forEach((id) => {
      document.getElementById(id)?.addEventListener('input', (ev) => {
        const v = Number(ev.target.value);
        if (id === 'rngSimA') { app.simA = v; document.getElementById('lblSimA').textContent = v; }
        if (id === 'rngSimB') { app.simB = v; document.getElementById('lblSimB').textContent = v; }
        if (id === 'rngSimV0') { app.simV0 = v; document.getElementById('lblSimV0').textContent = v; }
        if (id === 'rngSimAcc') { app.simAcc = v; document.getElementById('lblSimAcc').textContent = v; }
        drawSimulations();
      });
    });

    // Flashcard & Pomodoro events
    root.querySelectorAll('[data-flash-sub]').forEach((b) => {
      b.addEventListener('click', () => { app.flashSubject = b.getAttribute('data-flash-sub'); app.flashIdx = 0; app.flashFlipped = false; render(); });
    });
    document.getElementById('flashcardBox')?.addEventListener('click', () => { app.flashFlipped = !app.flashFlipped; render(); });
    document.getElementById('btnFlashKnown')?.addEventListener('click', async () => {
      app.flashIdx += 1; app.flashFlipped = false; awardXp(10); await saveState(); render();
    });
    document.getElementById('btnFlashReview')?.addEventListener('click', () => {
      app.flashIdx += 1; app.flashFlipped = false; render();
    });
    document.getElementById('selPomoSub')?.addEventListener('change', (ev) => { app.pomoSubject = ev.target.value; });
    root.querySelectorAll('[data-pomo-min]').forEach((b) => {
      b.addEventListener('click', () => {
        clearInterval(app.pomoTimer); app.pomoRunning = false;
        app.pomoDurationMin = Number(b.getAttribute('data-pomo-min'));
        app.pomoSeconds = app.pomoDurationMin * 60;
        render();
      });
    });
    document.getElementById('btnPomoToggle')?.addEventListener('click', () => {
      app.pomoRunning = !app.pomoRunning;
      if (app.pomoRunning) {
        clearInterval(app.pomoTimer);
        app.pomoTimer = setInterval(async () => {
          app.pomoSeconds = Math.max(0, app.pomoSeconds - 1);
          const d = document.getElementById('pomoClockDisplay');
          if (d) d.textContent = `${String(Math.floor(app.pomoSeconds / 60)).padStart(2, '0')}:${String(app.pomoSeconds % 60).padStart(2, '0')}`;
          if (app.pomoSeconds === 0) {
            clearInterval(app.pomoTimer); app.pomoRunning = false;
            app.state.pomodoro.sessions.push({ date: todayIso(), subject: app.pomoSubject, minutes: app.pomoDurationMin, ts: new Date().toISOString() });
            app.state.pomodoro.totalMinutes = (app.state.pomodoro.totalMinutes || 0) + app.pomoDurationMin;
            awardXp(25, 'pomodoro_ustasi');
            await saveState();
            showToast(`🎉 ${app.pomoDurationMin} dk Pomodoro tamamlandı (+25 XP)!`);
            render();
          }
        }, 1000);
      } else {
        clearInterval(app.pomoTimer);
      }
      render();
    });
    document.getElementById('btnPomoReset')?.addEventListener('click', () => {
      clearInterval(app.pomoTimer); app.pomoRunning = false; app.pomoSeconds = app.pomoDurationMin * 60; render();
    });
    document.getElementById('btnPomoCompleteNow')?.addEventListener('click', async () => {
      clearInterval(app.pomoTimer); app.pomoRunning = false;
      app.state.pomodoro.sessions.push({ date: todayIso(), subject: app.pomoSubject, minutes: app.pomoDurationMin, ts: new Date().toISOString() });
      app.state.pomodoro.totalMinutes = (app.state.pomodoro.totalMinutes || 0) + app.pomoDurationMin;
      app.pomoSeconds = app.pomoDurationMin * 60;
      awardXp(25, 'pomodoro_ustasi');
      await saveState();
      showToast(`✅ ${app.pomoDurationMin} dk çalışma kaydedildi (+25 XP)!`);
      render();
    });

    // Wrong question notebook events
    document.getElementById('inpWrongPhoto')?.addEventListener('change', (ev) => {
      const f = ev.target.files?.[0];
      if (!f) return;
      const r = new FileReader();
      r.onload = () => { app.wrongImageData = String(r.result || ''); render(); };
      r.readAsDataURL(f);
    });
    document.getElementById('btnSaveWrong')?.addEventListener('click', async () => {
      const subject = document.getElementById('selWrongSub')?.value || 'Matematik Dersi';
      const theme = document.getElementById('inpWrongTheme')?.value?.trim() || '';
      const note = document.getElementById('txtWrongNote')?.value?.trim() || '';
      const solution = document.getElementById('txtWrongSol')?.value?.trim() || '';
      if (!note && !app.wrongImageData) return showToast('Fotoğraf veya hata notu ekle!');
      app.state.wrongQuestions.unshift({ id: String(Date.now()), date: todayIso(), subject, theme, note, solution, imageData: app.wrongImageData, resolved: false });
      app.wrongImageData = '';
      awardXp(15);
      await saveState();
      showToast('📸 Yanlış soru kaydedildi!');
      render();
    });
    root.querySelectorAll('[data-wrong-filter]').forEach((b) => {
      b.addEventListener('click', () => { app.wrongFilter = b.getAttribute('data-wrong-filter'); render(); });
    });
    root.querySelectorAll('[data-toggle-wrong]').forEach((b) => {
      b.addEventListener('click', async () => {
        const w = app.state.wrongQuestions.find((x) => x.id === b.getAttribute('data-toggle-wrong'));
        if (w) { w.resolved = !w.resolved; if (w.resolved) awardXp(20); await saveState(); render(); }
      });
    });
    root.querySelectorAll('[data-del-wrong]').forEach((b) => {
      b.addEventListener('click', async () => {
        app.state.wrongQuestions = app.state.wrongQuestions.filter((x) => x.id !== b.getAttribute('data-del-wrong'));
        await saveState();
        render();
      });
    });

    // Parent & Settings events
    document.getElementById('btnAddGrade')?.addEventListener('click', async () => {
      const subject = document.getElementById('selGradeSub')?.value;
      const exam1 = document.getElementById('inpG1')?.value;
      const exam2 = document.getElementById('inpG2')?.value;
      const perf = document.getElementById('inpGp')?.value;
      if (!exam1 && !exam2 && !perf) return showToast('En az bir not gir');
      app.state.grades.push({ id: String(Date.now()), subject, exam1, exam2, perf });
      await saveState();
      render();
    });
    root.querySelectorAll('[data-del-grade]').forEach((b) => {
      b.addEventListener('click', async () => {
        app.state.grades = app.state.grades.filter((x) => x.id !== b.getAttribute('data-del-grade'));
        await saveState();
        render();
      });
    });
    document.getElementById('btnSaveAiCfg')?.addEventListener('click', async () => {
      const res = await apiJson('/api/ai/config', {
        method: 'POST',
        body: JSON.stringify({
          provider: document.getElementById('selAiProv')?.value || 'gemini',
          geminiKey: document.getElementById('inpGeminiKey')?.value?.trim() || '',
          openaiKey: document.getElementById('inpOpenaiKey')?.value?.trim() || ''
        })
      });
      if (res?.ok) {
        app.aiConfig = res;
        showToast('✅ Yapay Zeka ayarları kaydedildi!');
        render();
      }
    });
  }

  async function init() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
    document.querySelectorAll('[data-tab]').forEach((b) => {
      b.addEventListener('click', () => { app.activeTab = b.getAttribute('data-tab'); render(); });
    });
    document.getElementById('btnTheme')?.addEventListener('click', async () => {
      const cur = document.documentElement.getAttribute('data-theme') || 'modern';
      const idx = THEMES.findIndex((t) => t.id === cur);
      applyTheme(THEMES[(idx + 1) % THEMES.length].id);
      await saveState();
    });
    document.getElementById('btnFont')?.addEventListener('click', () => {
      const isLg = document.documentElement.getAttribute('data-font') === 'lg';
      if (isLg) document.documentElement.removeAttribute('data-font');
      else document.documentElement.setAttribute('data-font', 'lg');
      showToast(isLg ? '🔤 Yazı boyutu: Normal' : '🔤 Yazı boyutu: Büyük');
    });
    document.getElementById('btnSyncMeb')?.addEventListener('click', () => {
      syncGradeFromMeb(app.state?.profile?.grade || '9. Sınıf');
    });
    document.getElementById('selGrade')?.addEventListener('change', async (ev) => {
      const newGrade = ev.target.value;
      app.state.profile.grade = newGrade;
      await saveState();
      const gradeObj = app.meb?.grades?.[newGrade];
      const hasEnriched = (gradeObj?.dersler || []).some((d) => (d.uniteler || []).some((u) => (u.outcomes || []).length > 0));
      render();
      if (!hasEnriched) {
        syncGradeFromMeb(newGrade, false);
      }
    });

    // Offline-First yükleme: önce canlı sunucuyu dene, ulaşılamazsa (kütüphane/dışarıda) cihaz hafızasından veya gömülü paketten anında aç!
    let currRes = null, stRes = null, aiRes = null;
    try {
      [currRes, stRes, aiRes] = await Promise.all([
        apiJson('/api/curriculum', { timeoutMs: 3500 }),
        apiJson('/api/state', { timeoutMs: 3500 }),
        apiJson('/api/ai/config', { timeoutMs: 3500 })
      ]);
      if (currRes?.meb) {
        try { localStorage.setItem('nisa_maarif_meb_cache', JSON.stringify(currRes.meb)); } catch {}
      }
      if (currRes?.bank) {
        try { localStorage.setItem('nisa_maarif_bank_cache', JSON.stringify(currRes.bank)); } catch {}
      }
      if (stRes?.state) {
        try { localStorage.setItem('nisa_maarif_state_cache', JSON.stringify(stRes.state)); } catch {}
      }
    } catch {
      // Kütüphanede / dışarıda / internetsiz mod
      const emb = window.__NISA_OFFLINE_BUNDLE__ || {};
      let cachedMeb = emb.meb || {};
      let cachedBank = emb.bank || {};
      let cachedState = null;
      try {
        const cm = localStorage.getItem('nisa_maarif_meb_cache');
        if (cm) cachedMeb = JSON.parse(cm);
        const cb = localStorage.getItem('nisa_maarif_bank_cache');
        if (cb) cachedBank = JSON.parse(cb);
        const cs = localStorage.getItem('nisa_maarif_state_cache');
        if (cs) cachedState = JSON.parse(cs);
      } catch {}
      currRes = { meb: cachedMeb, bank: cachedBank, networkUrl: '' };
      stRes = { state: cachedState };
      aiRes = app.aiConfig;
    }

    app.meb = currRes?.meb || (window.__NISA_OFFLINE_BUNDLE__?.meb || {});
    app.bank = currRes?.bank || (window.__NISA_OFFLINE_BUNDLE__?.bank || {});
    app.networkUrl = currRes?.networkUrl || location.origin;
    app.state = stRes?.state || buildDefaultOfflineState();
    app.aiConfig = aiRes || app.aiConfig;

    applyTheme(app.state?.profile?.theme || localStorage.getItem('nisa_theme') || 'modern');
    updateHeaderBadges();
    render();
    syncPendingWhenOnline();
    initMessagingLoop();
  }

  function formatMsgTime(ts) {
    try {
      return new Date(ts).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  }

  function updateMsgButtonBadge() {
    const btn = document.getElementById('btnOpenMsgs');
    if (!btn) return;
    const unread = (app.messages || []).filter((m) => m.from === 'veli' && !m.seenByNisa).length;
    btn.textContent = unread > 0 ? `💌 Mesaj (${unread})` : '💬 Mesaj';
    btn.classList.toggle('has-unread', unread > 0);
  }

  function renderMsgPopup(highlightLatest = false) {
    const host = document.getElementById('msgPopupHost');
    if (!host) return;
    if (!app.msgPopupOpen) {
      host.innerHTML = '';
      return;
    }
    const msgs = app.messages || [];
    const latestFromDad = [...msgs].reverse().find((m) => m.from === 'veli');
    host.innerHTML = `
      <div class="msg-popup-backdrop" id="msgPopupBackdrop">
        <div class="msg-popup-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
            <h3 style="margin:0;font-size:1.18rem;color:var(--brand);">${highlightLatest ? '💌 Babandan Yeni Mesaj Var!' : '💬 Babanla Mesajlaşma'}</h3>
            <button type="button" class="btn sm" id="btnCloseMsgPopup">✕ Kapat</button>
          </div>
          ${highlightLatest && latestFromDad ? `
            <div style="background:linear-gradient(135deg,rgba(99,102,241,0.16),rgba(236,72,153,0.12));border:2px solid var(--brand);border-radius:14px;padding:13px;margin-bottom:10px;font-size:1.04rem;font-weight:700;">
              "${esc(latestFromDad.text)}"
              <div class="msg-meta">👨‍👧 Babandan • ${esc(formatMsgTime(latestFromDad.ts))}</div>
            </div>
          ` : ''}
          <div class="msg-thread" id="nisaMsgThread">
            ${msgs.length ? msgs.slice(-15).map((m) => `
              <div class="msg-bubble ${m.from === 'veli' ? 'from-veli' : 'from-nisa'}">
                <div>${esc(m.text)}</div>
                <div class="msg-meta">${m.from === 'veli' ? '👨‍👧 Babandan' : '👧 Nisa'} • ${esc(formatMsgTime(m.ts))}</div>
              </div>
            `).join('') : '<div style="text-align:center;color:var(--muted);padding:16px;">Henüz mesaj yok. Babana buradan mesaj yazabilirsin!</div>'}
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;">
            <button type="button" class="btn sm" data-quick-reply="Tamam baba, hemen bakıyorum 💪">💪 Hemen bakıyorum</button>
            <button type="button" class="btn sm" data-quick-reply="Şimdi başlıyorum 📚">📚 Şimdi başlıyorum</button>
            <button type="button" class="btn sm ok" data-quick-reply="Bitirdim bile! ✅">✅ Bitirdim bile!</button>
          </div>
          <div style="display:flex;gap:6px;">
            <input id="inpNisaReply" class="inp" placeholder="Babana cevabını yaz..." />
            <button type="button" class="btn primary" id="btnSendNisaReply">📨 Gönder</button>
          </div>
        </div>
      </div>
    `;
    const th = document.getElementById('nisaMsgThread');
    if (th) th.scrollTop = th.scrollHeight;

    const closeAndMarkSeen = async () => {
      app.msgPopupOpen = false;
      renderMsgPopup(false);
      try {
        const res = await apiJson('/api/messages/seen', { method: 'POST', body: JSON.stringify({ who: 'nisa' }) });
        if (res?.ok) app.messages = res.messages || app.messages;
      } catch {}
      updateMsgButtonBadge();
    };
    const sendReply = async (text) => {
      const clean = String(text || '').trim();
      if (!clean) return;
      try {
        const res = await apiJson('/api/messages/send', {
          method: 'POST',
          body: JSON.stringify({ from: 'nisa', text: clean })
        });
        if (res?.ok) {
          app.messages = res.messages || app.messages;
          await apiJson('/api/messages/seen', { method: 'POST', body: JSON.stringify({ who: 'nisa' }) }).catch(() => {});
          showToast('📨 Cevabın babana gönderildi!');
          renderMsgPopup(false);
          updateMsgButtonBadge();
        }
      } catch {
        showToast('⚠️ Mesaj gönderilemedi (internet bağlantını kontrol et)');
      }
    };

    document.getElementById('btnCloseMsgPopup')?.addEventListener('click', closeAndMarkSeen);
    document.getElementById('msgPopupBackdrop')?.addEventListener('click', (ev) => {
      if (ev.target?.id === 'msgPopupBackdrop') closeAndMarkSeen();
    });
    document.getElementById('btnSendNisaReply')?.addEventListener('click', () => {
      sendReply(document.getElementById('inpNisaReply')?.value || '');
    });
    document.getElementById('inpNisaReply')?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') sendReply(ev.target.value);
    });
    host.querySelectorAll('[data-quick-reply]').forEach((b) => {
      b.addEventListener('click', () => sendReply(b.getAttribute('data-quick-reply')));
    });
  }

  async function pollMessages() {
    try {
      const res = await apiJson('/api/messages', { timeoutMs: 4000 });
      if (!res?.ok) return;
      app.messages = res.messages || [];
      updateMsgButtonBadge();
      const unreadFromDad = app.messages.filter((m) => m.from === 'veli' && !m.seenByNisa);
      if (unreadFromDad.length > 0) {
        const newest = unreadFromDad[unreadFromDad.length - 1];
        if (newest.id !== app.lastPoppedMsgId && !app.msgPopupOpen) {
          app.lastPoppedMsgId = newest.id;
          app.msgPopupOpen = true;
          renderMsgPopup(true);
        }
      } else if (app.msgPopupOpen) {
        // Keep open chat live if new reply arrives
        const th = document.getElementById('nisaMsgThread');
        if (th) {
          th.innerHTML = app.messages.slice(-15).map((m) => `
            <div class="msg-bubble ${m.from === 'veli' ? 'from-veli' : 'from-nisa'}">
              <div>${esc(m.text)}</div>
              <div class="msg-meta">${m.from === 'veli' ? '👨‍👧 Babandan' : '👧 Nisa'} • ${esc(formatMsgTime(m.ts))}</div>
            </div>
          `).join('');
          th.scrollTop = th.scrollHeight;
        }
      }
    } catch {}
  }

  function initMessagingLoop() {
    document.getElementById('btnOpenMsgs')?.addEventListener('click', async () => {
      app.msgPopupOpen = true;
      renderMsgPopup(false);
      try {
        const res = await apiJson('/api/messages/seen', { method: 'POST', body: JSON.stringify({ who: 'nisa' }) });
        if (res?.ok) app.messages = res.messages || app.messages;
      } catch {}
      updateMsgButtonBadge();
    });
    pollMessages();
    setInterval(pollMessages, 8000);
  }

  init();
})();
