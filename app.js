/* My TV — TV linear com vídeos do YouTube */
(() => {
  'use strict';

  const CFG = Object.assign({
    chaveApi: '', fusoHorario: -3, pais: 'BR',
    videosPorCriador: 80, duracaoMinima: 181, duracaoMaxima: 14400,
  }, window.MYTV_CONFIG || {});

  /* ───────────── utilidades ───────────── */
  const PFX = 'mytv:';
  const store = {
    get(k, d = null) { try { const v = localStorage.getItem(PFX + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(PFX + k, JSON.stringify(v)); } catch (e) { console.warn('localStorage cheio?', e); } },
    del(k) { try { localStorage.removeItem(PFX + k); } catch {} },
    keys() { const out = []; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(PFX)) out.push(k.slice(PFX.length)); } } catch {} return out; },
  };
  const $ = (s, r = document) => r.querySelector(s);
  function el(tag, attrs = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k === 'style' && typeof v === 'object') { for (const [sk, sv] of Object.entries(v)) { if (sk.startsWith('--')) n.style.setProperty(sk, sv); else n.style[sk] = sv; } }
      else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
      else if (k === 'html') n.innerHTML = v;
      else n.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) n.append(kid.nodeType ? kid : String(kid));
    return n;
  }
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const DAY = 864e5, WEEK = 7 * DAY;

  /* ───────────── tempo ───────────── */
  const OFFSET = CFG.fusoHorario * 3600e3;
  function weekStart(ts) {
    const w = new Date(ts + OFFSET);
    const dow = (w.getUTCDay() + 6) % 7; // segunda = 0
    return Date.UTC(w.getUTCFullYear(), w.getUTCMonth(), w.getUTCDate() - dow) - OFFSET;
  }
  const weekKey = (ws) => new Date(ws + OFFSET).toISOString().slice(0, 10);
  const fmtHM = (ts) => new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const fmtDia = (key) => { const [y, m, d] = key.split('-'); return `${d}/${m}`; };
  function fmtDur(s) {
    s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    return h ? `${h} h ${String(m).padStart(2, '0')} min` : `${Math.max(1, m)} min`;
  }
  function fmtClock(s) {
    s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`;
  }
  function parseISODur(iso) {
    const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(iso || '');
    if (!m) return 0;
    return (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0);
  }

  /* ───────────── aleatoriedade com semente (igual em todo aparelho) ───────────── */
  function seedFrom(str) {
    let h = 1779033703 ^ str.length;
    for (let i = 0; i < str.length; i++) { h = Math.imul(h ^ str.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
    h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^= h >>> 16) >>> 0;
  }
  function rng(str) {
    let a = seedFrom(str);
    return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  function shuffle(arr, r) { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

  /* ───────────── estado ───────────── */
  const S = {
    ws: 0, wk: '', nextWk: '',
    fileLineup: null, lineup: { canais: [] }, draft: null,
    channels: [],        // runtime: { cfg, per:[], sched, state, creators:[] }
    cur: 0, started: false,
    player: null, ready: false, playing: false, lastTune: 0, pendingTune: null,
    bad: new Set(store.get('ruins', [])),
    fatal: null, loadGen: 0,
    guideFrom: 0, userScrolledAt: 0,
    vod: null,           // favorito tocando sob demanda
  };
  function setWeek() { S.ws = weekStart(Date.now()); S.wk = weekKey(S.ws); S.nextWk = weekKey(S.ws + WEEK); }
  const isActive = (o) => !o.desde || o.desde <= S.wk;

  /* ───────────── API do YouTube ───────────── */
  const apiKey = () => store.get('chave') || CFG.chaveApi || '';
  class ApiError extends Error {}
  async function yt(endpoint, params) {
    const url = new URL('https://www.googleapis.com/youtube/v3/' + endpoint);
    for (const [k, v] of Object.entries({ ...params, key: apiKey() })) if (v != null) url.searchParams.set(k, v);
    let r;
    try { r = await fetch(url); } catch (e) { const err = new ApiError('Sem conexão com o YouTube.'); err.net = true; throw err; }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const reason = j?.error?.errors?.[0]?.reason || '';
      const err = new ApiError(j?.error?.message || ('Erro ' + r.status));
      err.status = r.status; err.reason = reason;
      err.fatal = ['quotaExceeded', 'dailyLimitExceeded', 'keyInvalid', 'accessNotConfigured', 'ipRefererBlocked', 'forbidden'].includes(reason) || /API key not valid/i.test(err.message);
      throw err;
    }
    return j;
  }
  function explainFatal(e) {
    if (e.reason === 'quotaExceeded' || e.reason === 'dailyLimitExceeded') return 'A cota diária da API do YouTube acabou. Ela renova à meia-noite do horário do Pacífico (umas 4h ou 5h da manhã aqui). O que já estava carregado continua funcionando.';
    if (e.reason === 'accessNotConfigured') return 'A YouTube Data API v3 ainda não está ativada no seu projeto do Google Cloud.';
    if (e.reason === 'ipRefererBlocked') return 'A chave está restrita a outro endereço. Confira em "Restrições de aplicativo" se o endereço do seu site está liberado.';
    return 'A chave da API não foi aceita. Confira se copiou inteira.';
  }

  function creatorKey(c) { return 'criador:' + (c.playlist ? 'pl:' + c.playlist : c.id || (c.handle || '').toLowerCase() || (c.nome || '').toLowerCase()); }
  async function resolveCreator(c, { semCache = false } = {}) {
    const key = creatorKey(c);
    if (!semCache) { const hit = store.get(key); if (hit) return hit; }
    // uma playlist específica (ex.: só os episódios de um podcast) em vez de todos os vídeos do canal
    if (c.playlist) {
      const pl = (await yt('playlists', { part: 'snippet', id: c.playlist })).items?.[0];
      if (!pl) return null;
      const res = { id: 'PL:' + c.playlist, titulo: c.nome || pl.snippet.title, handle: null, playlist: true,
        detalhe: `playlist "${pl.snippet.title}" de ${pl.snippet.channelTitle}`,
        thumb: pl.snippet.thumbnails?.default?.url || '', uploads: c.playlist, viaBusca: false };
      store.set(key, res); return res;
    }
    const parts = 'snippet,contentDetails';
    let item = null, viaBusca = false;
    if (c.id) item = (await yt('channels', { part: parts, id: c.id })).items?.[0];
    if (!item && c.handle) item = (await yt('channels', { part: parts, forHandle: c.handle.startsWith('@') ? c.handle : '@' + c.handle })).items?.[0];
    if (!item && (c.nome || c.handle)) {
      const s = await yt('search', { part: 'snippet', type: 'channel', q: c.nome || c.handle, maxResults: 1 });
      const id = s.items?.[0]?.id?.channelId || s.items?.[0]?.snippet?.channelId;
      if (id) { item = (await yt('channels', { part: parts, id })).items?.[0]; viaBusca = true; }
    }
    if (!item) return null;
    const res = {
      id: item.id, titulo: item.snippet.title,
      handle: item.snippet.customUrl || null,
      thumb: item.snippet.thumbnails?.default?.url || '',
      uploads: item.contentDetails.relatedPlaylists.uploads,
      viaBusca,
    };
    store.set(key, res);
    return res;
  }

  function regionOk(rr) {
    if (!rr) return true;
    if (rr.blocked && rr.blocked.includes(CFG.pais)) return false;
    if (rr.allowed && !rr.allowed.includes(CFG.pais)) return false;
    return true;
  }
  // Os N vídeos mais recentes publicados ANTES do início da semana — assim todo aparelho monta a mesma lista.
  async function creatorVideos(res, ws) {
    const N = CFG.videosPorCriador;
    const key = `videos:${res.id}:${weekKey(ws)}:${N}:${CFG.duracaoMinima}:${CFG.duracaoMaxima}`;
    const hit = store.get(key); if (hit) return hit;
    const out = []; let pageToken, pages = 0;
    do {
      const pl = await yt('playlistItems', { part: 'snippet,contentDetails', playlistId: res.uploads, maxResults: 50, pageToken });
      pages++; pageToken = pl.nextPageToken;
      const cand = [];
      for (const it of pl.items || []) {
        const v = it.contentDetails?.videoId;
        const pub = Date.parse(it.contentDetails?.videoPublishedAt || it.snippet?.publishedAt || '');
        if (v && pub && pub < ws) cand.push({ v, t: it.snippet?.title || '' });
      }
      if (cand.length) {
        const det = await yt('videos', { part: 'contentDetails,status', id: cand.map(c => c.v).join(','), maxResults: 50 });
        const byId = new Map((det.items || []).map(i => [i.id, i]));
        for (const c of cand) {
          const d = byId.get(c.v); if (!d) continue;
          const dur = parseISODur(d.contentDetails?.duration);
          if (dur < CFG.duracaoMinima || dur > CFG.duracaoMaxima) continue;
          if (d.status?.embeddable === false || d.status?.privacyStatus !== 'public') continue;
          if (d.contentDetails?.contentRating?.ytRating === 'ytAgeRestricted') continue;
          if (!regionOk(d.contentDetails?.regionRestriction)) continue;
          out.push({ v: c.v, t: c.t, d: dur, c: res.titulo });
          if (out.length >= N) break;
        }
      }
    } while (out.length < N && pageToken && pages < 15);
    store.set(key, out);
    return out;
  }

  /* ───────────── grade ───────────── */
  function buildSchedule(cfg, per, ws) {
    const r = rng(`${cfg.numero}|${cfg.nome}|${weekKey(ws)}`);
    let lists = per.map(l => shuffle(l.filter(x => !S.bad.has(x.v)), r)).filter(l => l.length);
    if (!lists.length) return null;
    // intercala criadores para não passar o mesmo canal do YouTube várias vezes seguidas
    const items = [];
    while (lists.length) {
      for (const l of shuffle(lists, r)) items.push(l.shift());
      lists = lists.filter(l => l.length);
    }
    const starts = new Array(items.length); let acc = 0;
    for (let i = 0; i < items.length; i++) { starts[i] = acc; acc += items[i].d; }
    return { ws, items, starts, T: acc };
  }
  function at(sched, ts) {
    let pos = ((ts - sched.ws) / 1000) % sched.T; if (pos < 0) pos += sched.T;
    let lo = 0, hi = sched.items.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (sched.starts[mid] <= pos) lo = mid; else hi = mid - 1; }
    const item = sched.items[lo], off = pos - sched.starts[lo];
    return { idx: lo, item, offset: off, start: ts - off * 1000, end: ts + (item.d - off) * 1000 };
  }
  function range(sched, from, to) {
    const out = []; const a = at(sched, from); let idx = a.idx, start = a.start;
    while (start < to && out.length < 400) {
      const item = sched.items[idx]; out.push({ item, start, end: start + item.d * 1000 });
      start += item.d * 1000; idx = (idx + 1) % sched.items.length;
    }
    return out;
  }

  /* ───────────── lista de canais: grade padrão (canais.json) ou a sua grade ───────────── */
  const norm = (canais) => JSON.stringify(canais || []);
  async function loadLineup() {
    let file = null;
    try { const r = await fetch('canais.json?t=' + Date.now(), { cache: 'no-store' }); if (r.ok) file = await r.json(); } catch (e) { console.warn('canais.json', e); }
    S.fileLineup = file || { versao: 1, canais: [] };
    // migra rascunho da versão anterior
    const old = store.get('rascunho'); if (old?.canais && !store.get('minhaGrade')) store.set('minhaGrade', { canais: old.canais, atualizado: old.editado || Date.now() });
    store.del('rascunho'); store.del('github');
    applyLineupFromStore();
  }
  const myGrade = () => store.get('minhaGrade', null); // { canais | null, atualizado }
  function applyLineupFromStore() {
    const g = myGrade();
    S.personal = !!g?.canais;
    S.lineup = S.personal ? { versao: 1, canais: g.canais } : clone(S.fileLineup);
  }
  function setMyLineup(canais) { store.set('minhaGrade', { canais: clone(canais), atualizado: Date.now() }); applyLineupFromStore(); CLOUD.pushSoon(); }
  function resetLineup() { store.set('minhaGrade', { canais: null, atualizado: Date.now() }); applyLineupFromStore(); CLOUD.pushSoon(); }
  async function reloadGrid() { buildRuntime(); renderGuide(); renderNow(); await loadAll(); if (S.started && !S.vod) tuneNow(); }

  function buildRuntime() {
    const curNum = S.channels[S.cur]?.cfg.numero ?? store.get('canal', null);
    const old = new Map(S.channels.map(c => [c.cfg.numero + '|' + c.cfg.nome, c]));
    S.channels = S.lineup.canais.filter(isActive).slice().sort((a, b) => a.numero - b.numero).map(cfg => {
      const prev = old.get(cfg.numero + '|' + cfg.nome);
      return { cfg, per: [], sched: prev?.sched || null, state: 'carregando', creators: [] };
    });
    const i = S.channels.findIndex(c => c.cfg.numero === curNum);
    S.cur = i >= 0 ? i : 0;
  }

  async function loadAll() {
    if (!apiKey()) { showSetup(); return; }
    const gen = ++S.loadGen; S.fatal = null; hideMsg();
    const queue = S.channels.slice();
    // o canal atual primeiro
    queue.sort((a, b) => (b === S.channels[S.cur]) - (a === S.channels[S.cur]));
    const worker = async () => {
      while (queue.length && gen === S.loadGen && !S.fatal) {
        const ch = queue.shift();
        try { await loadChannel(ch, gen); }
        catch (e) {
          if (e.fatal) { S.fatal = e; showMsg(explainFatal(e), e.reason === 'keyInvalid' || /API key not valid/i.test(e.message)); }
          else { ch.state = 'erro'; ch.err = e.message; }
        }
        if (gen !== S.loadGen) return;
        renderGuide(); renderNow();
        if (ch === S.channels[S.cur] && S.started) tuneNow();
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    renderDiag();
  }
  async function loadChannel(ch, gen) {
    ch.state = 'carregando'; ch.creators = []; const per = [];
    for (const c of ch.cfg.criadores.filter(isActive)) {
      const info = { cfg: c, res: null, err: null, n: 0 };
      ch.creators.push(info);
      try {
        info.res = await resolveCreator(c);
        if (!info.res) { info.err = 'não encontrado'; continue; }
        const vids = await creatorVideos(info.res, S.ws);
        info.n = vids.length; per.push(vids);
      } catch (e) { if (e.fatal) throw e; info.err = e.message; }
      if (gen !== S.loadGen) return;
    }
    ch.per = per;
    const prevFirst = ch.sched?.items[0]?.v, prevT = ch.sched?.T;
    ch.sched = buildSchedule(ch.cfg, per, S.ws);
    ch.changed = !ch.sched || ch.sched.items[0]?.v !== prevFirst || ch.sched.T !== prevT;
    ch.state = ch.sched ? 'ok' : 'vazio';
  }

  /* ───────────── player ───────────── */
  function loadYT() {
    window.onYouTubeIframeAPIReady = () => {
      S.player = new YT.Player('yt', {
        width: '100%', height: '100%',
        playerVars: { controls: 0, disablekb: 1, rel: 0, playsinline: 1, iv_load_policy: 3, fs: 0, modestbranding: 1, hl: 'pt-BR' },
        events: {
          onReady: () => {
            S.ready = true;
            const vol = store.get('volume', 80); S.player.setVolume(vol); $('#vol').value = vol;
            if (store.get('mudo', false)) S.player.mute();
            syncMuteIcon();
            if (S.started) tuneNow();
          },
          onStateChange: (e) => {
            const st = e.data;
            S.playing = st === 1;
            document.body.classList.toggle('paused', st === 2);
            if (S.vod && (st === 2 || st === 0) && FAV.get(S.vod.v)) FAV.patch(S.vod.v, st === 0 ? { pos: 0, visto: true } : { pos: Math.floor(S.player.getCurrentTime() || 0) });
            if (st === 1) hideMsg(true);
            if (st === 0) tuneNow({ ended: true }); // acabou: vai pro próximo programa da grade
          },
          onError: (e) => {
            const v = S.player.getVideoData?.()?.video_id || S.lastVid;
            console.warn('Vídeo indisponível', v, e.data);
            if (v) { S.bad.add(v); store.set('ruins', [...S.bad]); }
            const ch = S.channels[S.cur];
            if (ch?.per?.length) ch.sched = buildSchedule(ch.cfg, ch.per, S.ws);
            renderGuide(); setTimeout(tuneNow, 300);
          },
        },
      });
    };
    document.head.append(el('script', { src: 'https://www.youtube.com/iframe_api' }));
  }

  function tuneNow({ ended = false } = {}) {
    clearTimeout(S.pendingTune); S.pendingTune = null; S.userPaused = false;
    if (S.vod) {
      if (!ended && S.ready && FAV.get(S.vod.v)) FAV.patch(S.vod.v, { pos: Math.floor(S.player.getCurrentTime?.() || 0) });
      S.vod = null; $('#vodTag').hidden = true; ended = false;
    }
    renderNow();
    const ch = S.channels[S.cur];
    if (!S.started || !S.ready || !ch) return;
    if (!ch.sched) {
      try { S.player.stopVideo(); } catch {}
      if (ch.state === 'carregando') showMsg('Sintonizando ' + ch.cfg.nome + '…');
      else if (!S.fatal) showMsg('Nada no ar neste canal. Confira os criadores em ⚙ Diagnóstico.');
      return;
    }
    hideMsg();
    let a = at(ch.sched, Date.now());
    // o vídeo terminou um pouco antes do previsto: já entra o próximo
    if (ended && a.item.v === S.lastVid && a.item.d - a.offset < 10) {
      const idx = (a.idx + 1) % ch.sched.items.length; a = { idx, item: ch.sched.items[idx], offset: 0 };
    }
    const curV = S.player.getVideoData?.()?.video_id;
    const curT = S.player.getCurrentTime?.() || 0;
    if (curV === a.item.v && Math.abs(curT - a.offset) < 4 && S.player.getPlayerState?.() === 1) return;
    S.lastVid = a.item.v; S.lastTune = Date.now();
    S.player.loadVideoById({ videoId: a.item.v, startSeconds: Math.floor(a.offset) });
    $('#btnLive').hidden = true;
  }
  function tuneSoon() { clearTimeout(S.pendingTune); S.pendingTune = setTimeout(tuneNow, 380); }
  function setChannel(i, { overlay = true } = {}) {
    if (!S.channels.length) return;
    S.cur = (i + S.channels.length) % S.channels.length;
    store.set('canal', S.channels[S.cur].cfg.numero);
    renderNow(); highlightRow(); if (overlay) showZap();
    if (S.started) tuneSoon();
  }
  const zapBy = (d) => setChannel(S.cur + d);

  function start() {
    if (S.started) return;
    S.started = true; $('#power').hidden = true;
    document.body.classList.add('on');
    if (S.ready) { try { S.player.unMute(); if (store.get('mudo', false)) S.player.mute(); } catch {} tuneNow(); }
    showZap();
  }

  // confere se ainda está "ao vivo"
  function checkLive() {
    const ch = S.channels[S.cur];
    const badge = $('#liveBadge');
    if (S.vod) { $('#btnLive').hidden = false; badge.classList.add('late'); badge.lastChild.textContent = 'SOB DEMANDA'; return; }
    if (!S.started || !S.ready || !ch?.sched || Date.now() - S.lastTune < 10000) { badge.classList.remove('late'); return; }
    const a = at(ch.sched, Date.now());
    const v = S.player.getVideoData?.()?.video_id, t = S.player.getCurrentTime?.() || 0, st = S.player.getPlayerState?.();
    if (st === 2) S.userPaused = true;
    // como na TV: se o programa acabou na grade, corta para o próximo (a não ser que você tenha pausado)
    if (v !== a.item.v && st === 1 && !S.userPaused) { tuneNow(); return; }
    const late = v !== a.item.v || Math.abs(t - a.offset) > 20 || st === 2;
    $('#btnLive').hidden = !late;
    badge.classList.toggle('late', late);
    badge.lastChild.textContent = late ? 'FORA DO AO VIVO' : 'AO VIVO';
  }

  /* ───────────── interface: agora ───────────── */
  function renderNow() {
    const ch = S.channels[S.cur];
    $('#chPill').textContent = ch ? String(ch.cfg.numero).padStart(2, '0') : '--';
    if (!ch) { $('#nowCh').textContent = 'Sem canais'; return; }
    document.documentElement.style.setProperty('--ch', ch.cfg.cor || '#7c9cff');
    $('#nowNum').textContent = String(ch.cfg.numero).padStart(2, '0');
    $('#nowCh').textContent = ch.cfg.nome;
    const list = $('#nextList'); list.replaceChildren();
    renderFavState();
    if (S.vod) {
      const f = S.vod;
      $('#nowTitle').textContent = f.t; $('#nowCreator').textContent = f.c;
      $('#nowStart').textContent = '0:00'; $('#nowEnd').textContent = fmtClock(f.d || 0); $('#nowLeft').textContent = 'favorito';
      $('#btnYT').href = `https://www.youtube.com/watch?v=${f.v}`;
      if (ch.sched) { const a = at(ch.sched, Date.now()); list.append(el('li', {}, el('span', { class: 'next-time' }, 'agora'), el('span', { class: 'next-body' }, el('span', { class: 'next-title' }, a.item.t), el('span', { class: 'next-creator' }, 'no ar em ' + ch.cfg.nome)))); }
      return;
    }
    if (!ch.sched) {
      $('#nowTitle').textContent = ch.state === 'carregando' ? 'Sintonizando…' : 'Fora do ar';
      $('#nowCreator').textContent = ''; $('#nowBar').style.width = '0';
      $('#nowStart').textContent = $('#nowEnd').textContent = '--:--'; $('#nowLeft').textContent = '';
      return;
    }
    const now = Date.now(); const a = at(ch.sched, now);
    $('#nowTitle').textContent = a.item.t;
    $('#nowCreator').textContent = a.item.c;
    $('#nowStart').textContent = fmtHM(a.start); $('#nowEnd').textContent = fmtHM(a.end);
    $('#nowLeft').textContent = 'faltam ' + fmtDur((a.end - now) / 1000);
    $('#nowBar').style.width = (100 * (now - a.start) / (a.end - a.start)).toFixed(2) + '%';
    $('#btnYT').href = `https://www.youtube.com/watch?v=${a.item.v}&t=${Math.floor(a.offset)}s`;
    for (const p of range(ch.sched, a.end + 1, a.end + 6 * 3600e3).slice(0, 3)) {
      list.append(el('li', {}, el('span', { class: 'next-time' }, fmtHM(p.start)), el('span', { class: 'next-body' }, el('span', { class: 'next-title' }, p.item.t), el('span', { class: 'next-creator' }, p.item.c))));
    }
  }
  let zapTimer;
  function showZap() {
    const ch = S.channels[S.cur]; if (!ch) return;
    $('#zapNum').textContent = String(ch.cfg.numero).padStart(2, '0');
    $('#zapName').textContent = ch.cfg.nome;
    $('#zapTitle').textContent = ch.sched ? at(ch.sched, Date.now()).item.t : 'Sintonizando…';
    const z = $('#zap'); z.classList.add('show');
    clearTimeout(zapTimer); zapTimer = setTimeout(() => z.classList.remove('show'), 3500);
  }
  function showMsg(text, askKey = false) {
    const m = $('#msg'); m.hidden = false; m.replaceChildren(el('p', {}, text));
    if (askKey) m.append(el('button', { class: 'btn', onclick: () => { showSetup(); } }, 'Trocar a chave'));
  }
  function hideMsg(onlySoft = false) { if (onlySoft && S.fatal) return; if (!S.fatal) $('#msg').hidden = true; }
  function showSetup(err = '') { $('#setup').hidden = false; $('#power').hidden = true; $('#setupErr').textContent = err; setTimeout(() => $('#setupKey').focus(), 50); }

  /* ───────────── interface: guia ───────────── */
  const SLOT = 30 * 60e3;
  const ppm = () => (window.innerWidth < 700 ? 4.2 : 6.5);      // pixels por minuto
  const labelW = () => (window.innerWidth < 700 ? 96 : 190);
  function renderGuide() {
    const g = $('#guide'); const now = Date.now();
    const from = Math.floor(now / SLOT) * SLOT - SLOT, to = from + 9 * SLOT;
    S.guideFrom = from;
    const px = (ts) => ((ts - from) / 60e3) * ppm();
    const width = px(to);
    g.style.setProperty('--label', labelW() + 'px');
    g.style.width = (labelW() + width) + 'px';
    const frag = document.createDocumentFragment();

    const head = el('div', { class: 'g-row g-times' }, el('div', { class: 'g-label g-corner' }, new Date(now).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' })));
    const ticks = el('div', { class: 'g-track', style: { width: width + 'px' } });
    for (let t = from; t < to; t += SLOT) ticks.append(el('span', { class: 'g-tick', style: { left: px(t) + 'px' } }, fmtHM(t)));
    head.append(ticks); frag.append(head);

    S.channels.forEach((ch, i) => {
      const row = el('div', { class: 'g-row' + (i === S.cur ? ' active' : ''), 'data-i': i, style: { '--c': ch.cfg.cor } });
      row.append(el('button', { class: 'g-label', onclick: () => { setChannel(i); if (!S.started) start(); } },
        el('span', { class: 'g-num' }, String(ch.cfg.numero).padStart(2, '0')),
        el('span', { class: 'g-name' }, el('span', { class: 'full' }, ch.cfg.nome), el('span', { class: 'short' }, ch.cfg.curto || ch.cfg.nome))));
      const track = el('div', { class: 'g-track', style: { width: width + 'px' } });
      if (ch.sched) {
        for (const p of range(ch.sched, from, to)) {
          const l = Math.max(0, px(p.start)), r = Math.min(width, px(p.end)), w = r - l;
          if (w <= 0) continue;
          const live = p.start <= now && now < p.end, past = p.end <= now;
          const b = el('button', {
            class: 'g-prog' + (live ? ' live' : '') + (past ? ' past' : '') + (w < 44 ? ' tiny' : ''),
            style: { left: l + 'px', width: Math.max(2, w - 2) + 'px' },
            title: `${fmtHM(p.start)}–${fmtHM(p.end)} · ${p.item.t} (${p.item.c})`,
            onclick: () => { setChannel(i); if (!S.started) start(); },
          });
          if (w >= 44) b.append(el('span', { class: 'p-title' }, p.item.t), el('span', { class: 'p-meta' }, `${fmtHM(p.start)} · ${p.item.c}`));
          track.append(b);
        }
      } else {
        track.append(el('div', { class: 'g-empty', style: { left: Math.max(12, px(now) - 40) + 'px' } }, ch.state === 'carregando' ? 'Sintonizando…' : ch.state === 'erro' ? 'Erro ao carregar' : 'Sem vídeos'));
      }
      row.append(track); frag.append(row);
    });
    const nowLine = el('div', { class: 'g-now', id: 'gNow', style: { left: (labelW() + px(now)) + 'px' } });
    frag.append(nowLine);
    const sc = $('#guideScroll'); const keep = sc.scrollLeft, keepTop = sc.scrollTop;
    g.replaceChildren(frag);
    if (Date.now() - S.userScrolledAt > 90e3) sc.scrollLeft = Math.max(0, px(now) - 90);
    else { sc.scrollLeft = keep; }
    sc.scrollTop = keepTop;
  }
  function moveNowLine() {
    const n = $('#gNow'); if (!n) return;
    n.style.left = (labelW() + ((Date.now() - S.guideFrom) / 60e3) * ppm()) + 'px';
  }
  function highlightRow() {
    document.querySelectorAll('.g-row[data-i]').forEach(r => r.classList.toggle('active', +r.dataset.i === S.cur));
    const row = document.querySelector(`.g-row[data-i="${S.cur}"]`);
    if (row) { const sc = $('#guideScroll'); const top = row.offsetTop, h = row.offsetHeight; if (top < sc.scrollTop + 40 || top + h > sc.scrollTop + sc.clientHeight) sc.scrollTop = top - 40; }
  }

  /* ───────────── editor de canais ───────────── */
  let openCh = null;
  function openEditor() { renderEditor(); $('#dlgEdit').showModal(); }
  function editCanais() { return clone(S.lineup.canais); }
  async function applyEdit(canais, { reload = true } = {}) {
    setMyLineup(canais);
    renderEditor();
    if (reload) await reloadGrid();
  }
  function whenLabel(o) { return !o.desde || o.desde <= S.wk ? null : `entra em ${fmtDia(o.desde)}`; }

  function renderEditor() {
    const list = $('#editList'); list.replaceChildren();
    const canais = S.lineup.canais.slice().sort((a, b) => a.numero - b.numero);
    // de onde vem esta grade
    const bar = $('#draftBar'); bar.hidden = false; bar.className = 'draft-bar' + (S.personal ? ' personal' : '');
    if (S.personal) {
      const reset = el('button', { class: 'btn small ghost', onclick: () => {
        if (!reset.dataset.confirm) { reset.dataset.confirm = '1'; reset.textContent = 'Clique de novo para voltar à grade padrão'; return; }
        resetLineup(); renderEditor(); reloadGrid();
      } }, 'Restaurar grade padrão');
      bar.replaceChildren(el('p', {}, 'Sua grade personalizada · ', CLOUD.user ? 'salva na sua conta' : 'salva só neste aparelho'), reset);
    } else {
      bar.replaceChildren(el('p', {}, 'Esta é a grade padrão. Quando você mudar qualquer coisa, ela vira a sua grade personalizada', CLOUD.user ? ', salva na sua conta.' : ', salva neste aparelho.'));
    }

    for (const cfg of canais) {
      const isOpen = openCh === cfg.numero;
      const card = el('div', { class: 'ed-card' + (isOpen ? ' open' : ''), style: { '--c': cfg.cor } });
      const pend = whenLabel(cfg);
      card.append(el('button', { class: 'ed-head', onclick: () => { openCh = isOpen ? null : cfg.numero; renderEditor(); } },
        el('span', { class: 'ed-num' }, String(cfg.numero).padStart(2, '0')),
        el('span', { class: 'ed-name' }, cfg.nome),
        pend ? el('span', { class: 'tag' }, pend) : null,
        el('span', { class: 'ed-count muted' }, `${cfg.criadores.length} criador${cfg.criadores.length === 1 ? '' : 'es'}`),
        el('span', { class: 'chev', html: '<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>' })));
      if (isOpen) card.append(renderChannelBody(cfg));
      list.append(card);
    }
  }

  function renderChannelBody(cfg) {
    const body = el('div', { class: 'ed-body' });
    // criadores
    const ul = el('ul', { class: 'cr-list' });
    cfg.criadores.forEach((c, idx) => {
      const pend = whenLabel(c);
      const cached = store.get(creatorKey(c));
      ul.append(el('li', {},
        cached?.thumb ? el('img', { src: cached.thumb, alt: '', loading: 'lazy' }) : el('span', { class: 'cr-ph' }),
        el('span', { class: 'cr-name' }, c.nome || c.handle || c.id, c.handle ? el('span', { class: 'muted small' }, ' ' + c.handle) : null),
        pend ? el('span', { class: 'tag' }, pend) : null,
        el('button', { class: 'btn icon ghost small', title: 'Remover', 'aria-label': 'Remover ' + (c.nome || ''), onclick: () => {
          const canais = editCanais(); const ch = canais.find(x => x.numero === cfg.numero); ch.criadores.splice(idx, 1); applyEdit(canais);
        }, html: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>' })));
    });
    if (!cfg.criadores.length) ul.append(el('li', { class: 'muted' }, 'Nenhum criador ainda.'));
    body.append(el('h4', {}, 'Criadores no mix'), ul);

    // adicionar criador
    const add = el('div', { class: 'cr-add' });
    const input = el('input', { type: 'text', placeholder: '@canal, link do canal, link de playlist ou nome', spellcheck: 'false' });
    const result = el('div', { class: 'cr-preview' });
    const form = el('form', { class: 'row-form', onsubmit: async (e) => {
      e.preventDefault(); const q = input.value.trim(); if (!q) return;
      if (!apiKey()) { result.replaceChildren(el('p', { class: 'error' }, 'Configure a chave da API primeiro.')); return; }
      result.replaceChildren(el('p', { class: 'muted' }, 'Procurando…'));
      try {
        const parsed = parseCreatorInput(q);
        const res = await resolveCreator(parsed, { semCache: true });
        if (!res) { result.replaceChildren(el('p', { class: 'error' }, 'Não encontrei esse canal. Tente o @ exato ou o link do canal.')); return; }
        if (cfg.criadores.some(c => c.id === res.id)) { result.replaceChildren(el('p', { class: 'error' }, `${res.titulo} já está neste canal.`)); return; }
        const quando = el('div', { class: 'when' },
          el('label', {}, el('input', { type: 'radio', name: 'q' + cfg.numero, value: 'prox', checked: true }), ` Na próxima atualização da grade (segunda, ${fmtDia(S.nextWk)})`),
          el('label', {}, el('input', { type: 'radio', name: 'q' + cfg.numero, value: 'agora' }), ' Agora'));
        result.replaceChildren(
          el('div', { class: 'cr-found' },
            res.thumb ? el('img', { src: res.thumb, alt: '' }) : null,
            el('div', {}, el('strong', {}, res.titulo), el('div', { class: 'muted small' }, res.detalhe || res.handle || res.id))),
          quando,
          el('div', { class: 'btn-row' },
            el('button', { class: 'btn primary', type: 'button', onclick: () => {
              const agora = quando.querySelector('input:checked').value === 'agora';
              const entry = res.playlist ? { nome: res.titulo, playlist: res.uploads } : { nome: res.titulo, id: res.id };
              if (!res.playlist && res.handle && res.handle.startsWith('@')) entry.handle = res.handle;
              if (!agora) entry.desde = S.nextWk;
              store.set(creatorKey(entry), res);
              const canais = editCanais(); canais.find(x => x.numero === cfg.numero).criadores.push(entry);
              input.value = '';
              applyEdit(canais, { reload: agora });
            } }, 'Adicionar'),
            el('button', { class: 'btn ghost', type: 'button', onclick: () => result.replaceChildren() }, 'Cancelar')));
      } catch (err) { result.replaceChildren(el('p', { class: 'error' }, err.fatal ? explainFatal(err) : err.message)); }
    } }, input, el('button', { class: 'btn', type: 'submit' }, 'Buscar'));
    add.append(el('h4', {}, 'Adicionar canal do YouTube'), form, result);
    body.append(add);

    // dados do canal
    body.append(el('h4', {}, 'Dados do canal'), channelForm(cfg, (data) => {
      const canais = editCanais(); const ch = canais.find(x => x.numero === cfg.numero);
      if (data.numero !== cfg.numero && canais.some(x => x.numero === data.numero)) return 'Já existe um canal com esse número.';
      Object.assign(ch, { nome: data.nome, curto: data.curto, cor: data.cor, numero: data.numero });
      openCh = data.numero; applyEdit(canais);
    }, 'Salvar dados'));

    // excluir
    const del = el('button', { class: 'btn danger ghost', onclick: () => {
      if (del.dataset.confirm) {
        const canais = editCanais().filter(x => x.numero !== cfg.numero); openCh = null; applyEdit(canais);
      } else { del.dataset.confirm = '1'; del.textContent = 'Clique de novo para excluir o canal'; }
    } }, 'Excluir canal');
    body.append(el('div', { class: 'btn-row end' }, del));
    return body;
  }

  function channelForm(cfg, onSave, label, extra) {
    const err = el('p', { class: 'error' });
    const f = el('form', { class: 'stack-form ch-form', onsubmit: (e) => {
      e.preventDefault();
      const data = { numero: parseInt(f.numero.value, 10), nome: f.nome.value.trim(), curto: f.curto.value.trim(), cor: f.cor.value };
      if (!data.nome) { err.textContent = 'Dê um nome ao canal.'; return; }
      if (!(data.numero > 0 && data.numero < 100)) { err.textContent = 'O número precisa ser de 1 a 99.'; return; }
      if (!data.curto) data.curto = data.nome;
      const r = onSave(data); if (typeof r === 'string') err.textContent = r;
    } },
      el('div', { class: 'grid-3' },
        el('label', {}, 'Número', el('input', { name: 'numero', type: 'number', min: 1, max: 99, value: cfg.numero })),
        el('label', { class: 'span2' }, 'Nome', el('input', { name: 'nome', type: 'text', value: cfg.nome || '' }))),
      el('div', { class: 'grid-3' },
        el('label', { class: 'span2' }, 'Nome curto (celular)', el('input', { name: 'curto', type: 'text', value: cfg.curto || '' })),
        el('label', {}, 'Cor', el('input', { name: 'cor', type: 'color', value: cfg.cor || '#7c9cff' }))),
      extra || null,
      el('div', { class: 'btn-row' }, el('button', { class: 'btn primary', type: 'submit' }, label)), err);
    return f;
  }

  function renderNewChannel() {
    const box = $('#newChannel'); box.hidden = false;
    const used = new Set(S.lineup.canais.map(c => c.numero)); let n = 1; while (used.has(n)) n++;
    const palette = ['#7c9cff', '#ff6b6b', '#4ade80', '#fbbf24', '#c084fc', '#22d3ee', '#fb923c', '#f472b6', '#a3e635', '#2dd4bf'];
    const quando = el('div', { class: 'when' },
      el('label', {}, el('input', { type: 'radio', name: 'qnovo', value: 'prox', checked: true }), ` Entra na próxima atualização (segunda, ${fmtDia(S.nextWk)})`),
      el('label', {}, el('input', { type: 'radio', name: 'qnovo', value: 'agora' }), ' Entra agora'));
    box.replaceChildren(el('h4', {}, 'Novo canal'), channelForm({ numero: n, nome: '', curto: '', cor: palette[(n - 1) % palette.length] }, (data) => {
      const canais = editCanais();
      if (canais.some(x => x.numero === data.numero)) return 'Já existe um canal com esse número.';
      const ch = { numero: data.numero, nome: data.nome, curto: data.curto, cor: data.cor, criadores: [] };
      if (quando.querySelector('input:checked').value !== 'agora') ch.desde = S.nextWk;
      canais.push(ch); openCh = data.numero; box.hidden = true; applyEdit(canais);
    }, 'Criar canal', quando));
  }

  function parseCreatorInput(s) {
    s = s.trim(); let m;
    if ((m = s.match(/[?&]list=((?:PL|OLAK5uy_)[\w-]+)/))) return { playlist: m[1] };
    if ((m = s.match(/^((?:PL|OLAK5uy_)[\w-]{10,})$/))) return { playlist: m[1] };
    if ((m = s.match(/youtube\.com\/(@[^\s/?#]+)/i))) return { handle: decodeURIComponent(m[1]) };
    if ((m = s.match(/youtube\.com\/channel\/(UC[\w-]{22})/i))) return { id: m[1] };
    if ((m = s.match(/^(UC[\w-]{22})$/))) return { id: m[1] };
    if (/^@[^\s/?#]+$/.test(s)) return { handle: s };
    if ((m = s.match(/youtube\.com\/(?:c|user)\/([^\s/?#]+)/i))) return { nome: decodeURIComponent(m[1]) };
    return { nome: s };
  }

  /* ───────────── backup manual ───────────── */
  function exportBackup() {
    const data = { app: 'mytv', versao: 1, exportadoEm: new Date().toISOString(), grade: myGrade(), favoritos: FAV.all() };
    const blob = new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' });
    const a = el('a', { href: URL.createObjectURL(blob), download: `mytv-backup-${new Date().toISOString().slice(0, 10)}.json` });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  async function readBackup(file) {
    const box = $('#importBox'); box.hidden = false;
    let data;
    try { data = JSON.parse(await file.text()); } catch { box.replaceChildren(el('p', { class: 'error' }, 'Esse arquivo não é um backup válido.')); return; }
    if (data?.app !== 'mytv' && data?.app !== 'sintonia') { box.replaceChildren(el('p', { class: 'error' }, 'Esse arquivo não é um backup da My TV.')); return; }
    const nCanais = data.grade?.canais?.length || 0, favs = (data.favoritos || []).filter(f => !f.removido);
    const quando = data.exportadoEm ? new Date(data.exportadoEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '';
    const optGrade = el('input', { type: 'checkbox', checked: nCanais > 0, disabled: !nCanais });
    const optFav = el('input', { type: 'checkbox', checked: favs.length > 0, disabled: !favs.length });
    box.replaceChildren(
      el('p', {}, `Backup de ${quando}: `, nCanais ? `grade personalizada com ${nCanais} canais` : 'grade padrão', `, ${favs.length} favorito${favs.length === 1 ? '' : 's'}.`),
      el('label', { class: 'check' }, optGrade, ' Substituir minha grade de canais pela do backup'),
      el('label', { class: 'check' }, optFav, ' Juntar os favoritos do backup aos atuais'),
      el('div', { class: 'btn-row' },
        el('button', { class: 'btn primary', onclick: async () => {
          if (optFav.checked) FAV.write(mergeFavs(FAV.all(), data.favoritos || []));
          if (optGrade.checked && nCanais) { setMyLineup(data.grade.canais); reloadGrid(); }
          box.replaceChildren(el('p', {}, 'Backup importado ✓'));
        } }, 'Importar'),
        el('button', { class: 'btn ghost', onclick: () => { box.hidden = true; } }, 'Cancelar')));
  }

  /* ───────────── favoritos ───────────── */
  // Cada favorito: { v, t, c, d, canal, canalNome, cor, pos, em, ts, visto?, removido? }
  // "removido" fica guardado um tempo para a remoção sincronizar entre aparelhos.
  const FAV = {
    all() { return store.get('favoritos', []) || []; },
    list() { return this.all().filter(f => !f.removido).sort((a, b) => b.em - a.em); },
    get(v) { return this.list().find(f => f.v === v) || null; },
    write(arr, { sync = true } = {}) {
      const cutoff = Date.now() - 90 * DAY;
      store.set('favoritos', arr.filter(f => !(f.removido && f.ts < cutoff)));
      renderFavState(); if ($('#dlgFavs').open) renderFavs();
      if (sync) CLOUD.pushSoon();
    },
    add(entry) { const now = Date.now(); this.write([...this.all().filter(f => f.v !== entry.v), { ...entry, em: now, ts: now }]); },
    remove(v) { this.write(this.all().map(f => f.v === v ? { v, removido: true, ts: Date.now() } : f)); },
    patch(v, p) { this.write(this.all().map(f => f.v === v ? { ...f, ...p, ts: Date.now() } : f)); },
  };
  const sortFav = (arr) => arr.slice().sort((a, b) => (a.v < b.v ? -1 : 1));
  function mergeFavs(a, b) {
    const m = new Map();
    for (const f of [...a, ...b]) { const o = m.get(f.v); if (!o || (f.ts || 0) > (o.ts || 0)) m.set(f.v, f); }
    return [...m.values()];
  }

  function currentPlaying() {
    if (S.vod) return { ...S.vod, pos: Math.floor(S.ready ? (S.player.getCurrentTime?.() || 0) : (S.vod.pos || 0)) };
    const ch = S.channels[S.cur]; if (!ch?.sched) return null;
    const pv = S.ready && S.started ? S.player.getVideoData?.()?.video_id : null;
    let item = pv ? ch.sched.items.find(i => i.v === pv) : null, pos;
    if (item) pos = S.player.getCurrentTime?.() || 0;
    else { const a = at(ch.sched, Date.now()); item = a.item; pos = a.offset; }
    return { v: item.v, t: item.t, c: item.c, d: item.d, canal: ch.cfg.numero, canalNome: ch.cfg.nome, cor: ch.cfg.cor, pos: Math.floor(pos) };
  }
  function renderFavState() {
    const cur = currentPlaying(); const on = !!(cur && FAV.get(cur.v));
    const b = $('#btnFav'); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on);
    b.title = on ? 'Tirar dos favoritos (S)' : 'Favoritar este vídeo (S)';
    const n = FAV.list().filter(f => !f.visto).length; const c = $('#favCount');
    c.hidden = !n; c.textContent = n;
  }
  function toggleFav() {
    const cur = currentPlaying(); if (!cur) return;
    if (FAV.get(cur.v)) { FAV.remove(cur.v); toast('Removido dos favoritos'); }
    else { FAV.add(cur); toast(cur.pos > 30 ? `Salvo nos favoritos · continua de ${fmtClock(cur.pos)}` : 'Salvo nos favoritos'); }
  }
  let toastT;
  function toast(text) { const t = $('#toast'); t.textContent = text; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600); }

  function playVod(f, fromStart = false) {
    $('#dlgFavs').close();
    if (!S.started) { S.started = true; $('#power').hidden = true; document.body.classList.add('on'); }
    S.vod = { ...f }; S.userPaused = false; S.lastTune = Date.now(); clearTimeout(S.pendingTune);
    $('#vodTag').hidden = false; hideMsg();
    const go = () => S.player.loadVideoById({ videoId: f.v, startSeconds: fromStart ? 0 : Math.max(0, (f.pos || 0) - 3) });
    if (S.ready) go(); else { const iv = setInterval(() => { if (S.ready) { clearInterval(iv); go(); } }, 200); }
    renderNow(); checkLive();
  }

  let favFilter = 'todos';
  function openFavs() { renderFavs(); $('#dlgFavs').showModal(); }
  function renderFavs() {
    const all = FAV.list(); const q = $('#favSearch').value.trim().toLowerCase(); const hideSeen = $('#favHideSeen').checked;
    // filtros por canal
    const chips = $('#favChips'); chips.replaceChildren();
    const canais = [...new Map(all.map(f => [f.canal, { n: f.canal, nome: f.canalNome, cor: f.cor }])).values()].sort((a, b) => a.n - b.n);
    if (canais.length > 1) {
      chips.append(el('button', { class: 'chip' + (favFilter === 'todos' ? ' on' : ''), onclick: () => { favFilter = 'todos'; renderFavs(); } }, `Todos · ${all.length}`));
      for (const c of canais) chips.append(el('button', { class: 'chip' + (favFilter === c.n ? ' on' : ''), style: { '--c': c.cor }, onclick: () => { favFilter = c.n; renderFavs(); } }, el('span', { class: 'dot' }), c.nome));
    }
    const items = all.filter(f => (favFilter === 'todos' || f.canal === favFilter) && (!hideSeen || !f.visto) && (!q || (f.t + ' ' + f.c).toLowerCase().includes(q)));
    const ul = $('#favList'); ul.replaceChildren();
    if (!all.length) { ul.append(el('li', { class: 'fav-empty' }, el('p', {}, 'Nenhum favorito ainda.'), el('p', { class: 'muted small' }, 'Enquanto assiste, aperte a estrela ao lado do controle de volume (ou a tecla S).'))); }
    else if (!items.length) ul.append(el('li', { class: 'fav-empty muted' }, 'Nada com esse filtro.'));
    for (const f of items) {
      const resume = f.pos > 30 && f.pos < (f.d || Infinity) - 30;
      ul.append(el('li', { class: 'fav' + (f.visto ? ' seen' : ''), style: { '--c': f.cor || 'var(--ch)' } },
        el('button', { class: 'fav-thumb', title: 'Assistir aqui', onclick: () => playVod(f) },
          el('img', { src: `https://i.ytimg.com/vi/${f.v}/mqdefault.jpg`, alt: '', loading: 'lazy' }),
          f.d ? el('span', { class: 'fav-dur' }, fmtClock(f.d)) : null,
          resume && f.d ? el('span', { class: 'fav-prog', style: { width: (100 * f.pos / f.d).toFixed(1) + '%' } }) : null),
        el('div', { class: 'fav-info' },
          el('div', { class: 'fav-title' }, f.t),
          el('div', { class: 'muted small' }, f.c, ' · ', el('span', { class: 'fav-ch' }, f.canalNome || ''), ' · salvo em ', new Date(f.em).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })),
          el('div', { class: 'fav-actions' },
            el('button', { class: 'btn small primary', onclick: () => playVod(f) }, resume ? `Continuar de ${fmtClock(f.pos)}` : 'Assistir aqui'),
            resume ? el('button', { class: 'btn small', onclick: () => playVod(f, true) }, 'Do início') : null,
            el('a', { class: 'btn small', href: `https://www.youtube.com/watch?v=${f.v}${resume ? `&t=${f.pos}s` : ''}`, target: '_blank', rel: 'noopener' }, 'YouTube'),
            el('button', { class: 'btn small ghost', onclick: () => FAV.patch(f.v, { visto: !f.visto }) }, f.visto ? 'Marcar como não visto' : 'Marcar como visto'),
            el('button', { class: 'btn small ghost danger', onclick: () => FAV.remove(f.v) }, 'Remover')))));
    }
    $('#favSync').textContent = CLOUD.user
      ? 'Salvos na sua conta, aparecem em todos os aparelhos em que você entrar.'
      : CLOUD.enabled() ? 'Salvos só neste aparelho. Entre com sua conta para ver a mesma lista em qualquer aparelho.' : 'Salvos neste aparelho. Use o backup em ⚙ para levar para outro aparelho.';
  }

  /* ───────────── conta (Firebase, a mesma do Ponto, da Oficina e do Ateliê) ───────────── */
  // Sem entrar, tudo fica neste aparelho. Entrando, a grade personalizada, os favoritos
  // e a chave da API ficam num documento só seu no Firestore: usuarios/<seu uid>/mytv/dados.
  const FB_VERSION = '10.12.2';
  const CLOUD = {
    fb: null, user: null, unsub: null, pushT: null, state: '', error: '',
    enabled() { return !!(CFG.firebase && CFG.firebase.apiKey && CFG.firebase.projectId); },
    async init() {
      renderAccount();
      if (!this.enabled()) return;
      try {
        const base = `https://www.gstatic.com/firebasejs/${FB_VERSION}/`;
        const [A, Au, F] = await Promise.all([import(base + 'firebase-app.js'), import(base + 'firebase-auth.js'), import(base + 'firebase-firestore.js')]);
        // app "padrão": no mesmo endereço do github.io, você já entra logada se estiver logada no Ponto/Oficina
        const app = A.getApps().length ? A.getApp() : A.initializeApp(CFG.firebase);
        this.fb = { auth: Au.getAuth(app), Au, db: F.getFirestore(app), F };
        Au.getRedirectResult(this.fb.auth).catch(e => this.fail(e));
        Au.onAuthStateChanged(this.fb.auth, (u) => this.onUser(u));
      } catch (e) { console.warn('Firebase', e); this.error = 'Não consegui carregar o login agora. Tudo continua funcionando neste aparelho.'; renderAccount(); }
    },
    ref() { const parts = (CFG.caminhoFirestore || 'usuarios/{uid}/mytv/dados').replace('{uid}', this.user.uid).split('/').filter(Boolean); return this.fb.F.doc(this.fb.db, ...parts); },
    onUser(u) {
      if (this.unsub) { this.unsub(); this.unsub = null; }
      this.user = u; this.state = u ? 'sincronizando' : ''; this.error = '';
      renderAccount(); refreshSyncLabels();
      if (!u) return;
      this.unsub = this.fb.F.onSnapshot(this.ref(), (snap) => this.onRemote(snap.exists() ? snap.data() : null), (e) => {
        console.warn('Firestore', e);
        this.state = 'erro';
        this.error = e.code === 'permission-denied' ? 'O Firestore recusou o acesso. Confira as regras de usuarios/{uid} no Firebase.' : 'Não consegui sincronizar agora. Suas mudanças ficam neste aparelho e vão quando a conexão voltar.';
        renderAccount();
      });
    },
    onRemote(data) {
      data = data || {};
      let push = false, gridChanged = false;
      // favoritos: junta os dois lados, vale a mudança mais recente de cada vídeo
      const rem = data.favoritos || [];
      const merged = mergeFavs(rem, FAV.all());
      FAV.write(merged, { sync: false });
      if (JSON.stringify(sortFav(merged)) !== JSON.stringify(sortFav(rem))) push = true;
      // grade: vale a versão salva por último
      const local = myGrade(), remG = data.grade || null;
      if (remG && (remG.atualizado || 0) > (local?.atualizado || 0)) {
        gridChanged = norm(remG.canais) !== norm(local?.canais);
        store.set('minhaGrade', { canais: remG.canais ?? null, atualizado: remG.atualizado });
        applyLineupFromStore();
      } else if (local && (local.atualizado || 0) > (remG?.atualizado || 0)) push = true;
      // chave da API
      const hadKey = !!apiKey();
      if (data.chaveApi && !store.get('chave')) store.set('chave', data.chaveApi);
      else if (!data.chaveApi && store.get('chave')) push = true;
      this.state = 'ok'; this.error = ''; renderAccount(); refreshSyncLabels();
      if (!hadKey && apiKey()) { $('#setup').hidden = true; if (!S.started) $('#power').hidden = false; S.fatal = null; hideMsg(); }
      if (gridChanged || (!hadKey && apiKey())) { reloadGrid(); if ($('#dlgEdit').open) renderEditor(); }
      if (push) this.pushSoon(200);
    },
    pushSoon(ms = 1200) { if (!this.user) return; clearTimeout(this.pushT); this.pushT = setTimeout(() => this.push(), ms); },
    async push() {
      if (!this.user || !this.fb) return;
      const g = myGrade();
      const data = clone({ app: 'mytv', favoritos: FAV.all(), grade: g ? { canais: g.canais ?? null, atualizado: g.atualizado || Date.now() } : null, chaveApi: store.get('chave') || null });
      data.atualizadoEm = this.fb.F.serverTimestamp();
      try { await this.fb.F.setDoc(this.ref(), data); this.state = 'ok'; }
      catch (e) { console.warn('push', e); this.state = 'erro'; this.error = e.code === 'permission-denied' ? 'O Firestore recusou a gravação. Confira as regras de usuarios/{uid} no Firebase.' : 'Não consegui salvar na conta agora. Fica salvo neste aparelho e tento de novo depois.'; }
      renderAccount();
    },
    async google() {
      const { Au, auth } = this.fb; const prov = new Au.GoogleAuthProvider();
      try { await Au.signInWithPopup(auth, prov); }
      catch (e) {
        if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment', 'auth/cancelled-popup-request'].includes(e.code)) return Au.signInWithRedirect(auth, prov);
        this.fail(e);
      }
    },
    async email(mode, email, senha) {
      const { Au, auth } = this.fb;
      try {
        if (mode === 'criar') await Au.createUserWithEmailAndPassword(auth, email, senha);
        else if (mode === 'esqueci') { await Au.sendPasswordResetEmail(auth, email); this.error = ''; accountNote('Enviei um e-mail para redefinir a senha.'); return; }
        else await Au.signInWithEmailAndPassword(auth, email, senha);
      } catch (e) { this.fail(e); }
    },
    async signOut() { if (this.fb && this.user) { clearTimeout(this.pushT); await this.push(); await this.fb.Au.signOut(this.fb.auth); } },
    fail(e) {
      if (!e || e.code === 'auth/popup-closed-by-user' || e.code === 'auth/cancelled-popup-request') return;
      console.warn('auth', e);
      const msgs = {
        'auth/invalid-credential': 'E-mail ou senha incorretos.', 'auth/wrong-password': 'E-mail ou senha incorretos.', 'auth/user-not-found': 'Não existe conta com esse e-mail.',
        'auth/invalid-email': 'Esse e-mail não parece válido.', 'auth/email-already-in-use': 'Já existe uma conta com esse e-mail. Use "Entrar".',
        'auth/weak-password': 'A senha precisa ter pelo menos 6 caracteres.', 'auth/too-many-requests': 'Muitas tentativas. Espere um pouco e tente de novo.',
        'auth/operation-not-allowed': 'Esse jeito de entrar não está ativado no seu Firebase (Authentication → Sign-in method).',
        'auth/unauthorized-domain': `Este endereço (${location.hostname}) não está autorizado no Firebase (Authentication → Settings → Authorized domains).`,
        'auth/network-request-failed': 'Sem conexão. Tente de novo.',
      };
      accountNote(msgs[e.code] || 'Não deu certo: ' + (e.message || e.code), true);
    },
  };
  function refreshSyncLabels() { if ($('#dlgFavs').open) renderFavs(); if ($('#dlgEdit').open) renderEditor(); }
  function accountNote(text, isErr = false) { const n = $('#accNote'); if (n) { n.textContent = text; n.className = isErr ? 'error' : 'muted small'; } }

  function renderAccount() {
    const btn = $('#btnAccount'); const u = CLOUD.user;
    btn.hidden = !CLOUD.enabled();
    $('#setupLogin').hidden = !CLOUD.enabled() || !!u;
    btn.classList.toggle('in', !!u);
    const label = $('#accLabel'), av = $('#accAvatar');
    if (u) {
      label.textContent = (u.displayName || u.email || 'Conta').split(' ')[0];
      av.textContent = (u.displayName || u.email || '?').trim()[0].toUpperCase();
      av.style.backgroundImage = u.photoURL ? `url("${u.photoURL}")` : ''; av.classList.toggle('photo', !!u.photoURL);
      btn.title = CLOUD.state === 'erro' ? 'Problema ao sincronizar' : 'Sua conta';
      btn.classList.toggle('warn', CLOUD.state === 'erro');
    } else { label.textContent = 'Entrar'; av.textContent = ''; av.style.backgroundImage = ''; av.classList.remove('photo'); btn.classList.remove('warn'); }
    if ($('#dlgAccount').open) renderAccountBody();
  }
  function openAccount() { renderAccountBody(); $('#dlgAccount').showModal(); }
  function renderAccountBody() {
    const body = $('#accBody'); const u = CLOUD.user;
    if (!CLOUD.fb) { body.replaceChildren(el('p', { class: CLOUD.error ? 'error' : 'muted' }, CLOUD.error || 'Carregando…')); return; }
    if (u) {
      body.replaceChildren(
        el('div', { class: 'acc-who' }, el('span', { class: 'acc-avatar big' + (u.photoURL ? ' photo' : ''), style: u.photoURL ? { backgroundImage: `url("${u.photoURL}")` } : {} }, u.photoURL ? '' : (u.displayName || u.email || '?')[0].toUpperCase()),
          el('div', {}, el('strong', {}, u.displayName || u.email), u.displayName ? el('div', { class: 'muted small' }, u.email) : null)),
        el('p', { class: CLOUD.state === 'erro' ? 'error' : 'muted small' }, CLOUD.state === 'erro' ? CLOUD.error : CLOUD.state === 'ok' ? 'Sua grade de canais e seus favoritos estão salvos na sua conta e aparecem em qualquer aparelho em que você entrar.' : 'Sincronizando…'),
        el('div', { class: 'btn-row' }, el('button', { class: 'btn', onclick: async () => { await CLOUD.signOut(); $('#dlgAccount').close(); } }, 'Sair')),
        el('p', { class: 'muted small' }, 'Ao sair, uma cópia continua neste aparelho.'));
      return;
    }
    const metodos = CFG.metodosLogin || ['google', 'email'];
    const email = el('input', { type: 'email', placeholder: 'E-mail', autocomplete: 'email' });
    const senha = el('input', { type: 'password', placeholder: 'Senha', autocomplete: 'current-password' });
    const go = (mode) => (e) => { e?.preventDefault(); accountNote(''); if (!email.value.trim()) return accountNote('Digite seu e-mail.', true); if (mode !== 'esqueci' && !senha.value) return accountNote('Digite a senha.', true); CLOUD.email(mode, email.value.trim(), senha.value); };
    body.replaceChildren(
      el('p', { class: 'muted' }, 'Entre com a mesma conta do Ponto, da Oficina e do Ateliê para guardar sua grade de canais e seus favoritos e ver tudo em qualquer aparelho. Sem entrar, tudo continua funcionando e fica salvo só neste aparelho.'),
      metodos.includes('google') ? el('button', { class: 'btn google', onclick: () => CLOUD.google(), html: '<svg viewBox="0 0 24 24" style="stroke:none"><path fill="#4285F4" d="M22.6 12.3c0-.8-.1-1.5-.2-2.3H12v4.3h5.9a5 5 0 0 1-2.2 3.3v2.7h3.6c2.1-1.9 3.3-4.8 3.3-8z"/><path fill="#34A853" d="M12 23c3 0 5.5-1 7.3-2.7l-3.6-2.7c-1 .7-2.2 1.1-3.7 1.1a6.4 6.4 0 0 1-6-4.4H2.3v2.8A11 11 0 0 0 12 23z"/><path fill="#FBBC05" d="M6 14.3a6.6 6.6 0 0 1 0-4.2V7.3H2.3a11 11 0 0 0 0 9.8z"/><path fill="#EA4335" d="M12 5.4c1.6 0 3 .6 4.2 1.6l3.1-3.1A11 11 0 0 0 2.3 7.3L6 10.1a6.4 6.4 0 0 1 6-4.7z"/></svg>Entrar com Google' }) : null,
      metodos.includes('google') && metodos.includes('email') ? el('div', { class: 'or' }, 'ou') : null,
      metodos.includes('email') ? el('form', { class: 'stack-form', onsubmit: go('entrar') }, email, senha,
        el('div', { class: 'btn-row' },
          el('button', { class: 'btn primary', type: 'submit' }, 'Entrar'),
          el('button', { class: 'btn', type: 'button', onclick: go('criar') }, 'Criar conta'),
          el('button', { class: 'btn ghost', type: 'button', onclick: go('esqueci') }, 'Esqueci a senha'))) : null,
      el('p', { id: 'accNote', class: 'muted small' }, CLOUD.error || ''));
  }

  /* ───────────── instalar como app ───────────── */
  let installEvt = null;
  const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  function setupInstall() {
    window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; renderInstall(); });
    window.addEventListener('appinstalled', () => { installEvt = null; renderInstall(); toast('My TV instalada ✓'); });
    renderInstall();
  }
  function renderInstall() {
    $('#btnInstall').hidden = !installEvt || isStandalone();
    const box = $('#installInfo'); if (!box) return;
    $('#btnInstall2').hidden = !installEvt;
    box.textContent = isStandalone() ? 'Você já está usando a My TV como app ✓'
      : installEvt ? 'Instala a My TV como um app: ícone próprio, abre em tela cheia, sem a barra do navegador.'
      : isIOS() ? 'No iPhone/iPad: abra no Safari, toque em Compartilhar (quadrado com seta) e depois em "Adicionar à Tela de Início".'
      : 'No Chrome ou Edge: menu ⋮ → "Instalar My TV" (ou "Adicionar à tela inicial" no Android). Se a opção não aparecer, recarregue a página uma vez.';
  }
  async function installApp() {
    if (!installEvt) { openSettings(); return; }
    installEvt.prompt(); const r = await installEvt.userChoice.catch(() => null);
    if (r?.outcome === 'accepted') installEvt = null; renderInstall();
  }

  /* ───────────── configurações ───────────── */
  function openSettings() {
    const src = store.get('chave') ? 'Usando a chave salva neste aparelho.' : CFG.chaveApi ? 'Usando a chave do config.js.' : 'Nenhuma chave configurada.';
    $('#keySource').textContent = src;
    $('#keyInput').value = store.get('chave') || '';
    $('#importBox').hidden = true; renderInstall();
    renderDiag(); $('#dlgSettings').showModal();
  }
  function renderDiag() {
    const d = $('#diag'); if (!d) return; d.replaceChildren();
    for (const ch of S.channels) {
      const box = el('div', { class: 'diag-ch', style: { '--c': ch.cfg.cor } },
        el('div', { class: 'diag-title' }, el('span', { class: 'g-num' }, String(ch.cfg.numero).padStart(2, '0')), ' ', ch.cfg.nome,
          ch.sched ? el('span', { class: 'muted small' }, ` · ${ch.sched.items.length} vídeos · ciclo de ${fmtDur(ch.sched.T)}`) : null));
      const ul = el('ul', {});
      for (const c of ch.creators) {
        ul.append(el('li', { class: c.err ? 'bad' : '' },
          el('span', {}, c.cfg.nome || c.cfg.handle),
          el('span', { class: 'muted' }, ' → '),
          c.res ? el('span', {}, c.res.detalhe || c.res.titulo, c.res.viaBusca ? el('em', { class: 'muted small' }, ' (achado pela busca)') : null, el('span', { class: 'muted small' }, ` · ${c.n} vídeos`)) : el('span', { class: 'error' }, c.err || '…')));
      }
      const pend = ch.cfg.criadores.filter(c => !isActive(c));
      for (const c of pend) ul.append(el('li', { class: 'muted' }, `${c.nome || c.handle} entra em ${fmtDia(c.desde)}`));
      box.append(ul); d.append(box);
    }
    const futuros = S.lineup.canais.filter(c => !isActive(c));
    for (const c of futuros) d.append(el('p', { class: 'muted small' }, `Canal ${c.numero} · ${c.nome} entra em ${fmtDia(c.desde)}`));
  }

  /* ───────────── eventos ───────────── */
  function bind() {
    $('#btnPower').onclick = start;
    $('#btnPrev').onclick = () => zapBy(-1);
    $('#btnNext').onclick = () => zapBy(1);
    $('#btnLive').onclick = () => { S.lastTune = 0; const v = S.player?.getVideoData?.()?.video_id; if (v) { try { S.player.stopVideo(); } catch {} } tuneNow(); };
    $('#btnPlay').onclick = togglePlay;
    $('#btnMute').onclick = toggleMute;
    $('#vol').oninput = (e) => { const v = +e.target.value; store.set('volume', v); if (S.ready) { S.player.setVolume(v); if (v > 0 && S.player.isMuted()) { S.player.unMute(); store.set('mudo', false); syncMuteIcon(); } } };
    $('#btnFull').onclick = toggleFull;
    $('#btnSettings').onclick = openSettings;
    $('#btnEdit').onclick = openEditor;
    $('#btnFavs').onclick = openFavs;
    $('#btnFav').onclick = toggleFav;
    $('#favSearch').oninput = renderFavs;
    $('#favHideSeen').onchange = renderFavs;
    $('#btnNewChannel').onclick = renderNewChannel;
    $('#shield').onclick = () => { if (!S.started) start(); else showZap(); };
    document.querySelectorAll('dialog [data-close]').forEach(b => b.onclick = () => b.closest('dialog').close());
    document.querySelectorAll('dialog').forEach(d => d.addEventListener('click', (e) => { if (e.target === d) d.close(); }));

    $('#setupForm').onsubmit = (e) => {
      e.preventDefault(); const k = $('#setupKey').value.trim();
      if (!/^AIza[\w-]{30,}$/.test(k)) { $('#setupErr').textContent = 'Isso não parece uma chave de API (começa com AIza).'; return; }
      store.set('chave', k); CLOUD.pushSoon(); $('#setup').hidden = true; S.fatal = null; hideMsg();
      if (!S.started) $('#power').hidden = false;
      loadAll();
    };
    $('#keyForm').onsubmit = (e) => {
      e.preventDefault(); const k = $('#keyInput').value.trim();
      if (k) store.set('chave', k); else store.del('chave'); CLOUD.pushSoon();
      $('#dlgSettings').close(); S.fatal = null; $('#msg').hidden = true; $('#setup').hidden = true; loadAll();
    };
    $('#btnExport').onclick = exportBackup;
    $('#btnImport').onclick = () => $('#importFile').click();
    $('#importFile').onchange = (e) => { const f = e.target.files[0]; if (f) readBackup(f); e.target.value = ''; };
    $('#btnAccount').onclick = openAccount;
    $('#setupLogin').onclick = openAccount;
    $('#btnInstall').onclick = installApp;
    $('#btnInstall2').onclick = installApp;
    $('#btnClearCache').onclick = () => {
      for (const k of store.keys()) if (k.startsWith('videos:') || k.startsWith('criador:')) store.del(k);
      S.bad.clear(); store.del('ruins');
      $('#dlgSettings').close(); buildRuntime(); S.channels.forEach(c => c.sched = null); renderGuide(); loadAll();
    };
    $('#btnClearAll').onclick = (e) => {
      const b = e.currentTarget;
      if (!b.dataset.confirm) { b.dataset.confirm = '1'; b.textContent = 'Clique de novo para apagar tudo deste aparelho'; return; }
      CLOUD.signOut?.();
      for (const k of store.keys()) store.del(k); location.reload();
    };

    const sc = $('#guideScroll');
    sc.addEventListener('scroll', () => { S.userScrolledAt = Date.now(); }, { passive: true });
    sc.addEventListener('wheel', (e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && e.shiftKey) { sc.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });

    let digits = '', digitTimer;
    document.addEventListener('keydown', (e) => {
      if (document.querySelector('dialog[open]')) return;
      const t = e.target; if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
      const k = e.key;
      if (!S.started && (k === 'Enter' || k === ' ')) { if (!$('#setup').hidden) return; e.preventDefault(); start(); return; }
      if (k === 'ArrowUp' || k === 'PageUp' || k === 'ChannelUp') { e.preventDefault(); zapBy(-1); }
      else if (k === 'ArrowDown' || k === 'PageDown' || k === 'ChannelDown') { e.preventDefault(); zapBy(1); }
      else if (k === ' ' || k === 'k' || k === 'MediaPlayPause') { e.preventDefault(); togglePlay(); }
      else if (k === 'm' || k === 'M') toggleMute();
      else if (k === 'f' || k === 'F') toggleFull();
      else if (k === 'e' || k === 'E') openEditor();
      else if (k === 's' || k === 'S') toggleFav();
      else if (k === 'l' || k === 'L') openFavs();
      else if (k === 'i' || k === 'Enter') showZap();
      else if (/^[0-9]$/.test(k)) {
        digits += k; clearTimeout(digitTimer);
        const go = () => { const n = parseInt(digits, 10); digits = ''; const i = S.channels.findIndex(c => c.cfg.numero === n); if (i >= 0) setChannel(i); };
        const could = S.channels.some(c => String(c.cfg.numero).startsWith(digits) && String(c.cfg.numero) !== digits);
        if (could) digitTimer = setTimeout(go, 1100); else go();
      }
    });
    let resizeT; window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(renderGuide, 150); });
    // depois de um clique dentro do vídeo (ex.: "Pular anúncio"), devolve o foco para o app,
    // senão as setas e os números param de trocar de canal
    window.addEventListener('blur', () => setTimeout(() => {
      const f = document.activeElement;
      if (f && f.tagName === 'IFRAME' && !document.querySelector('dialog[open]')) { f.blur(); window.focus(); }
    }, 400));
    document.addEventListener('fullscreenchange', () => document.body.classList.toggle('full', !!document.fullscreenElement));
    let idleT; const stage = $('#stage');
    stage.addEventListener('mousemove', () => { stage.classList.add('awake'); clearTimeout(idleT); idleT = setTimeout(() => stage.classList.remove('awake'), 2500); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && S.started) { renderNow(); checkLive(); } });
  }
  function togglePlay() {
    if (!S.ready || !S.started) return;
    if (S.player.getPlayerState() === 2) { S.player.playVideo(); } else S.player.pauseVideo();
  }
  function toggleMute() {
    if (!S.ready) return;
    if (S.player.isMuted()) { S.player.unMute(); store.set('mudo', false); } else { S.player.mute(); store.set('mudo', true); }
    setTimeout(syncMuteIcon, 60);
  }
  function syncMuteIcon() { document.body.classList.toggle('muted-on', !!(S.ready && S.player.isMuted())); }
  function toggleFull() {
    const stage = $('#stage');
    if (document.fullscreenElement) document.exitFullscreen?.();
    else (stage.requestFullscreen || stage.webkitRequestFullscreen)?.call(stage);
  }

  /* ───────────── relógios ───────────── */
  function tickSecond() {
    $('#clock').textContent = fmtHM(Date.now());
    if (S.vod) {
      const t = S.ready ? (S.player.getCurrentTime?.() || 0) : 0;
      $('#nowBar').style.width = S.vod.d ? (100 * t / S.vod.d).toFixed(2) + '%' : '0';
      $('#nowStart').textContent = fmtClock(t);
    } else if (S.channels[S.cur]?.sched) {
      const a = at(S.channels[S.cur].sched, Date.now());
      $('#nowBar').style.width = (100 * (Date.now() - a.start) / (a.end - a.start)).toFixed(2) + '%';
    }
  }
  let lastMinute = 0;
  function tickMinute() {
    if (weekStart(Date.now()) !== S.ws) { // virou a semana: grade nova
      setWeek(); cleanupCache(); buildRuntime(); S.channels.forEach(c => c.sched = null); renderGuide(); loadAll().then(() => S.started && tuneNow());
      return;
    }
    renderGuide(); renderNow();
  }
  function cleanupCache() {
    for (const k of store.keys()) if (k.startsWith('videos:') && !k.includes(':' + S.wk + ':')) store.del(k);
  }

  /* ───────────── início ───────────── */
  async function init() {
    setWeek(); cleanupCache(); bind();
    await loadLineup();
    buildRuntime(); renderGuide(); renderNow();
    loadYT();
    if (!apiKey()) showSetup(); else loadAll();
    renderFavState(); CLOUD.init(); setupInstall();
    if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(e => console.warn('sw', e));
    setInterval(tickSecond, 1000); tickSecond();
    setInterval(moveNowLine, 15e3);
    setInterval(checkLive, 3000);
    setInterval(() => { const m = Math.floor(Date.now() / 60e3); if (m !== lastMinute) { lastMinute = m; tickMinute(); } }, 5000);
    lastMinute = Math.floor(Date.now() / 60e3);
  }

  // exporta funções puras para testes
  window.__mytv = { weekStart, weekKey, parseISODur, buildSchedule, at, range, parseCreatorInput, rng, shuffle, S };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
