/* ==========================================================================
   skai.avatar Premier — Public Landing, App Upload & Social Share Scripts
   ========================================================================== */

(function () {
  'use strict';

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeHref(url) {
    const raw = String(url || '').trim();
    if (!raw) return '#';
    if (raw.startsWith('/') && !raw.startsWith('//')) return raw;
    if (raw.startsWith('blob:')) return raw;
    try {
      const parsed = new URL(raw, window.location.origin);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.href;
    } catch (_) {}
    return '#';
  }

  const navbar = document.getElementById('navbar');
  const navToggle = document.getElementById('nav-toggle');
  const navMenu = document.getElementById('nav-menu');
  const navLinks = document.querySelectorAll('.nav-link');

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  let deferredPrompt = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
  });

  window.addEventListener('scroll', () => {
    if (!navbar) return;
    navbar.classList.toggle('scrolled', window.scrollY > 36);
  });

  if (navToggle && navMenu) {
    navToggle.addEventListener('click', () => {
      const expanded = navToggle.getAttribute('aria-expanded') === 'true';
      navToggle.setAttribute('aria-expanded', String(!expanded));
      navMenu.classList.toggle('open');
    });

    navLinks.forEach((link) => {
      link.addEventListener('click', () => {
        navMenu.classList.remove('open');
        navToggle.setAttribute('aria-expanded', 'false');
      });
    });
  }

  // Smooth scroll for on-page anchors
  document.querySelectorAll('a[href^="#"]').forEach((anchor) => {
    anchor.addEventListener('click', function (e) {
      const selector = this.getAttribute('href');
      const target = selector && selector.length > 1 ? document.querySelector(selector) : null;
      if (target) {
        e.preventDefault();
        const top = target.getBoundingClientRect().top + window.pageYOffset - 80;
        window.scrollTo({ top, behavior: 'smooth' });
      }
    });
  });

  // Mobile App PWA Install / Launch
  const mobileBtn = document.getElementById('install-mobile-btn');
  if (mobileBtn) {
    mobileBtn.addEventListener('click', async () => {
      if (deferredPrompt) {
        deferredPrompt.prompt();
        await deferredPrompt.userChoice.catch(() => {});
        deferredPrompt = null;
        return;
      }
      window.location.href = '/downloads/skai-avatar-mobile-app.html';
    });
  }

  // Fetch live platform download details when clicking build info buttons
  document.querySelectorAll('.download-action').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const platform = btn.getAttribute('data-platform');
      const drawer = document.getElementById('build-drawer');
      try {
        const res = await fetch('/api/downloads/info');
        const data = await res.json();
        const item = (data.platforms || []).find((p) => p.id === platform);
        if (item && drawer) {
          drawer.innerHTML = `
            <h4>${esc(item.name)} — ${esc(item.badge)}</h4>
            <p style="color:#475569;margin-bottom:10px;">${esc(item.description)}</p>
            <ol>
              <li>Direct runner file: <a href="${esc(safeHref(item.download_url))}" download style="color:#4f46e5;font-weight:600;">${esc(item.filename || item.download_url)}</a></li>
              <li>Native installer artifact: <code>${esc(item.artifact || 'Web PWA')}</code> (${esc(item.requirements)})</li>
              <li>Build from source: <code>${esc(item.build_command || 'Open /studio')}</code></li>
            </ol>
          `;
          drawer.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      } catch (_) {
        if (drawer) drawer.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });
  });

  // Upload Mobile / Windows / macOS / Linux Installer Package
  const uploadForm = document.getElementById('app-upload-form');
  const uploadedList = document.getElementById('uploaded-builds-list');
  if (uploadForm && uploadedList) {
    uploadForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const platform = document.getElementById('upload-platform').value;
      const file = document.getElementById('upload-file').files[0];
      if (!file) return;

      const localBlobUrl = URL.createObjectURL(file);
      let serverDownloadUrl = localBlobUrl;
      let statusNote = 'Ready for local download';

      try {
        const fd = new FormData();
        fd.append('platform', platform);
        fd.append('file', file);
        const res = await fetch('/api/downloads/upload', { method: 'POST', body: fd });
        const data = await res.json();
        if (data?.upload?.download_url) serverDownloadUrl = data.upload.download_url;
        if (data?.msg) statusNote = data.msg;
      } catch (_) {}

      const item = document.createElement('div');
      item.className = 'uploaded-build-item';
      const mb = (file.size / (1024 * 1024)).toFixed(2);
      const infoWrap = document.createElement('div');
      const titleEl = document.createElement('strong');
      titleEl.textContent = `[${platform.toUpperCase()}] ${file.name}`;
      const metaEl = document.createElement('span');
      metaEl.style.color = '#64748b';
      metaEl.style.marginLeft = '8px';
      metaEl.textContent = `${mb} MB • ${statusNote}`;
      infoWrap.appendChild(titleEl);
      infoWrap.appendChild(metaEl);

      const dlLink = document.createElement('a');
      dlLink.className = 'btn btn-primary btn-sm';
      dlLink.href = safeHref(serverDownloadUrl);
      dlLink.download = file.name;
      dlLink.textContent = 'Download';
      item.appendChild(infoWrap);
      item.appendChild(dlLink);
      uploadedList.prepend(item);
      uploadForm.reset();
    });
  }

  // Instant Social Media Share Routing
  const feedback = document.getElementById('share-feedback');
  document.querySelectorAll('[data-share]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const platform = btn.getAttribute('data-share');
      window.SkaiShare?.shareToPlatform(
        platform,
        {
          title: 'skai.avatar Premier — AI Avatar Studio',
          text: 'Create talking-head AI videos with Rush, Magil, Lishi & Vedh across Web, Mobile & Desktop!',
          url: window.location.origin,
        },
        (msg) => {
          if (feedback) feedback.textContent = msg;
        }
      );
    });
  });
})();
