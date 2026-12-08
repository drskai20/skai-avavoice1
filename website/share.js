/* ==========================================================================
   skai.avatar Premier — Instant Social Media Share Router
   ========================================================================== */
(function (global) {
  'use strict';

  function buildShareUrl(platform, opts) {
    const title = opts?.title || 'skai.avatar Premier — AI Avatar Studio';
    const text =
      opts?.text ||
      'Create lifelike AI avatars (Rush, Magil, Lishi, Vedh) with $10/mo Full Context across Web, Mobile & Desktop!';
    const url = opts?.url || global.location?.origin || 'https://skai-avatar.pages.dev';

    const eTitle = encodeURIComponent(title);
    const eText = encodeURIComponent(text);
    const eUrl = encodeURIComponent(url);
    const eCombined = encodeURIComponent(`${text} ${url}`);

    switch (platform) {
      case 'x':
      case 'twitter':
        return `https://twitter.com/intent/tweet?text=${eText}&url=${eUrl}`;
      case 'facebook':
        return `https://www.facebook.com/sharer/sharer.php?u=${eUrl}&quote=${eText}`;
      case 'linkedin':
        return `https://www.linkedin.com/sharing/share-offsite/?url=${eUrl}`;
      case 'whatsapp':
        return `https://wa.me/?text=${eCombined}`;
      case 'telegram':
        return `https://t.me/share/url?url=${eUrl}&text=${eText}`;
      case 'reddit':
        return `https://www.reddit.com/submit?url=${eUrl}&title=${eTitle}`;
      case 'email':
        return `mailto:?subject=${eTitle}&body=${eCombined}`;
      default:
        return '';
    }
  }

  async function shareToPlatform(platform, opts = {}, onNotify) {
    const title = opts.title || 'skai.avatar Premier — AI Avatar Studio';
    const text =
      opts.text ||
      'Check out skai.avatar Premier — AI avatars Rush, Magil, Lishi & Vedh with Full Context across Web, Mobile & Desktop!';
    const url = opts.url || global.location?.href || 'https://skai-avatar.pages.dev';

    if (platform === 'copy') {
      try {
        await global.navigator?.clipboard?.writeText(url);
        onNotify && onNotify('Link copied to clipboard!');
      } catch (_) {
        onNotify && onNotify(url);
      }
      return;
    }

    if (platform === 'native' || platform === 'instagram' || platform === 'tiktok') {
      if (global.navigator?.share) {
        try {
          await global.navigator.share({ title, text, url });
          onNotify && onNotify('Opened device share sheet');
          return;
        } catch (_) {}
      }
      try {
        await global.navigator?.clipboard?.writeText(`${text} ${url}`);
      } catch (_) {}
      if (platform === 'instagram') {
        global.open('https://www.instagram.com/', '_blank', 'noopener');
        onNotify && onNotify('Caption & link copied — paste in Instagram!');
      } else if (platform === 'tiktok') {
        global.open('https://www.tiktok.com/upload', '_blank', 'noopener');
        onNotify && onNotify('Caption & link copied — paste in TikTok!');
      } else {
        onNotify && onNotify('Share link copied to clipboard!');
      }
      return;
    }

    const targetUrl = buildShareUrl(platform, { title, text, url });
    if (!targetUrl) return;
    if (platform === 'email') {
      global.location.href = targetUrl;
    } else {
      global.open(targetUrl, '_blank', 'noopener,noreferrer');
    }
    onNotify && onNotify(`Routing to ${platform.toUpperCase()} share...`);
  }

  global.SkaiShare = { buildShareUrl, shareToPlatform };
})(window);
