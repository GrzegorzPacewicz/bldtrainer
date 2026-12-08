// Ekran Scramblera BLD: scramble z zadaną pierwszą parą (rogi UFR / krawędzie UF), timer, sesje, statystyki
const BldScr = (() => {
    let state = 'idle';          // idle | inspecting | holding | timing
    let holdFrom = 'idle';
    let type = 'corners';        // typ elementów, którego pierwsza para jest ćwiczona
    let pairs = [];              // [{t1, t2}] z ostatniego wyboru w drillerze
    let letterMap = new Map();   // naklejka → litera
    let current = null;
    let scrHistory = [];
    let pos = -1;
    let startTime = 0;
    let inspectStart = 0;
    let tick = null;
    let holdTimeout = null;
    let holdReady = false;
    let lastTouchAt = 0;
    let sessionId = null;
    let lastSolveId = null;      // ostatnie ułożenie (pasek OK / +2 / DNF)
    let rowSolveId = null;       // ułożenie wybrane z listy

    const HOLD = 300;
    const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    const BUFFERS = { corners: 'UFR', edges: 'UF' };
    const el = id => document.getElementById(id);
    const variantKind = () => localStorage.getItem(`bldScrVariant:${type}`) || 'only';
    const sessionVariant = () => (variantKind() === 'full' ? 'full' : type);
    const inspectionOn = () => localStorage.getItem('bldScrInspection') === 'on';
    const exerciseMode = () => localStorage.getItem(`bldScrMode:${type}`) || 'pair';
    const pairSetting = () => JSON.parse(localStorage.getItem(`bldScrPair:${type}`) || 'null') || { t1: '', t2: '', both: true };
    const savePairSetting = v => localStorage.setItem(`bldScrPair:${type}`, JSON.stringify(v));
    const drillerPairs = () => JSON.parse(localStorage.getItem(`bldScrDriller:${type}`) || '[]');
    const exerciseLetters = () => JSON.parse(localStorage.getItem(`bldScrLetters:${type}`) || '[]');
    const exercisePosition = () => Number(localStorage.getItem(`bldScrPos:${type}`) || '1');
    const VARIANT_LABEL = { corners: 'Tylko rogi', edges: 'Tylko krawędzie', full: 'Pełne' };

    function busy() { return state !== 'idle'; }

    function canUse(pieceType, buffer) {
        return BUFFERS[pieceType] && BldScrambler.canonical(buffer) === BldScrambler.canonical(BUFFERS[pieceType]);
    }

    const letterOf = sticker => letterMap.get(sticker) || sticker;
    const pairLabel = (t1, t2) => {
        const a = letterMap.get(t1), b = letterMap.get(t2);
        return a && b ? `${a}${b}` : `${t1} ${t2}`;
    };

    async function loadType(pieceType) {
        type = pieceType;
        localStorage.setItem('bldScrType', type);
        const allAlgs = await getAlgorithmsByPieceAndBuffer(type, BUFFERS[type]);
        letterMap = new Map();
        allAlgs.forEach(a => {
            if (a.lp && a.lp.length === 2 && a.target2) {
                letterMap.set(BldScrambler.canonical(a.target1), a.lp[0]);
                letterMap.set(BldScrambler.canonical(a.target2), a.lp[1]);
            }
        });
        pairs = drillerPairs().filter(([t1, t2]) => BldScrambler.possiblePair(type, t1, t2)).map(([t1, t2]) => ({ t1, t2 }));
    }

    function exerciseReady() {
        return !!currentWant();
    }

    function collapseExercise() {
        if (el('bscr-exercise-box').open) {
            el('bscr-exercise-box').open = false;
            localStorage.setItem('bldScrExerciseOpen', '0');
        }
    }

    function start() {
        renderControls();
        el('bscr-exercise-box').open = !exerciseReady();
        el('bscr-scramble').textContent = 'Generuję…';
        el('bscr-pair').textContent = '';
        el('bscr-delta').textContent = '';
        scrHistory = [];
        pos = -1;
        setTimeout(async () => { newScramble(); await resolveSession(sessionVariant()); renderStats(); }, 30);
    }

    // Wejście z ekranu wyboru podzbioru: zapamiętuje pary z wyboru i przełącza na tryb „Z drillera”
    async function open(pieceType, buffer, selectedAlgs) {
        const list = selectedAlgs
            .filter(a => a.target2 && BldScrambler.possiblePair(pieceType, a.target1, a.target2))
            .map(a => [BldScrambler.canonical(a.target1), BldScrambler.canonical(a.target2)]);
        localStorage.setItem(`bldScrDriller:${pieceType}`, JSON.stringify(list));
        localStorage.setItem(`bldScrMode:${pieceType}`, 'driller');
        await loadType(pieceType);
        showScreen('bld-scrambler-screen');
        start();
    }

    // Wejście z menu głównego
    async function openFromMenu() {
        await loadType(localStorage.getItem('bldScrType') || 'corners');
        showScreen('bld-scrambler-screen');
        start();
    }

    function restartScrambles() {
        renderControls();
        scrHistory = [];
        pos = -1;
        newScramble();
    }

    function currentWant() {
        if (exerciseMode() === 'pair') {
            const p = pairSetting();
            if (!p.t1 || !p.t2 || !BldScrambler.possiblePair(type, p.t1, p.t2)) return null;
            return p.both && Math.random() < 0.5 ? { mode: 'pair', t1: p.t2, t2: p.t1 } : { mode: 'pair', t1: p.t1, t2: p.t2 };
        }
        if (exerciseMode() === 'driller') {
            if (!pairs.length) return null;
            const p = pairs[Math.floor(Math.random() * pairs.length)];
            return Math.random() < 0.5 ? { mode: 'pair', t1: p.t1, t2: p.t2 } : { mode: 'pair', t1: p.t2, t2: p.t1 };
        }
        const stickers = exerciseLetters();
        if (!stickers.length) return null;
        return { mode: 'letter', stickers, position: exercisePosition() };
    }

    function newScramble() {
        if (pos < scrHistory.length - 1) { pos++; showCurrent(); return; }
        const want = currentWant();
        if (!want) {
            el('bscr-scramble').classList.add('scr-msg');
            el('bscr-exercise-box').open = true;
            el('bscr-scramble').textContent = {
                pair: 'Wybierz dwie litery z różnych elementów (panel Ćwiczenie).',
                letter: 'Zaznacz literę w panelu Ćwiczenie.',
                driller: 'Brak par z drillera — wybierz podzbiór w drillerze i naciśnij „Scrambler z tym wyborem”.',
            }[exerciseMode()];
            current = null;
            return;
        }
        try {
            current = BldScrambler.generate(variantKind(), type, want);
        } catch (e) {
            el('bscr-scramble').classList.add('scr-msg');
            el('bscr-scramble').textContent = `Błąd: ${e.message}`;
            current = null;
            return;
        }
        scrHistory.push(current);
        if (scrHistory.length > 50) scrHistory.shift();
        pos = scrHistory.length - 1;
        showCurrent();
    }

    function prevScramble() {
        if (pos <= 0) return;
        pos--;
        showCurrent();
    }

    function showCurrent() {
        current = scrHistory[pos];
        el('bscr-scramble').classList.remove('scr-msg');
        el('bscr-scramble').textContent = current.scramble;
        el('btn-bscr-prev').disabled = pos <= 0;
        el('bscr-pair').textContent = '';
        setTimerText('0.00');
    }

    function exerciseLabel() {
        const mode = exerciseMode();
        if (mode === 'pair') {
            const p = pairSetting();
            if (!p.t1 || !p.t2) return 'wybierz parę';
            if (!BldScrambler.possiblePair(type, p.t1, p.t2)) return 'niemożliwa para (ten sam element)';
            return `para ${letterOf(p.t1)}${letterOf(p.t2)}${p.both ? ` ⇄ ${letterOf(p.t2)}${letterOf(p.t1)}` : ''}`;
        }
        if (mode === 'driller') return `${pairs.length} par z drillera, w obie strony`;
        const letters = exerciseLetters().map(letterOf).join(', ');
        if (!letters) return 'zaznacz literę';
        const posLabel = { 1: 'na 1. miejscu', 2: 'na 2. miejscu', 0: 'na dowolnym miejscu' }[exercisePosition()];
        return `${letters} ${posLabel}`;
    }

    function letterStickers() {
        const buf = type === 'corners' ? 0 : 1;
        return [...BldScrambler.STICKERS[type].entries()]
            .filter(([, s]) => s.piece !== buf)
            .map(([name]) => name)
            .sort((a, b) => letterOf(a).localeCompare(letterOf(b), 'pl') || a.localeCompare(b));
    }

    function renderControls() {
        document.querySelectorAll('#bscr-type [data-type]').forEach(b => b.classList.toggle('active', b.dataset.type === type));
        el('bscr-variant').innerHTML = [['only', 'Tylko', VARIANT_LABEL[type]], ['full', 'Pełne', 'Pełne scramble']].map(([k, l, t]) =>
            `<button type="button" data-variant="${k}" title="${t}" class="${k === variantKind() ? 'active' : ''}">${l}</button>`).join('');
        const mode = exerciseMode();
        document.querySelectorAll('#bscr-ex-mode [data-mode]').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
        document.querySelectorAll('#bld-scrambler-screen .scr-ex-panel').forEach(p => p.classList.toggle('hidden', p.dataset.panel !== mode));
        el('bscr-ex-summary').textContent = exerciseLabel();

        const stickers = letterStickers();
        const opts = sel => '<option value="">—</option>' + stickers.map(s =>
            `<option value="${s}" ${s === sel ? 'selected' : ''}>${escapeHtml(letterOf(s))}${letterMap.has(s) ? '' : ''} (${s})</option>`).join('');
        const p = pairSetting();
        el('bscr-pair-1').innerHTML = opts(p.t1);
        el('bscr-pair-2').innerHTML = opts(p.t2);
        el('bscr-pair-both').checked = p.both !== false;

        document.querySelectorAll('#bscr-ex-pos [data-pos]').forEach(b => b.classList.toggle('active', Number(b.dataset.pos) === exercisePosition()));
        const chosen = new Set(exerciseLetters());
        el('bscr-ex-letters').innerHTML = stickers.map(s =>
            `<button type="button" class="chip ${chosen.has(s) ? 'on' : ''}" data-sticker="${s}" aria-pressed="${chosen.has(s)}" title="${s}">${escapeHtml(letterOf(s))}</button>`).join('');
        el('bscr-ex-driller-info').textContent = pairs.length
            ? `${pairs.length} par z ostatniego wyboru w drillerze (${type === 'corners' ? 'rogi UFR' : 'krawędzie UF'}). Kolejność w parze losowana przy każdym scramblu.`
            : 'Brak par — w drillerze wybierz podzbiór (np. Słabe) i naciśnij „Scrambler z tym wyborem”.';

        el('bscr-inspection').textContent = `Inspekcja: ${inspectionOn() ? 'wł.' : 'wył.'}`;
        el('bscr-inspection').classList.toggle('active', inspectionOn());
    }

    function setTimerText(t, cls = '') {
        const timer = el('bscr-timer');
        timer.textContent = t;
        timer.className = `scr-timer ${cls}`.trim();
    }

    function setFocus(on) { el('bld-scrambler-screen').classList.toggle('focus', on); }

    // ---------- Timer ----------
    function startInspection() {
        state = 'inspecting';
        inspectStart = performance.now();
        setFocus(true);
        clearInterval(tick);
        const upd = () => {
            if (state !== 'inspecting') return;
            const t = (performance.now() - inspectStart) / 1000;
            if (t < 15) setTimerText(String(Math.ceil(15 - t)), 'inspect');
            else if (t < 17) setTimerText('+2', 'inspect over');
            else setTimerText('DNF', 'inspect over');
        };
        upd();
        tick = setInterval(upd, 100);
    }

    function startTiming() {
        clearInterval(tick);
        state = 'timing';
        startTime = performance.now();
        setFocus(true);
        tick = setInterval(() => setTimerText(((performance.now() - startTime) / 1000).toFixed(1), 'running'), 100);
    }

    async function stopTiming() {
        const time = Math.round((performance.now() - startTime) / 10) / 100;
        clearInterval(tick);
        state = 'idle';
        setFocus(false);
        const solved = current;
        if (time >= 0.2 && solved) {
            if (dayKey((await getScrSession(sessionId))?.lastUsed || 0) !== dayKey(Date.now())) await resolveSession(sessionVariant());
            const prevSolve = (await sessionSolves()).pop();
            const prev = prevSolve ? effTime(prevSolve) : undefined;
            lastSolveId = await addScrSolve({ variant: sessionVariant(), time, scramble: solved.scramble, date: Date.now(), sessionId, pair: solved.pair });
            const sess = await getScrSession(sessionId);
            if (sess) await putScrSession({ ...sess, lastUsed: Date.now() });
            renderStats();
            const d = prev === undefined || prev === Infinity ? null : time - prev;
            showPenaltyBar();
            el('bscr-delta').textContent = d === null ? '' : `(${d > 0 ? '+' : ''}${d.toFixed(2)})`;
            el('bscr-delta').className = `scr-delta ${d === null ? '' : d <= 0 ? 'faster' : 'slower'}`;
        }
        pos = scrHistory.length - 1;
        newScramble();
        setTimerText(time.toFixed(2), 'done');
        if (solved) {
            const lp = pairLabel(solved.pair[0], solved.pair[1]);
            const word = typeof getMemo === 'function' ? getMemo(lp, false) : '';
            el('bscr-pair').textContent = `Pierwsza para: ${lp}${word ? ` · ${word}` : ''}`;
        }
    }

    function cancel() {
        clearInterval(tick);
        clearHold();
        state = 'idle';
        setFocus(false);
        setTimerText('0.00');
    }

    function clearHold() {
        if (holdTimeout) clearTimeout(holdTimeout);
        holdTimeout = null;
        holdReady = false;
        el('bscr-timer').classList.remove('holding', 'ready');
    }

    function press() {
        el('bscr-session-menu').classList.add('hidden');
        if (!current) return;
        if (state === 'timing') { stopTiming(); return; }
        if (state !== 'idle' && state !== 'inspecting') return;
        collapseExercise();
        if (state === 'idle' && inspectionOn()) { holdFrom = 'start-inspection'; state = 'holding'; return; }
        holdFrom = state;
        state = 'holding';
        if (holdFrom === 'idle') hidePenaltyBar();
        if (holdFrom === 'idle') setTimerText('0.00');
        el('bscr-timer').classList.add('holding');
        holdTimeout = setTimeout(() => {
            holdTimeout = null;
            holdReady = true;
            el('bscr-timer').classList.replace('holding', 'ready');
            if (holdFrom === 'inspecting') el('bscr-timer').textContent = '0.00';
        }, HOLD);
    }

    function release() {
        if (state !== 'holding') return;
        if (holdFrom === 'start-inspection') { startInspection(); return; }
        const ready = holdReady;
        clearHold();
        if (ready) startTiming();
        else {
            state = holdFrom;
            if (state === 'idle') setTimerText('0.00');
        }
    }

    // ---------- Sesje ----------
    const dayKey = ts => { const d = new Date(ts); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
    function dayName(ts) {
        const d = new Date(ts), now = new Date();
        const base = `${d.getDate()}.${String(d.getMonth() + 1).padStart(2, '0')}`;
        return d.getFullYear() === now.getFullYear() ? base : `${base}.${d.getFullYear()}`;
    }

    async function resolveSession(v) {
        const sessions = await getScrSessions(v);
        const today = dayKey(Date.now());
        let sess = sessions.find(x => x.id === Number(localStorage.getItem(`bldScrSession:${v}`)));
        if (!sess || dayKey(sess.lastUsed || sess.created) !== today) {
            sess = sessions.find(x => x.auto && dayKey(x.created) === today);
            if (!sess) {
                const id = await addScrSession({ variant: v, name: dayName(Date.now()), created: Date.now(), lastUsed: Date.now(), auto: true });
                sess = await getScrSession(id);
            }
        }
        await setSession(sess.id);
    }

    async function setSession(id) {
        sessionId = id;
        localStorage.setItem(`bldScrSession:${sessionVariant()}`, String(id));
        const s = await getScrSession(id);
        if (s) await putScrSession({ ...s, lastUsed: Date.now() });
        await renderSessionSelect();
    }

    async function renderSessionSelect() {
        const sessions = (await getScrSessions(sessionVariant())).reverse();
        const solves = await getScrSolves(sessionVariant());
        const count = id => solves.filter(s => s.sessionId === id).length;
        el('bscr-session').innerHTML = sessions.map(s =>
            `<option value="${s.id}" ${s.id === sessionId ? 'selected' : ''}>${escapeHtml(s.name)} (${count(s.id)})</option>`).join('');
    }

    const sessionVariantKey = () => sessionVariant();

    async function sessionSolves() {
        return (await getScrSolves(sessionVariant())).filter(s => s.sessionId === sessionId);
    }

    async function newSession() {
        const now = new Date();
        const name = prompt('Nazwa nowej sesji:', `${dayName(Date.now())} (${now.getHours()}:${String(now.getMinutes()).padStart(2, '0')})`);
        if (name === null) return;
        const id = await addScrSession({ variant: sessionVariant(), name: name.trim() || dayName(Date.now()), created: Date.now(), lastUsed: Date.now(), auto: false });
        await setSession(id);
        el('bscr-delta').textContent = '';
        renderStats();
    }

    async function renameSession() {
        const s = await getScrSession(sessionId);
        const name = prompt('Nowa nazwa sesji:', s.name);
        if (!name || !name.trim()) return;
        await putScrSession({ ...s, name: name.trim(), auto: false });
        renderSessionSelect();
    }

    async function removeSession() {
        const s = await getScrSession(sessionId);
        const solves = await sessionSolves();
        if (!confirm(`Usunąć sesję „${s.name}”${solves.length ? ` razem z ${solves.length} czasami` : ''}?`)) return;
        await deleteScrSessionWithSolves(s.id, solves.map(x => x.id));
        localStorage.removeItem(`bldScrSession:${sessionVariant()}`);
        const left = await getScrSessions(sessionVariant());
        if (left.length) await setSession(left[left.length - 1].id);
        else await resolveSession(sessionVariant());
        renderStats();
    }

    async function openMerge() {
        const sessions = (await getScrSessions(sessionVariant())).reverse();
        if (sessions.length < 2) { alert('Do scalenia potrzebne są co najmniej dwie sesje.'); return; }
        const solves = await getScrSolves(sessionVariant());
        const count = id => solves.filter(s => s.sessionId === id).length;
        el('bscr-merge-list').innerHTML = sessions.map(s => `
            <label class="checkbox-row"><input type="checkbox" value="${s.id}" ${s.id === sessionId ? 'checked' : ''}/>
                ${escapeHtml(s.name)} (${count(s.id)})</label>`).join('');
        el('bscr-merge-name').value = '';
        el('bscr-merge-warning').classList.add('hidden');
        el('bscr-merge-modal').classList.add('active');
    }

    async function doMerge() {
        const ids = [...el('bscr-merge-list').querySelectorAll('input:checked')].map(i => Number(i.value));
        const warn = msg => { el('bscr-merge-warning').textContent = msg; el('bscr-merge-warning').classList.remove('hidden'); };
        if (ids.length < 2) { warn('Zaznacz co najmniej dwie sesje.'); return; }
        const sessions = (await getScrSessions(sessionVariant())).filter(s => ids.includes(s.id));
        const target = sessions[0];
        const name = el('bscr-merge-name').value.trim() || `${sessions[0].name} – ${sessions[sessions.length - 1].name}`;
        await mergeScrSessions(target.id, name, sessions.slice(1).map(s => s.id), await getScrSolves(sessionVariant()));
        el('bscr-merge-modal').classList.remove('active');
        await setSession(target.id);
        renderStats();
    }

    // ---------- Kary (+2 / DNF) ----------
    function showPenaltyBar(pen = 0) {
        el('bscr-penalty').classList.remove('hidden');
        el('bscr-penalty').querySelectorAll('[data-pen]').forEach(b => b.classList.toggle('active', String(pen) === b.dataset.pen));
    }

    function hidePenaltyBar() {
        el('bscr-penalty').classList.add('hidden');
    }

    async function setPenalty(id, pen) {
        const x = (await getScrSolves(sessionVariantKey())).find(z => z.id === id);
        if (!x) return;
        await putScrSolve({ ...x, penalty: pen === '0' ? 0 : pen === '2' ? 2 : 'dnf' });
        await renderStats();
    }

    async function openRowMenu(id) {
        const x = (await getScrSolves(sessionVariantKey())).find(z => z.id === id);
        if (!x) return;
        rowSolveId = id;
        el('bscr-row-title').textContent = fmtSolve(x);
        el('bscr-row-scramble').textContent = x.scramble;
        el('bscr-row-modal').querySelectorAll('[data-pen]').forEach(b =>
            b.classList.toggle('active', String(x.penalty || 0) === b.dataset.pen));
        el('bscr-row-modal').classList.add('active');
    }

    function closeRowMenu() {
        el('bscr-row-modal').classList.remove('active');
        rowSolveId = null;
    }

    // ---------- Statystyki ----------
    // Kary: penalty 2 (+2) lub 'dnf'; DNF liczony jako Infinity (zasady WCA dla średnich)
    const effTime = x => (x.penalty === 'dnf' ? Infinity : x.time + (x.penalty === 2 ? 2 : 0));
    const fmtT = v => (v === Infinity ? 'DNF' : v === null || v === undefined || isNaN(v) ? '-' : v.toFixed(2));
    const fmtSolve = x => (x.penalty === 'dnf' ? `DNF (${x.time.toFixed(2)})` : x.penalty === 2 ? `${(x.time + 2).toFixed(2)}+` : x.time.toFixed(2));
    const meanOk = a => { const v = a.filter(Number.isFinite); return v.length ? v.reduce((p, q) => p + q, 0) / v.length : NaN; };
    function avgAt(times, i, n, trim) {
        if (i + 1 < n) return NaN;
        const w = times.slice(i + 1 - n, i + 1);
        if (!trim) return w.includes(Infinity) ? Infinity : w.reduce((p, q) => p + q, 0) / n;
        const mid = w.slice().sort((p, q) => p - q).slice(1, -1);
        return mid.includes(Infinity) ? Infinity : mid.reduce((p, q) => p + q, 0) / mid.length;
    }
    const rolling = (times, n, trim) => times.map((_, i) => avgAt(times, i, n, trim));
    const bestOf = arr => { const v = arr.filter(Number.isFinite); return v.length ? Math.min(...v) : NaN; };
    const successRate = arr => {
        if (!arr.length) return '-';
        const ok = arr.filter(Number.isFinite).length;
        return `${ok}/${arr.length} (${Math.round(100 * ok / arr.length)}%)`;
    };

    async function renderStats() {
        const solves = await sessionSolves();
        const times = solves.map(effTime);
        const last = times.length - 1;
        const rows = [['czas', 1, false], ['mo3', 3, false], ['ao5', 5, true], ['ao12', 12, true]];
        const series = {};
        rows.forEach(([name, n, trim]) => { series[name] = n === 1 ? times : rolling(times, n, trim); });
        el('bscr-aos').innerHTML = `ao5: ${fmtT(series.ao5[last])} &nbsp;·&nbsp; ao12: ${fmtT(series.ao12[last])}`;
        el('bscr-stats').innerHTML = `<thead><tr><th></th><th>obecny</th><th>najlepszy</th></tr></thead><tbody>` +
            rows.map(([name]) => `<tr><th>${name}</th><td>${fmtT(series[name][last])}</td><td>${fmtT(bestOf(series[name]))}</td></tr>`).join('') +
            '</tbody>';
        const dnfs = times.filter(t => t === Infinity).length;
        el('bscr-summary').innerHTML = `Ułożenia: <strong>${times.length}</strong> · śr. <strong>${fmtT(meanOk(times))}</strong>` +
            (dnfs ? ` · <span title="skuteczność">✓ ${successRate(times)}</span>` : '');
        const best = bestOf(times);
        el('bscr-times').innerHTML = solves.map((x, i) => ({ x, i })).reverse().map(({ x, i }) => `
            <tr class="scr-row ${times[i] === best ? 'best' : ''} ${x.penalty === 'dnf' ? 'dnf' : ''}" data-id="${x.id}">
                <td>${i + 1}</td><td>${fmtSolve(x)}</td><td>${fmtT(series.ao5[i])}</td><td>${fmtT(series.ao12[i])}</td>
            </tr>`).join('');
        renderSessionSelect();
        return times;
    }

    async function renderStatsPanel() {
        let html = '';
        for (const v of ['corners', 'edges', 'full']) {
            const solves = await getScrSolves(v);
            if (!solves.length) continue;
            const sessions = await getScrSessions(v);
            const times = solves.map(effTime);
            const line = (name, val) => `<div class="stat-row"><span class="stat-label">${name}</span><span class="stat-value">${val}</span></div>`;
            const rows = sessions.slice().reverse().map(sess => {
                const t = solves.filter(s => s.sessionId === sess.id).map(effTime);
                if (!t.length) return '';
                return `<tr><td>${escapeHtml(sess.name)}</td><td>${t.length}</td><td>${fmtT(meanOk(t))}</td>
                    <td>${fmtT(bestOf(t))}</td><td>${successRate(t)}</td><td>${fmtT(bestOf(rolling(t, 5, true)))}</td><td>${fmtT(bestOf(rolling(t, 12, true)))}</td></tr>`;
            }).join('');
            html += `<div class="stats-section"><h3>Scrambler: ${VARIANT_LABEL[v]}</h3>
                ${line('Ułożenia', times.length)}
                ${line('Skuteczność', successRate(times))}
                ${line('Średnia (udane)', fmtT(meanOk(times)) + 's')}
                ${line('Najlepszy', fmtT(bestOf(times)) + 's')}
                ${line('Najlepsze ao5', fmtT(bestOf(rolling(times, 5, true))))}
                ${line('Najlepsze ao12', fmtT(bestOf(rolling(times, 12, true))))}
                <div class="cases-table-wrapper"><table class="cases-table">
                    <thead><tr><th>Sesja</th><th>Wyk.</th><th>Śr.</th><th>Best</th><th>Skut.</th><th>ao5</th><th>ao12</th></tr></thead>
                    <tbody>${rows}</tbody></table></div></div>`;
        }
        return html || '<div class="stats-section"><p>Brak ułożeń w scramblerze.</p></div>';
    }

    function init() {
        el('btn-bscr-back').addEventListener('click', () => { cancel(); window.history.back(); });
        el('bscr-variant').addEventListener('click', e => {
            const b = e.target.closest('[data-variant]');
            if (!b || busy()) return;
            localStorage.setItem(`bldScrVariant:${type}`, b.dataset.variant);
            restartScrambles();
            el('bscr-delta').textContent = '';
            resolveSession(sessionVariant()).then(renderStats);
        });
        el('bscr-inspection').addEventListener('click', () => {
            if (busy()) return;
            localStorage.setItem('bldScrInspection', inspectionOn() ? 'off' : 'on');
            renderControls();
        });
        el('btn-bscr-next').addEventListener('click', () => { if (!busy()) newScramble(); });
        el('btn-bscr-prev').addEventListener('click', () => { if (!busy()) prevScramble(); });
        el('bscr-type').addEventListener('click', async e => {
            const b = e.target.closest('[data-type]');
            if (!b || busy() || b.dataset.type === type) return;
            await loadType(b.dataset.type);
            el('bscr-delta').textContent = '';
            el('bscr-pair').textContent = '';
            restartScrambles();
            await resolveSession(sessionVariant());
            renderStats();
        });
        el('bscr-ex-mode').addEventListener('click', e => {
            const b = e.target.closest('[data-mode]');
            if (!b || busy()) return;
            localStorage.setItem(`bldScrMode:${type}`, b.dataset.mode);
            restartScrambles();
        });
        const onPairChange = e => {
            savePairSetting({ t1: el('bscr-pair-1').value, t2: el('bscr-pair-2').value, both: el('bscr-pair-both').checked });
            restartScrambles();
            if (e.target.id !== 'bscr-pair-both' && current) collapseExercise();
        };
        ['bscr-pair-1', 'bscr-pair-2', 'bscr-pair-both'].forEach(id => el(id).addEventListener('change', onPairChange));
        el('bscr-ex-pos').addEventListener('click', e => {
            const b = e.target.closest('[data-pos]');
            if (!b || busy()) return;
            localStorage.setItem(`bldScrPos:${type}`, b.dataset.pos);
            restartScrambles();
        });
        el('bscr-ex-letters').addEventListener('click', e => {
            const b = e.target.closest('[data-sticker]');
            if (!b || busy()) return;
            const set = new Set(exerciseLetters());
            set.has(b.dataset.sticker) ? set.delete(b.dataset.sticker) : set.add(b.dataset.sticker);
            localStorage.setItem(`bldScrLetters:${type}`, JSON.stringify([...set]));
            restartScrambles();
        });
        el('bscr-times').addEventListener('click', e => {
            const row = e.target.closest('.scr-row');
            if (!row || busy()) return;
            openRowMenu(Number(row.dataset.id));
        });
        el('bscr-penalty').addEventListener('click', async e => {
            const b = e.target.closest('[data-pen]');
            if (!b || !lastSolveId || busy()) return;
            await setPenalty(lastSolveId, b.dataset.pen);
            showPenaltyBar(b.dataset.pen);
            if (b.dataset.pen === 'dnf') el('bscr-delta').textContent = '';
        });
        el('bscr-row-modal').addEventListener('click', async e => {
            if (e.target.id === 'bscr-row-modal' || e.target.closest('[data-close]')) { closeRowMenu(); return; }
            const pen = e.target.closest('[data-pen]');
            if (pen && rowSolveId) {
                await setPenalty(rowSolveId, pen.dataset.pen);
                if (rowSolveId === lastSolveId) showPenaltyBar(pen.dataset.pen);
                closeRowMenu();
                return;
            }
            if (e.target.closest('[data-delete]') && rowSolveId) {
                if (!confirm('Usunąć ten czas?')) return;
                await deleteScrSolve(rowSolveId);
                if (rowSolveId === lastSolveId) hidePenaltyBar();
                closeRowMenu();
                renderStats();
            }
        });
        document.addEventListener('touchstart', e => {
            if (!e.target.closest('#bscr-session-menu') && !e.target.closest('#btn-bscr-session')) el('bscr-session-menu').classList.add('hidden');
        }, { passive: true });
        el('bscr-session').addEventListener('change', async e => {
            if (busy()) return;
            await setSession(Number(e.target.value));
            el('bscr-delta').textContent = '';
            renderStats();
        });
        el('btn-bscr-session').addEventListener('click', e => {
            e.stopPropagation();
            el('bscr-session-menu').classList.toggle('hidden');
        });
        document.addEventListener('click', e => {
            if (!e.target.closest('#bscr-session-menu')) el('bscr-session-menu').classList.add('hidden');
        });
        el('bscr-session-menu').addEventListener('click', e => {
            const b = e.target.closest('[data-action]');
            if (!b || busy()) return;
            el('bscr-session-menu').classList.add('hidden');
            ({ new: newSession, rename: renameSession, merge: openMerge, remove: removeSession })[b.dataset.action]();
        });
        el('bscr-merge-ok').addEventListener('click', doMerge);
        el('bscr-merge-cancel').addEventListener('click', () => el('bscr-merge-modal').classList.remove('active'));

        const tap = el('bscr-tap');
        tap.addEventListener('touchstart', e => { e.preventDefault(); lastTouchAt = Date.now(); press(); }, { passive: false });
        tap.addEventListener('touchend', e => { e.preventDefault(); lastTouchAt = Date.now(); release(); }, { passive: false });
        tap.addEventListener('touchcancel', () => release());
        tap.addEventListener('mousedown', e => { e.preventDefault(); if (Date.now() - lastTouchAt > 800) press(); });
        tap.addEventListener('mouseup', () => { if (Date.now() - lastTouchAt > 800) release(); });
        document.addEventListener('keydown', e => {
            if (!el('bld-scrambler-screen').classList.contains('active')) return;
            if (['SELECT', 'INPUT'].includes(document.activeElement?.tagName)) return;
            if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) press(); }
            else if (e.code === 'Escape' && busy()) { e.preventDefault(); cancel(); }
        });
        document.addEventListener('keyup', e => {
            if (e.code === 'Space' && el('bld-scrambler-screen').classList.contains('active')) release();
        });
    }

    return { init, open, openFromMenu, busy, cancel, canUse, renderStatsPanel };
})();
