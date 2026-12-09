/* ==========================================================================
   skai.avatar Premier — Live Web Studio App
   ========================================================================== */
(function () {
  'use strict';

  const TOKEN_KEY = 'skai_premier_token';
  const state = {
    token: localStorage.getItem(TOKEN_KEY) || '',
    user: null,
    usage: { renders_this_month: 0, avatars_count: 0, contexts_count: 0 },
    avatars: [],
    contexts: [],
    videos: [],
    billingEvents: [],
    videoUrls: {},
    selectedAvatarId: null,
    selectedContextId: null,
    speaking: false,
    rendering: false,
    pollTimer: null,
    sharePayload: {
      title: 'skai.avatar Premier — AI Avatar Studio',
      text: 'Create talking-head AI videos with Rush, Magil, Lishi & Vedh across Web, Mobile & Desktop!',
      url: window.location.origin,
    },
  };

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  let deferredInstallPrompt = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
  });

  function esc(val) {
    return String(val == null ? '' : val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeUrl(raw, allowBlob = false) {
    const val = String(raw || '').trim();
    if (!val) return '';
    if (val.startsWith('/') && !val.startsWith('//')) return val;
    if (allowBlob && val.startsWith('blob:')) return val;
    if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(val)) return val;
    try {
      const parsed = new URL(val, window.location.origin);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.href;
    } catch (_) {}
    return '';
  }

  function b64urlEncode(bytes) {
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let bin = '';
    for (let i = 0; i < arr.length; i += 1) bin += String.fromCharCode(arr[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  async function encryptCheckoutEnvelope(rsaOaepJwk, payloadObj) {
    if (!window.crypto?.subtle) {
      throw new Error('WebCrypto is required for encrypted checkout');
    }
    const rsaKey = await window.crypto.subtle.importKey(
      'jwk',
      rsaOaepJwk,
      { name: 'RSA-OAEP', hash: 'SHA-512' },
      false,
      ['encrypt']
    );
    const aesKey = await window.crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      true,
      ['encrypt']
    );
    const iv = window.crypto.getRandomValues(new Uint8Array(12));
    const aad = new TextEncoder().encode('skai-premier-checkout-v2');
    const pt = new TextEncoder().encode(JSON.stringify(payloadObj));
    const ciphertext = await window.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 },
      aesKey,
      pt
    );
    const rawAes = await window.crypto.subtle.exportKey('raw', aesKey);
    const wrappedKey = await window.crypto.subtle.encrypt({ name: 'RSA-OAEP' }, rsaKey, rawAes);
    return {
      alg: 'RSA-OAEP-4096+AES-256-GCM',
      wrapped_key_b64: b64urlEncode(wrappedKey),
      iv_b64: b64urlEncode(iv),
      ciphertext_b64: b64urlEncode(ciphertext),
    };
  }

  function toast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.add('hidden'), 3600);
  }

  async function api(path, options = {}) {
    const headers = Object.assign({}, options.headers || {});
    if (state.token) headers['Authorization'] = `Bearer ${state.token}`;
    if (!(options.body instanceof FormData) && options.body && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    const res = await fetch(path, Object.assign({}, options, { headers }));
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.msg || `Request failed (${res.status})`);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  async function ensureSession() {
    if (state.token) {
      try {
        const me = await api('/api/auth/me');
        state.user = me.user;
        if (me.usage) state.usage = me.usage;
        return;
      } catch (_) {
        state.token = '';
        localStorage.removeItem(TOKEN_KEY);
      }
    }
    const guest = await api('/api/auth/guest', { method: 'POST' });
    state.token = guest.token;
    state.user = guest.user;
    state.usage = { renders_this_month: 0, avatars_count: 0, contexts_count: 1 };
    localStorage.setItem(TOKEN_KEY, state.token);
  }

  async function refreshMe() {
    if (!state.token) return;
    const me = await api('/api/auth/me');
    state.user = me.user;
    if (me.usage) state.usage = me.usage;
    renderHeaderAndPlan();
  }

  function isPremier() {
    return state.user && state.user.plan === 'premier';
  }

  function maxChars() {
    return state.user?.entitlements?.max_context_chars || 300;
  }

  function switchView(viewName) {
    document.querySelectorAll('.nav-item').forEach((b) => {
      b.classList.toggle('active', b.dataset.view === viewName);
    });
    document.querySelectorAll('.view').forEach((v) => {
      v.classList.toggle('active', v.id === `view-${viewName}`);
    });
    if (viewName === 'works') loadVideos();
    if (viewName === 'account') loadBillingHistory();
  }

  function openCheckoutModal(reasonText) {
    const modal = document.getElementById('checkout-modal');
    const reason = document.getElementById('checkout-reason');
    if (reasonText && reason) reason.textContent = reasonText;
    if (modal) modal.classList.remove('hidden');
  }

  function closeCheckoutModal() {
    document.getElementById('checkout-modal')?.classList.add('hidden');
  }

  function renderHeaderAndPlan() {
    const u = state.user;
    if (!u) return;
    const premier = isPremier();
    const maxRenders = u.entitlements?.max_renders_per_month || 3;
    const usedRenders = state.usage?.renders_this_month || 0;

    const badge = document.getElementById('plan-badge');
    const topUpgrade = document.getElementById('top-upgrade-btn');
    const sideCard = document.getElementById('side-premier-card');
    const accountChip = document.getElementById('account-chip');
    const qualityTag = document.getElementById('quality-tag');
    const enhanceHint = document.getElementById('enhance-hint');
    const rendersPill = document.getElementById('renders-pill');

    badge.textContent = premier ? 'PREMIER FULL CONTEXT • $10/mo' : 'Public Starter (Free)';
    badge.classList.toggle('premier', premier);

    rendersPill.textContent = premier
      ? `Renders: ${usedRenders} (Unlimited)`
      : `Renders: ${usedRenders} / ${maxRenders}`;

    topUpgrade.textContent = premier ? 'Premier Active ✓' : 'Upgrade • $10/mo';
    if (sideCard) sideCard.classList.toggle('hidden', premier);
    accountChip.textContent = u.is_guest ? 'Guest Account' : u.name;
    qualityTag.textContent = premier ? '1080p HD • No Watermark' : '720p • Watermarked';
    enhanceHint.textContent = premier
      ? 'Full Context active (up to 15,000 chars + Persona Memory)'
      : 'Premier ($10/mo) unlocks 15,000 chars + AI polish';

    document.getElementById('account-logged-in-box').classList.toggle('hidden', !!u.is_guest);
    document.getElementById('auth-forms-box').classList.toggle('hidden', !u.is_guest);
    document.getElementById('acc-name').textContent = u.name;
    document.getElementById('acc-email').textContent = u.email;
    document.getElementById('acc-plan').textContent = premier ? 'Premier Full Context ($10/mo)' : 'Public Starter (Free)';
    document.getElementById('acc-limit').textContent = `${maxChars().toLocaleString()} chars`;
    document.getElementById('acc-renders').textContent = premier ? `${usedRenders} (Unlimited)` : `${usedRenders} / ${maxRenders}`;
    document.getElementById('acc-license').textContent = u.license_key || 'Subscribe to generate Premier key';
    document.getElementById('license-box').classList.toggle('hidden', !premier);
    document.getElementById('subscribe-box').classList.toggle('hidden', premier);
    document.getElementById('active-sub-box').classList.toggle('hidden', !premier);

    updateCharCounter();
  }

  function updateCharCounter() {
    const input = document.getElementById('script-input');
    const counter = document.getElementById('char-counter');
    const quota = document.getElementById('quota-pill');
    const len = (input?.value || '').length;
    const limit = maxChars();
    if (counter) {
      counter.textContent = `${len.toLocaleString()} / ${limit.toLocaleString()}`;
      counter.classList.toggle('over', len > limit);
    }
    if (quota) {
      quota.textContent = `Context: ${len.toLocaleString()} / ${limit.toLocaleString()} chars`;
    }
  }

  function avatarBadgeHtml(av) {
    const thumb = safeUrl(av.thumbnail_url, false);
    if (thumb) {
      return `<img src="${esc(thumb)}" alt="${esc(av.name)}" />`;
    }
    const initials = (av.name || 'AV').split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();
    return esc(initials);
  }

  function renderAvatars() {
    const studioList = document.getElementById('studio-avatar-list');
    const grid = document.getElementById('avatar-grid');
    if (!state.selectedAvatarId && state.avatars.length) {
      state.selectedAvatarId = state.avatars[0].id;
    }

    studioList.innerHTML = '';
    grid.innerHTML = '';

    state.avatars.forEach((av) => {
      const item = document.createElement('div');
      item.className = `avatar-item ${av.id === state.selectedAvatarId ? 'active' : ''}`;
      item.innerHTML = `
        <div class="avatar-dot" style="background:${esc(av.accent_color || '#6366f1')}">${avatarBadgeHtml(av)}</div>
        <div class="avatar-item-meta">
          <div class="avatar-item-name">${esc(av.name)}</div>
          <div class="avatar-item-role">${esc(av.role || 'Presenter')} • ${esc(av.voice_lang)}</div>
        </div>
      `;
      item.addEventListener('click', () => {
        state.selectedAvatarId = av.id;
        renderAvatars();
        updateStage();
      });
      studioList.appendChild(item);

      const card = document.createElement('div');
      card.className = 'avatar-card';
      card.innerHTML = `
        <div class="avatar-dot" style="background:${esc(av.accent_color || '#6366f1')}">${avatarBadgeHtml(av)}</div>
        <strong>${esc(av.name)}</strong>
        <p style="font-size:0.8rem;color:#94a3b8">${esc(av.role || 'Custom Avatar')}</p>
        <span class="work-status">${av.is_preset ? 'Premier Preset' : 'Custom'} • ${esc(av.voice_lang)}</span>
      `;

      const row = document.createElement('div');
      row.className = 'btn-row';
      const useBtn = document.createElement('button');
      useBtn.className = 'btn btn-primary btn-sm';
      useBtn.type = 'button';
      useBtn.textContent = 'Use in Studio';
      useBtn.onclick = () => {
        state.selectedAvatarId = av.id;
        renderAvatars();
        switchView('studio');
      };
      row.appendChild(useBtn);

      if (!av.is_preset) {
        const del = document.createElement('button');
        del.className = 'btn btn-outline btn-sm';
        del.type = 'button';
        del.textContent = 'Delete';
        del.onclick = async () => {
          try {
            await api(`/api/avatars/${av.id}`, { method: 'DELETE' });
            if (state.selectedAvatarId === av.id) state.selectedAvatarId = null;
            await loadAvatars();
            toast('Avatar removed');
          } catch (err) {
            toast(err.message);
          }
        };
        row.appendChild(del);
      }
      card.appendChild(row);
      grid.appendChild(card);
    });

    updateStage();
  }

  function updateStage() {
    const av = state.avatars.find((a) => a.id === state.selectedAvatarId) || state.avatars[0];
    if (!av) return;
    const circle = document.getElementById('stage-avatar-circle');
    circle.innerHTML = avatarBadgeHtml(av);
    circle.style.background = av.accent_color || 'linear-gradient(135deg, #6366f1, #06b6d4)';
    document.getElementById('stage-avatar-name').textContent = av.name;
    document.getElementById('stage-avatar-role').textContent = av.role || '';
    const ctx = state.contexts.find((c) => String(c.id) === String(state.selectedContextId));
    document.getElementById('stage-context-chip').textContent = isPremier()
      ? `Full Context: ${ctx ? ctx.title : 'Active (15,000 chars)'}`
      : 'Context: Basic (300 chars)';
  }

  function renderContexts() {
    const select = document.getElementById('studio-context-select');
    const list = document.getElementById('context-list');
    if (!state.selectedContextId && state.contexts.length) {
      state.selectedContextId = state.contexts[0].id;
    }

    select.innerHTML = '';
    list.innerHTML = '';

    state.contexts.forEach((ctx) => {
      const opt = document.createElement('option');
      opt.value = ctx.id;
      opt.textContent = ctx.title;
      if (String(ctx.id) === String(state.selectedContextId)) opt.selected = true;
      select.appendChild(opt);

      const card = document.createElement('div');
      card.className = `ctx-card ${String(ctx.id) === String(state.selectedContextId) ? 'active' : ''}`;
      card.innerHTML = `
        <h4>${esc(ctx.title)}</h4>
        <p>${esc(ctx.persona || 'No persona set')} • ${esc(ctx.tone || 'Clear')}</p>
      `;
      card.addEventListener('click', () => {
        state.selectedContextId = ctx.id;
        fillContextForm(ctx);
        renderContexts();
        updateStage();
      });
      list.appendChild(card);
    });

    const active = state.contexts.find((c) => String(c.id) === String(state.selectedContextId));
    if (active) fillContextForm(active);
  }

  function fillContextForm(ctx) {
    document.getElementById('ctx-id').value = ctx ? ctx.id : '';
    document.getElementById('ctx-title').value = ctx ? ctx.title : '';
    document.getElementById('ctx-persona').value = ctx ? ctx.persona : '';
    document.getElementById('ctx-audience').value = ctx ? ctx.audience : '';
    document.getElementById('ctx-tone').value = ctx ? ctx.tone : 'Confident & Clear';
    document.getElementById('ctx-system').value = ctx ? ctx.system_prompt : '';
    document.getElementById('ctx-glossary').value = ctx ? ctx.glossary : '';
    document.getElementById('ctx-memory').value = ctx ? ctx.memory_notes : '';
    document.getElementById('context-form-title').textContent = ctx ? 'Edit Context Vault' : 'Create Context Vault';
    const delBtn = document.getElementById('delete-context-btn');
    if (delBtn) delBtn.classList.toggle('hidden', !ctx || state.contexts.length <= 1);
  }

  async function resolveVideoUrl(v) {
    if (v.output_url && (v.output_url.endsWith('.mp4') || v.output_url.endsWith('.webm'))) {
      return v.output_url;
    }
    if (state.videoUrls[v.id]) return state.videoUrls[v.id];
    if (window.SkaiAvatarEngine) {
      const blob = await window.SkaiAvatarEngine.getVideoBlob(v.id);
      if (blob) {
        state.videoUrls[v.id] = URL.createObjectURL(blob);
        return state.videoUrls[v.id];
      }
    }
    return '';
  }

  async function renderVideos() {
    const grid = document.getElementById('works-grid');
    if (!state.videos.length) {
      grid.innerHTML = '<div class="panel"><p style="color:#94a3b8">No generated videos yet. Go to Video Studio to render your first talking-head avatar clip.</p></div>';
      return;
    }
    grid.innerHTML = '';

    for (const v of state.videos) {
      const mediaUrl = await resolveVideoUrl(v);
      const card = document.createElement('div');
      card.className = 'work-card';
      const av = state.avatars.find((a) => a.id === v.avatar_id) || { name: v.avatar_name, thumbnail_url: v.avatar_thumb, accent_color: v.avatar_color };

      const safeMediaUrl = safeUrl(mediaUrl, true);
      const statusToken = String(v.status || 'completed').replace(/[^a-z0-9_-]/gi, '');
      card.innerHTML = `
        <div class="panel-header">
          <strong>${esc(v.title)}</strong>
          <span class="work-status ${esc(statusToken)}">${esc((v.status || '').toUpperCase())} (${Number(v.progress) || 0}%)</span>
        </div>
        <div class="work-preview">
          ${safeMediaUrl
            ? `<video controls playsinline src="${esc(safeMediaUrl)}"></video>`
            : `<div style="padding:16px;text-align:center;color:#94a3b8;font-size:0.84rem">${esc(v.avatar_name || 'Avatar')} • ${esc(v.quality)} • ${Number(v.char_count) || 0} chars<br/>${esc(v.message || '')}</div>`}
        </div>
        <p style="font-size:0.8rem;color:#94a3b8">${esc((v.script_text || '').slice(0, 120))}${(v.script_text || '').length > 120 ? '...' : ''}</p>
        <div class="btn-row"></div>
      `;

      const btnRow = card.querySelector('.btn-row');

      const speakBtn = document.createElement('button');
      speakBtn.className = 'btn btn-outline btn-sm';
      speakBtn.type = 'button';
      speakBtn.textContent = '🔊 Speak Voiceover';
      speakBtn.onclick = () => {
        const videoEl = card.querySelector('video');
        if (videoEl) {
          videoEl.currentTime = 0;
          videoEl.play().catch(() => {});
        }
        window.SkaiAvatarEngine?.speakScript(v.script_text, v.language || 'en');
      };
      btnRow.appendChild(speakBtn);

      if (mediaUrl) {
        const dl = document.createElement('a');
        dl.className = 'btn btn-primary btn-sm';
        dl.href = mediaUrl;
        dl.download = `${(v.title || 'skai_avatar').replace(/[^a-z0-9_-]+/gi, '_')}.webm`;
        dl.textContent = 'Download Video';
        btnRow.appendChild(dl);
      } else {
        const renderNowBtn = document.createElement('button');
        renderNowBtn.className = 'btn btn-primary btn-sm';
        renderNowBtn.type = 'button';
        renderNowBtn.textContent = 'Render Playable Video';
        renderNowBtn.onclick = async () => {
          renderNowBtn.disabled = true;
          renderNowBtn.textContent = 'Rendering...';
          try {
            const res = await window.SkaiAvatarEngine.synthesizeTalkingAvatarVideo({
              video: v,
              avatar: av,
              isPremier: !v.watermarked,
            });
            if (res.url) state.videoUrls[v.id] = res.url;
            await renderVideos();
            toast('Playable avatar video ready!');
          } catch (err) {
            toast(err.message || 'Render failed');
            renderNowBtn.disabled = false;
            renderNowBtn.textContent = 'Render Playable Video';
          }
        };
        btnRow.appendChild(renderNowBtn);
      }

      const delBtn = document.createElement('button');
      delBtn.className = 'btn btn-outline btn-sm';
      delBtn.type = 'button';
      delBtn.textContent = 'Delete';
      delBtn.onclick = async () => {
        try {
          await api(`/api/videos/${v.id}`, { method: 'DELETE' });
          await window.SkaiAvatarEngine?.deleteVideoBlob(v.id);
          delete state.videoUrls[v.id];
          await Promise.all([loadVideos(), refreshMe()]);
          toast('Video deleted');
        } catch (err) {
          toast(err.message);
        }
      };

      const shareBtn = document.createElement('button');
      shareBtn.className = 'btn btn-outline btn-sm';
      shareBtn.type = 'button';
      shareBtn.textContent = '📤 Share';
      shareBtn.onclick = () => {
        openShareModal({
          title: `${v.title} — skai.avatar Premier`,
          text: `Watch "${v.title}" featuring AI presenter ${v.avatar_name || 'Rush'} on skai.avatar Premier:`,
          url: window.location.origin + '/studio',
        });
      };
      btnRow.appendChild(shareBtn);
      btnRow.appendChild(delBtn);

      grid.appendChild(card);
    }
  }

  function renderBillingHistory() {
    const box = document.getElementById('billing-history-list');
    if (!box) return;
    if (!state.billingEvents.length) {
      box.textContent = 'No billing events yet.';
      return;
    }
    box.innerHTML = '';
    state.billingEvents.forEach((ev) => {
      const row = document.createElement('div');
      row.className = 'billing-row';
      const amt = ev.amount_cents ? `$${(ev.amount_cents / 100).toFixed(2)}` : '$0.00';
      row.innerHTML = `<span>${esc(ev.reference || ev.event_type)}</span><strong>${esc(amt)}</strong>`;
      box.appendChild(row);
    });
  }

  async function loadAvatars() {
    const res = await api('/api/avatars');
    state.avatars = res.avatars || [];
    renderAvatars();
  }

  async function loadContexts() {
    const res = await api('/api/contexts');
    state.contexts = res.contexts || [];
    renderContexts();
  }

  async function loadVideos() {
    const res = await api('/api/videos');
    state.videos = res.videos || [];
    await renderVideos();
    const hasActive = state.videos.some((v) => v.status === 'waiting' || v.status === 'pending');
    clearTimeout(state.pollTimer);
    if (hasActive) {
      state.pollTimer = setTimeout(loadVideos, 1500);
    }
  }

  async function loadBillingHistory() {
    try {
      const res = await api('/api/billing/history');
      state.billingEvents = res.events || [];
      renderBillingHistory();
    } catch (_) {}
  }

  function openShareModal(payload) {
    if (payload) state.sharePayload = payload;
    const titleEl = document.getElementById('share-modal-title');
    if (titleEl && state.sharePayload?.title) titleEl.textContent = state.sharePayload.title;
    document.getElementById('share-modal')?.classList.remove('hidden');
  }

  function closeShareModal() {
    document.getElementById('share-modal')?.classList.add('hidden');
  }

  function bindEvents() {
    document.getElementById('top-share-btn')?.addEventListener('click', () => {
      openShareModal({
        title: 'skai.avatar Premier — AI Avatar Studio',
        text: 'Create talking-head AI videos with Rush, Magil, Lishi & Vedh across Web, Mobile & Desktop!',
        url: window.location.origin + '/studio',
      });
    });
    document.getElementById('close-share-btn')?.addEventListener('click', closeShareModal);
    document.querySelectorAll('[data-modal-share]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const platform = btn.getAttribute('data-modal-share');
        window.SkaiShare?.shareToPlatform(platform, state.sharePayload, toast);
      });
    });

    document.getElementById('studio-mobile-install')?.addEventListener('click', async () => {
      if (deferredInstallPrompt) {
        deferredInstallPrompt.prompt();
        await deferredInstallPrompt.userChoice.catch(() => {});
        deferredInstallPrompt = null;
        return;
      }
      window.open('/downloads/skai-avatar-mobile-app.html', '_blank', 'noopener');
    });

    document.getElementById('studio-app-upload-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const platform = document.getElementById('studio-upload-platform').value;
      const file = document.getElementById('studio-upload-file').files[0];
      if (!file) return;
      const localUrl = URL.createObjectURL(file);
      let dlUrl = localUrl;
      try {
        const fd = new FormData();
        fd.append('platform', platform);
        fd.append('file', file);
        const res = await fetch('/api/downloads/upload', { method: 'POST', body: fd });
        const data = await res.json();
        if (data?.upload?.download_url) dlUrl = data.upload.download_url;
      } catch (_) {}
      const list = document.getElementById('studio-uploaded-list');
      const row = document.createElement('div');
      row.className = 'billing-row';
      const labelSpan = document.createElement('span');
      labelSpan.textContent = `[${platform.toUpperCase()}] ${file.name}`;
      const dlEl = document.createElement('a');
      dlEl.href = safeUrl(dlUrl, true) || '#';
      dlEl.download = file.name;
      dlEl.style.color = '#67e8f9';
      dlEl.style.fontWeight = '600';
      dlEl.textContent = 'Download';
      row.appendChild(labelSpan);
      row.appendChild(dlEl);
      list.prepend(row);
      e.target.reset();
      toast(`App file "${file.name}" ready for ${platform}!`);
    });
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });
    document.querySelectorAll('[data-jump]').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.jump));
    });

    document.getElementById('account-chip').addEventListener('click', () => switchView('account'));
    document.getElementById('top-upgrade-btn').addEventListener('click', () => {
      if (isPremier()) switchView('account');
      else openCheckoutModal();
    });
    document.getElementById('side-upgrade-btn').addEventListener('click', () => openCheckoutModal());
    document.getElementById('open-checkout-btn').addEventListener('click', () => openCheckoutModal());
    document.getElementById('close-checkout-btn').addEventListener('click', closeCheckoutModal);

    document.getElementById('script-input').addEventListener('input', updateCharCounter);
    document.getElementById('studio-context-select').addEventListener('change', (e) => {
      state.selectedContextId = e.target.value;
      updateStage();
    });

    // Audition Voice button
    document.getElementById('audition-btn').addEventListener('click', () => {
      const btn = document.getElementById('audition-btn');
      const circle = document.getElementById('stage-avatar-circle');
      const wave = document.getElementById('stage-wave');
      if (state.speaking) {
        window.SkaiAvatarEngine?.stopSpeaking();
        state.speaking = false;
        btn.textContent = '🔊 Audition Voice';
        circle.classList.remove('speaking');
        wave.classList.add('hidden');
        return;
      }
      const script = document.getElementById('script-input').value.trim();
      if (!script) return toast('Enter script text first to audition voice.');
      const lang = document.getElementById('studio-lang-select').value;
      state.speaking = true;
      btn.textContent = '⏹ Stop Voice';
      circle.classList.add('speaking');
      wave.classList.remove('hidden');
      window.SkaiAvatarEngine?.speakScript(script, lang, {
        onEnd: () => {
          state.speaking = false;
          btn.textContent = '🔊 Audition Voice';
          circle.classList.remove('speaking');
          wave.classList.add('hidden');
        },
      });
    });

    // AI Full Context Enhancer
    document.getElementById('enhance-btn').addEventListener('click', async () => {
      const input = document.getElementById('script-input');
      const draft = input.value.trim();
      if (!draft) return toast('Enter a draft script or notes first.');
      try {
        const res = await api('/api/context/enhance', {
          method: 'POST',
          body: JSON.stringify({
            draft,
            context_id: state.selectedContextId,
            language: document.getElementById('studio-lang-select').value,
          }),
        });
        input.value = res.enhanced_script;
        updateCharCounter();
        toast(`Script enhanced with ${res.engine}!`);
      } catch (err) {
        if (err.data?.upgrade_required) {
          openCheckoutModal(err.message);
        } else {
          toast(err.message);
        }
      }
    });

    // Synthesize Video (API + Real Talking-Head Video Render)
    document.getElementById('synthesize-btn').addEventListener('click', async () => {
      if (state.rendering) return;
      const script = document.getElementById('script-input').value.trim();
      const title = document.getElementById('video-title').value.trim() || 'Premier Avatar Video';
      const language = document.getElementById('studio-lang-select').value;
      if (!script) return toast('Please enter a script before generating.');

      const btn = document.getElementById('synthesize-btn');
      const progBox = document.getElementById('render-progress-box');
      const progPct = document.getElementById('render-progress-pct');
      const progFill = document.getElementById('render-progress-fill');
      const progLabel = document.getElementById('render-progress-label');

      state.rendering = true;
      btn.disabled = true;
      btn.textContent = 'Synthesizing Avatar Video...';

      try {
        const res = await api('/api/videos', {
          method: 'POST',
          body: JSON.stringify({
            title,
            script_text: script,
            avatar_id: state.selectedAvatarId,
            context_id: state.selectedContextId,
            language,
          }),
        });
        const video = res.video;
        const avatar = state.avatars.find((a) => a.id === state.selectedAvatarId) || state.avatars[0];

        progBox.classList.remove('hidden');
        progLabel.textContent = `Rendering ${video.quality} lip-sync video...`;
        progPct.textContent = '5%';
        progFill.style.width = '5%';

        if (window.SkaiAvatarEngine) {
          const rendered = await window.SkaiAvatarEngine.synthesizeTalkingAvatarVideo({
            video,
            avatar,
            isPremier: isPremier(),
            onProgress: (pct) => {
              progPct.textContent = `${pct}%`;
              progFill.style.width = `${pct}%`;
            },
          });
          if (rendered?.url) {
            state.videoUrls[video.id] = rendered.url;
          }
        }

        await Promise.all([loadVideos(), refreshMe()]);
        toast('Talking-head avatar video generated!');
        switchView('works');
      } catch (err) {
        if (err.data?.upgrade_required) {
          openCheckoutModal(err.message);
        } else {
          toast(err.message);
        }
      } finally {
        state.rendering = false;
        btn.disabled = false;
        btn.textContent = 'Generate Lip-Sync Video →';
        progBox.classList.add('hidden');
      }
    });

    // Context Vault form + delete
    document.getElementById('new-context-btn').addEventListener('click', () => fillContextForm(null));
    document.getElementById('delete-context-btn').addEventListener('click', async () => {
      const id = document.getElementById('ctx-id').value;
      if (!id) return;
      try {
        await api(`/api/contexts/${id}`, { method: 'DELETE' });
        state.selectedContextId = null;
        await loadContexts();
        toast('Context Vault deleted');
      } catch (err) {
        toast(err.message);
      }
    });

    document.getElementById('context-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('ctx-id').value;
      const payload = {
        title: document.getElementById('ctx-title').value,
        persona: document.getElementById('ctx-persona').value,
        audience: document.getElementById('ctx-audience').value,
        tone: document.getElementById('ctx-tone').value,
        system_prompt: document.getElementById('ctx-system').value,
        glossary: document.getElementById('ctx-glossary').value,
        memory_notes: document.getElementById('ctx-memory').value,
      };
      try {
        if (id) {
          await api(`/api/contexts/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
          toast('Context Vault updated');
        } else {
          const res = await api('/api/contexts', { method: 'POST', body: JSON.stringify(payload) });
          state.selectedContextId = res.context.id;
          toast('New Context Vault created');
        }
        await loadContexts();
      } catch (err) {
        if (err.data?.upgrade_required) openCheckoutModal(err.message);
        else toast(err.message);
      }
    });

    // Create Avatar form (extracts real portrait/video frame thumbnail)
    document.getElementById('avatar-create-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('create-avatar-btn');
      btn.disabled = true;
      try {
        const file = document.getElementById('avatar-file').files[0];
        let thumbnailUrl = '';
        if (file && window.SkaiAvatarEngine) {
          thumbnailUrl = await window.SkaiAvatarEngine.extractAvatarThumbnail(file);
        }
        const fd = new FormData();
        fd.append('name', document.getElementById('avatar-name').value);
        fd.append('role', document.getElementById('avatar-role').value);
        fd.append('voice_lang', document.getElementById('avatar-lang').value);
        if (thumbnailUrl) fd.append('thumbnail_url', thumbnailUrl);
        if (file) fd.append('file', file);

        const res = await api('/api/avatars', { method: 'POST', body: fd });
        state.selectedAvatarId = res.avatar.id;
        e.target.reset();
        await Promise.all([loadAvatars(), refreshMe()]);
        toast('Custom avatar created');
      } catch (err) {
        if (err.data?.upgrade_required) openCheckoutModal(err.message);
        else toast(err.message);
      } finally {
        btn.disabled = false;
      }
    });

    document.getElementById('refresh-works-btn').addEventListener('click', loadVideos);

    // Auth tabs & forms
    document.querySelectorAll('.auth-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.auth-tab').forEach((t) => t.classList.toggle('active', t === tab));
        const isLogin = tab.dataset.auth === 'login';
        document.getElementById('login-form').classList.toggle('hidden', !isLogin);
        document.getElementById('register-form').classList.toggle('hidden', isLogin);
      });
    });

    document.getElementById('login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await api('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({
            email: document.getElementById('login-email').value,
            password: document.getElementById('login-password').value,
          }),
        });
        state.token = res.token;
        state.user = res.user;
        localStorage.setItem(TOKEN_KEY, state.token);
        await refreshAll();
        toast(`Signed in as ${state.user.name}`);
      } catch (err) {
        toast(err.message);
      }
    });

    document.getElementById('register-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await api('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({
            name: document.getElementById('reg-name').value,
            email: document.getElementById('reg-email').value,
            password: document.getElementById('reg-password').value,
          }),
        });
        state.token = res.token;
        state.user = res.user;
        localStorage.setItem(TOKEN_KEY, state.token);
        await refreshAll();
        toast('Account created & synced!');
      } catch (err) {
        toast(err.message);
      }
    });

    document.getElementById('switch-account-btn').addEventListener('click', async () => {
      localStorage.removeItem(TOKEN_KEY);
      state.token = '';
      await ensureSession();
      await refreshAll();
      toast('Switched to new public session');
    });

    // $10 Premier Checkout submission (Stripe Checkout or RSA-OAEP-4096 + AES-256-GCM Encrypted Nonce)
    document.getElementById('checkout-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const submitBtn = e.target.querySelector('button[type="submit"]');
      if (submitBtn) submitBtn.disabled = true;
      try {
        const sessionInfo = await api('/api/billing/create-checkout-session', { method: 'POST' });
        if (sessionInfo.mode === 'stripe_live' && sessionInfo.checkout_url) {
          window.location.href = sessionInfo.checkout_url;
          return;
        }
        if (!sessionInfo.rsa_oaep_jwk || !sessionInfo.checkout_nonce) {
          throw new Error('Server checkout security challenge missing');
        }
        const holder = (document.getElementById('chk-name')?.value || 'Premier Creator').trim();
        const envelope = await encryptCheckoutEnvelope(sessionInfo.rsa_oaep_jwk, {
          checkout_nonce: sessionInfo.checkout_nonce,
          plan: 'premier',
          amount_usd: 10,
          holder,
          client_ts: Math.floor(Date.now() / 1000),
        });
        const res = await api('/api/billing/subscribe-premier', {
          method: 'POST',
          body: JSON.stringify({ encrypted_envelope: envelope }),
        });
        state.user = res.user;
        if (res.user?.license_certificate) {
          try {
            localStorage.setItem('skai_premier_certificate', res.user.license_certificate);
          } catch (_) {}
        }
        closeCheckoutModal();
        renderHeaderAndPlan();
        updateStage();
        loadBillingHistory();
        toast(res.msg);
      } catch (err) {
        toast(err.message);
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });

    document.getElementById('cancel-sub-btn').addEventListener('click', async () => {
      const res = await api('/api/billing/cancel', { method: 'POST' });
      state.user = res.user;
      renderHeaderAndPlan();
      updateStage();
      loadBillingHistory();
      toast(res.msg);
    });

    document.getElementById('sync-license-btn').addEventListener('click', async () => {
      const val = document.getElementById('sync-license-input').value.trim();
      if (!val) return toast('Enter a Premier License Key or SKAI-CERT-V2 certificate');
      try {
        const payload = val.startsWith('SKAI-CERT-V2.')
          ? { license_certificate: val }
          : { license_key: val };
        const res = await api('/api/billing/activate-license', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        state.user = res.user;
        renderHeaderAndPlan();
        updateStage();
        loadBillingHistory();
        toast(res.msg);
      } catch (err) {
        toast(err.message);
      }
    });

    document.getElementById('copy-license-btn').addEventListener('click', async () => {
      const key = document.getElementById('acc-license').textContent;
      if (key && key.startsWith('SKAI-PREMIER-')) {
        await navigator.clipboard?.writeText(key);
        toast('Premier License Key copied for Desktop App!');
      }
    });
  }

  async function refreshAll() {
    await refreshMe();
    await Promise.all([loadAvatars(), loadContexts(), loadVideos(), loadBillingHistory()]);
  }

  async function init() {
    bindEvents();
    await ensureSession();
    const params = new URLSearchParams(window.location.search);
    if (params.get('checkout') === 'success' && params.get('session_id')) {
      try {
        const res = await api('/api/billing/verify-session', {
          method: 'POST',
          body: JSON.stringify({ session_id: params.get('session_id') }),
        });
        if (res.user) state.user = res.user;
        toast(res.msg || 'Stripe checkout verified!');
        window.history.replaceState({}, '', window.location.pathname + window.location.hash);
      } catch (err) {
        toast(err.message || 'Could not verify checkout session');
      }
    }
    await refreshAll();
    if (window.location.hash === '#upgrade' && !isPremier()) {
      openCheckoutModal();
    }
  }

  init().catch((err) => toast(err.message || 'Failed to initialize studio'));
})();
