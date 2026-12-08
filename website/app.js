/* ==========================================================================
   skai.avatar Premier — Public Landing Scripts
   ========================================================================== */

(function () {
  'use strict';

  const navbar = document.getElementById('navbar');
  const navToggle = document.getElementById('nav-toggle');
  const navMenu = document.getElementById('nav-menu');
  const navLinks = document.querySelectorAll('.nav-link');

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

  // Fetch live platform download details when clicking desktop build buttons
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
            <h4>${item.name} — ${item.badge}</h4>
            <p style="color:#475569;margin-bottom:10px;">${item.description}</p>
            <ol>
              <li>Target artifact: <code>${item.artifact}</code> (${item.requirements})</li>
              <li>Build command: <code>${item.build_command}</code></li>
              <li>Open <strong>Premier Account</strong> inside the desktop app and paste your <code>SKAI-PREMIER-...</code> key from the <a href="/studio#upgrade" style="color:#4f46e5;font-weight:600;">Web Studio</a> to enable Full Context.</li>
            </ol>
          `;
          drawer.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      } catch (_) {
        if (drawer) drawer.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });
  });
})();
