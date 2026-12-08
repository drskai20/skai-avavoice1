/* ==========================================================================
   skai.avatar Premier — Live Web Studio App
   ========================================================================== */
(function () {
  'use strict';

  const TOKEN_KEY = 'skai_premier_token';
  const state = {
    token: localStorage.getItem(TOKEN_KEY) || '',
    user: null,
    avatars: [],
    contexts: [],
    videos: [],
    selectedAvatarId: null,
    selectedContextId: null,
    pollTimer: null,
  };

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
        return;
      } catch (_) {
        state.token = '';
        localStorage.removeItem(TOKEN_KEY);
      }
    }
    const guest = await api('/api/auth/guest', { method: 'POST' });
    state.token = guest.token;
    state.user = guest.user;
    localStorage.setItem(TOKEN_KEY, state.token);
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
    const badge = document.getElementById('plan-badge');
    const topUpgrade = document.getElementById('top-upgrade-btn');
    const sideCard = document.getElementById('side-premier-card');
    const accountChip = document.getElementById('account-chip');
    const qualityTag = document.getElementById('quality-tag');
    const enhanceHint = document.getElementById('enhance-hint');

    badge.textContent = premier ? 'PREMIER FULL CONTEXT • $10/mo' : 'Public Starter (Free)';
    badge.classList.toggle('premier', premier);

    topUpgrade.textContent = premier ? 'Premier Active ✓' : 'Upgrade • $10/mo';
    if (sideCard) sideCard.classList.toggle('hidden', premier);
    accountChip.textContent = u.is_guest ? 'Guest Account' : u.name;
    qualityTag.textContent = premier ? '1080p HD • No Watermark' : '720p • Watermarked';
    enhanceHint.textContent = premier
      ? 'Full Context active (up to 15,000 chars + Persona Memory)'
      : 'Premier ($10/mo) unlocks 15,000 chars + AI polish';

    // Account panel
    document.getElementById('account-logged-in-box').classList.toggle('hidden', !!u.is_guest);
    document.getElementById('auth-forms-box').classList.toggle('hidden', !u.is_guest);
    document.getElementById('acc-name').textContent = u.name;
    document.getElementById('acc-email').textContent = u.email;
    document.getElementById('acc-plan').textContent = premier ? 'Premier Full Context ($10/mo)' : 'Public Starter (Free)';
    document.getElementById('acc-limit').textContent = `${maxChars().toLocaleString()} chars`;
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

  function renderAvatars() {
    const studioList = document.getElementById('studio-avatar-list');
    const grid = document.getElementById('avatar-grid');
    if (!state.selectedAvatarId && state.avatars.length) {
      state.selectedAvatarId = state.avatars[0].id;
    }

    studioList.innerHTML = '';
    grid.innerHTML = '';

    state.avatars.forEach((av) => {
      const initials = av.name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();
      const item = document.createElement('div');
      item.className = `avatar-item ${av.id === state.selectedAvatarId ? 'active' : ''}`;
      item.innerHTML = `
        <div class="avatar-dot" style="background:${av.accent_color || '#6366f1'}">${initials}</div>
        <div class="avatar-item-meta">
          <div class="avatar-item-name">${av.name}</div>
          <div class="avatar-item-role">${av.role || 'Presenter'} • ${av.voice_lang}</div>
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
        <div class="avatar-dot" style="background:${av.accent_color || '#6366f1'}">${initials}</div>
        <strong>${av.name}</strong>
        <p style="font-size:0.8rem;color:#94a3b8">${av.role || 'Custom Avatar'}</p>
        <span class="work-status">${av.is_preset ? 'Premier Preset' : 'Custom'} • ${av.voice_lang}</span>
      `;
      if (!av.is_preset) {
        const del = document.createElement('button');
        del.className = 'btn btn-outline btn-sm';
        del.textContent = 'Delete';
        del.onclick = async () => {
          await api(`/api/avatars/${av.id}`, { method: 'DELETE' });
          await loadAvatars();
          toast('Avatar removed');
        };
        card.appendChild(del);
      }
      grid.appendChild(card);
    });

    updateStage();
  }

  function updateStage() {
    const av = state.avatars.find((a) => a.id === state.selectedAvatarId) || state.avatars[0];
    if (!av) return;
    const initials = av.name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();
    document.getElementById('stage-avatar-circle').textContent = initials;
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
        <h4>${ctx.title}</h4>
        <p>${ctx.persona || 'No persona set'} • ${ctx.tone || 'Clear'}</p>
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
  }

  function renderVideos() {
    const grid = document.getElementById('works-grid');
    if (!state.videos.length) {
      grid.innerHTML = '<div class="panel"><p style="color:#94a3b8">No generated videos yet. Go to Video Studio to render your first avatar clip.</p></div>';
      return;
    }
    grid.innerHTML = '';
    state.videos.forEach((v) => {
      const card = document.createElement('div');
      card.className = 'work-card';
      const isMp4 = v.output_url && v.output_url.endsWith('.mp4');
      card.innerHTML = `
        <div class="panel-header">
          <strong>${v.title}</strong>
          <span class="work-status ${v.status}">${v.status.toUpperCase()} (${v.progress}%)</span>
        </div>
        <div class="work-preview">
          ${v.status === 'success' && isMp4
            ? `<video controls src="${v.output_url}"></video>`
            : `<div style="padding:16px;text-align:center;color:#94a3b8;font-size:0.84rem">${v.avatar_name || 'Avatar'} • ${v.quality} • ${v.char_count} chars<br/>${v.message || ''}</div>`}
        </div>
        <p style="font-size:0.8rem;color:#94a3b8">${v.script_text.slice(0, 120)}${v.script_text.length > 120 ? '...' : ''}</p>
        <div class="btn-row">
          ${isMp4 ? `<a class="btn btn-primary btn-sm" href="${v.output_url}" download>Download MP4</a>` : ''}
          <button class="btn btn-outline btn-sm del-video">Delete</button>
        </div>
      `;
      card.querySelector('.del-video').onclick = async () => {
        await api(`/api/videos/${v.id}`, { method: 'DELETE' });
        await loadVideos();
        toast('Video deleted');
      };
      grid.appendChild(card);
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
    renderVideos();
    const hasActive = state.videos.some((v) => v.status === 'waiting' || v.status === 'pending');
    clearTimeout(state.pollTimer);
    if (hasActive) {
      state.pollTimer = setTimeout(loadVideos, 1500);
    }
  }

  function bindEvents() {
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

    // Synthesize Video
    document.getElementById('synthesize-btn').addEventListener('click', async () => {
      const script = document.getElementById('script-input').value.trim();
      const title = document.getElementById('video-title').value.trim();
      const language = document.getElementById('studio-lang-select').value;
      try {
        await api('/api/videos', {
          method: 'POST',
          body: JSON.stringify({
            title,
            script_text: script,
            avatar_id: state.selectedAvatarId,
            context_id: state.selectedContextId,
            language,
          }),
        });
        toast('Video submitted to synthesis queue!');
        switchView('works');
      } catch (err) {
        if (err.data?.upgrade_required) {
          openCheckoutModal(err.message);
        } else {
          toast(err.message);
        }
      }
    });

    // Context Vault form
    document.getElementById('new-context-btn').addEventListener('click', () => fillContextForm(null));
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

    // Create Avatar form
    document.getElementById('avatar-create-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData();
      fd.append('name', document.getElementById('avatar-name').value);
      fd.append('role', document.getElementById('avatar-role').value);
      fd.append('voice_lang', document.getElementById('avatar-lang').value);
      const file = document.getElementById('avatar-file').files[0];
      if (file) fd.append('file', file);
      try {
        const res = await api('/api/avatars', { method: 'POST', body: fd });
        state.selectedAvatarId = res.avatar.id;
        e.target.reset();
        await loadAvatars();
        toast('Custom avatar created');
      } catch (err) {
        if (err.data?.upgrade_required) openCheckoutModal(err.message);
        else toast(err.message);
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

    // $10 Premier Checkout submission
    document.getElementById('checkout-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const sessionInfo = await api('/api/billing/create-checkout-session', { method: 'POST' });
        if (sessionInfo.mode === 'stripe_live' && sessionInfo.checkout_url) {
          window.location.href = sessionInfo.checkout_url;
          return;
        }
        const card = document.getElementById('chk-card').value.replace(/\s+/g, '');
        const res = await api('/api/billing/subscribe-premier', {
          method: 'POST',
          body: JSON.stringify({ card_last4: card.slice(-4) }),
        });
        state.user = res.user;
        closeCheckoutModal();
        renderHeaderAndPlan();
        updateStage();
        toast(res.msg);
      } catch (err) {
        toast(err.message);
      }
    });

    document.getElementById('cancel-sub-btn').addEventListener('click', async () => {
      const res = await api('/api/billing/cancel', { method: 'POST' });
      state.user = res.user;
      renderHeaderAndPlan();
      updateStage();
      toast(res.msg);
    });

    document.getElementById('sync-license-btn').addEventListener('click', async () => {
      const key = document.getElementById('sync-license-input').value.trim();
      try {
        const res = await api('/api/billing/activate-license', {
          method: 'POST',
          body: JSON.stringify({ license_key: key }),
        });
        state.user = res.user;
        renderHeaderAndPlan();
        updateStage();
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
    renderHeaderAndPlan();
    await Promise.all([loadAvatars(), loadContexts(), loadVideos()]);
  }

  async function init() {
    bindEvents();
    await ensureSession();
    await refreshAll();
    if (window.location.hash === '#upgrade' && !isPremier()) {
      openCheckoutModal();
    }
  }

  init().catch((err) => toast(err.message || 'Failed to initialize studio'));
})();
