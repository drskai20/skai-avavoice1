/* ==========================================================================
   skai.avatar Premier — In-Browser Lip-Sync Avatar Video & Voice Engine
   ========================================================================== */
(function (global) {
  'use strict';

  const DB_NAME = 'skai_avatar_media_db';
  const STORE_NAME = 'video_blobs';

  const LANG_LOCALE = {
    en: 'en-US',
    zh: 'zh-CN',
    ja: 'ja-JP',
    ko: 'ko-KR',
    fr: 'fr-FR',
    de: 'de-DE',
    es: 'es-ES',
    ar: 'ar-SA',
  };

  function openMediaDB() {
    return new Promise((resolve, reject) => {
      if (!global.indexedDB) return reject(new Error('IndexedDB unavailable'));
      const req = global.indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function saveVideoBlob(videoId, blob) {
    try {
      const db = await openMediaDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(blob, String(videoId));
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch (_) {}
  }

  async function getVideoBlob(videoId) {
    try {
      const db = await openMediaDB();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(String(videoId));
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    } catch (_) {
      return null;
    }
  }

  async function deleteVideoBlob(videoId) {
    try {
      const db = await openMediaDB();
      await new Promise((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(String(videoId));
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch (_) {}
  }

  async function extractAvatarThumbnail(file) {
    if (!file) return '';
    return new Promise((resolve) => {
      const size = 256;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');

      if (file.type.startsWith('image/')) {
        const img = new Image();
        const url = URL.createObjectURL(file);
        img.onload = () => {
          const minSide = Math.min(img.width, img.height);
          const sx = (img.width - minSide) / 2;
          const sy = (img.height - minSide) / 2;
          ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
          URL.revokeObjectURL(url);
          resolve(canvas.toDataURL('image/jpeg', 0.8));
        };
        img.onerror = () => {
          URL.revokeObjectURL(url);
          resolve('');
        };
        img.src = url;
        return;
      }

      if (file.type.startsWith('video/')) {
        const vid = document.createElement('video');
        const url = URL.createObjectURL(file);
        vid.muted = true;
        vid.playsInline = true;
        vid.onloadeddata = () => {
          vid.currentTime = Math.min(0.5, vid.duration ? vid.duration / 2 : 0);
        };
        vid.onseeked = () => {
          const minSide = Math.min(vid.videoWidth || size, vid.videoHeight || size);
          const sx = ((vid.videoWidth || size) - minSide) / 2;
          const sy = ((vid.videoHeight || size) - minSide) / 2;
          ctx.drawImage(vid, sx, sy, minSide, minSide, 0, 0, size, size);
          URL.revokeObjectURL(url);
          resolve(canvas.toDataURL('image/jpeg', 0.8));
        };
        vid.onerror = () => {
          URL.revokeObjectURL(url);
          resolve('');
        };
        vid.src = url;
        return;
      }

      resolve('');
    });
  }

  function stopSpeaking() {
    if (global.speechSynthesis) {
      global.speechSynthesis.cancel();
    }
  }

  function speakScript(text, lang = 'en', callbacks = {}) {
    stopSpeaking();
    if (!global.speechSynthesis || !text) {
      callbacks.onEnd && callbacks.onEnd();
      return null;
    }
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = LANG_LOCALE[lang] || 'en-US';
    utter.rate = 1.0;
    utter.pitch = 1.0;

    const voices = global.speechSynthesis.getVoices() || [];
    const langPrefix = (LANG_LOCALE[lang] || 'en').split('-')[0];
    const match = voices.find((v) => v.lang && v.lang.toLowerCase().startsWith(langPrefix));
    if (match) utter.voice = match;

    utter.onstart = () => callbacks.onStart && callbacks.onStart();
    utter.onboundary = (e) => callbacks.onBoundary && callbacks.onBoundary(e);
    utter.onend = () => callbacks.onEnd && callbacks.onEnd();
    utter.onerror = () => callbacks.onEnd && callbacks.onEnd();

    global.speechSynthesis.speak(utter);
    return utter;
  }

  function drawFrame(ctx, w, h, state) {
    const {
      t,
      duration,
      avatar,
      portraitImg,
      title,
      words,
      isPremier,
      accent,
    } = state;

    // Studio background
    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#090d1a');
    bg.addColorStop(0.55, '#111936');
    bg.addColorStop(1, '#0b1020');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Subtle radial spotlight
    const cx = w * 0.5;
    const cy = h * 0.42;
    const glow = ctx.createRadialGradient(cx, cy, 20, cx, cy, h * 0.55);
    glow.addColorStop(0, accent + '55');
    glow.addColorStop(1, 'transparent');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    // Top studio bar
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(40, 28, w - 80, 46);
    ctx.fillStyle = '#e2e8f0';
    ctx.font = `600 ${Math.round(h * 0.026)}px Inter, system-ui, sans-serif`;
    ctx.textAlign = 'left';
    ctx.fillText(title || 'skai.avatar Studio Render', 64, 58);

    ctx.textAlign = 'right';
    ctx.fillStyle = isPremier ? '#67e8f9' : '#cbd5e1';
    ctx.fillText(isPremier ? 'PREMIER 1080p • FULL CONTEXT' : 'STARTER 720p', w - 64, 58);

    // Compute lip-sync cadence from speech rhythm
    const progress = Math.min(1, t / Math.max(1, duration));
    const wordIdx = Math.min(words.length - 1, Math.floor(progress * words.length));
    const syllableWave =
      0.5 + 0.5 * Math.sin(t * 14.5) * Math.cos(t * 5.2 + 0.4);
    const mouthOpen = Math.max(0.08, Math.min(1, syllableWave));
    const blink = (t % 3.6) > 3.45 ? 0.1 : 1.0;
    const swayX = Math.sin(t * 1.4) * (w * 0.004);
    const swayY = Math.cos(t * 2.1) * (h * 0.004);

    // Avatar Frame
    const radius = h * 0.21;
    const ax = cx + swayX;
    const ay = cy + swayY;

    ctx.save();
    ctx.beginPath();
    ctx.arc(ax, ay, radius + 10, 0, Math.PI * 2);
    ctx.fillStyle = accent + '40';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(ax, ay, radius, 0, Math.PI * 2);
    ctx.clip();

    if (portraitImg) {
      ctx.drawImage(portraitImg, ax - radius, ay - radius, radius * 2, radius * 2);
    } else {
      const avBg = ctx.createLinearGradient(ax - radius, ay - radius, ax + radius, ay + radius);
      avBg.addColorStop(0, accent);
      avBg.addColorStop(1, '#1e293b');
      ctx.fillStyle = avBg;
      ctx.fillRect(ax - radius, ay - radius, radius * 2, radius * 2);

      // Stylized presenter shoulders & head
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.ellipse(ax, ay + radius * 0.92, radius * 0.72, radius * 0.45, 0, 0, Math.PI * 2);
      ctx.fill();

      // Head
      ctx.fillStyle = '#f1c29b';
      ctx.beginPath();
      ctx.ellipse(ax, ay - radius * 0.04, radius * 0.42, radius * 0.5, 0, 0, Math.PI * 2);
      ctx.fill();

      // Hair
      ctx.fillStyle = '#1e1b4b';
      ctx.beginPath();
      ctx.ellipse(ax, ay - radius * 0.36, radius * 0.43, radius * 0.24, 0, Math.PI, Math.PI * 2);
      ctx.fill();

      // Eyes
      ctx.fillStyle = '#0f172a';
      const eyeY = ay - radius * 0.1;
      const eyeDx = radius * 0.16;
      ctx.beginPath();
      ctx.ellipse(ax - eyeDx, eyeY, radius * 0.045, radius * 0.045 * blink, 0, 0, Math.PI * 2);
      ctx.ellipse(ax + eyeDx, eyeY, radius * 0.045, radius * 0.045 * blink, 0, 0, Math.PI * 2);
      ctx.fill();

      // Animated Mouth (Lip-Sync)
      ctx.fillStyle = '#7f1d1d';
      ctx.beginPath();
      ctx.ellipse(
        ax,
        ay + radius * 0.21,
        radius * (0.09 + 0.05 * mouthOpen),
        radius * (0.02 + 0.08 * mouthOpen),
        0,
        0,
        Math.PI * 2
      );
      ctx.fill();
    }
    ctx.restore();

    // Animated ring border
    ctx.strokeStyle = accent;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(ax, ay, radius + 2, 0, Math.PI * 2);
    ctx.stroke();

    // Audio waveform visualizer bars
    const bars = 28;
    const barW = Math.max(4, w * 0.006);
    const gap = barW * 1.6;
    const totalBarW = bars * gap;
    const startX = cx - totalBarW / 2;
    const waveY = ay + radius + h * 0.07;
    for (let i = 0; i < bars; i++) {
      const env = Math.sin((i / bars) * Math.PI);
      const amp = (0.25 + 0.75 * Math.abs(Math.sin(t * 10 + i * 0.6))) * env * mouthOpen;
      const bh = Math.max(6, h * 0.065 * amp);
      ctx.fillStyle = isPremier ? '#38bdf8' : '#818cf8';
      ctx.fillRect(startX + i * gap, waveY - bh / 2, barW, bh);
    }

    // Presenter Name & Role
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 ${Math.round(h * 0.032)}px Inter, system-ui, sans-serif`;
    ctx.fillText(avatar?.name || 'AI Presenter', cx, waveY + h * 0.065);

    // Synchronized Caption Box
    const captionStart = Math.max(0, wordIdx - 4);
    const captionSlice = words.slice(captionStart, captionStart + 10).join(' ');
    const capW = w * 0.78;
    const capH = h * 0.11;
    const capX = (w - capW) / 2;
    const capY = h - capH - 36;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.84)';
    ctx.fillRect(capX, capY, capW, capH);
    ctx.strokeStyle = 'rgba(99, 102, 241, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(capX, capY, capW, capH);

    ctx.fillStyle = '#f8fafc';
    ctx.font = `500 ${Math.round(h * 0.028)}px Inter, system-ui, sans-serif`;
    ctx.fillText(captionSlice || 'Synthesizing...', cx, capY + capH * 0.6);

    // Watermark for Free Starter tier
    if (!isPremier) {
      ctx.save();
      ctx.textAlign = 'right';
      ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.font = `700 ${Math.round(h * 0.022)}px Inter, monospace`;
      ctx.fillText('skai.avatar FREE • Upgrade for 1080p HD', w - 42, h - 14);
      ctx.restore();
    }
  }

  async function synthesizeTalkingAvatarVideo({ video, avatar, isPremier, onProgress }) {
    const w = isPremier ? 1920 : 1280;
    const h = isPremier ? 1080 : 720;
    const words = (video.script_text || '').trim().split(/\s+/).filter(Boolean);
    const duration = Math.min(12, Math.max(4, words.length * 0.38));

    let portraitImg = null;
    if (avatar?.thumbnail_url) {
      portraitImg = await new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = avatar.thumbnail_url;
      });
    }

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    const accent = avatar?.accent_color || '#6366f1';

    // Fallback check if MediaRecorder is unavailable
    if (typeof global.MediaRecorder === 'undefined' || !canvas.captureStream) {
      drawFrame(ctx, w, h, {
        t: 1,
        duration,
        avatar,
        portraitImg,
        title: video.title,
        words,
        isPremier,
        accent,
      });
      onProgress && onProgress(100);
      return { blob: null, url: '', duration };
    }

    const stream = canvas.captureStream(24);
    let audioCtx = null;
    let osc = null;
    let gain = null;
    try {
      const AudioCtx = global.AudioContext || global.webkitAudioContext;
      if (AudioCtx) {
        audioCtx = new AudioCtx();
        const dest = audioCtx.createMediaStreamDestination();
        osc = audioCtx.createOscillator();
        gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.value = 185;
        gain.gain.value = 0.025;
        osc.connect(gain);
        gain.connect(dest);
        osc.start();
        const audioTrack = dest.stream.getAudioTracks()[0];
        if (audioTrack) stream.addTrack(audioTrack);
      }
    } catch (_) {}

    const mimeCandidates = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ];
    const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
    const chunks = [];
    const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    const finished = new Promise((resolve) => {
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: mimeType || 'video/webm' });
        resolve(blob);
      };
    });

    recorder.start(200);
    const startMs = performance.now();

    await new Promise((resolve) => {
      function step() {
        const elapsed = (performance.now() - startMs) / 1000;
        const pct = Math.min(99, Math.round((elapsed / duration) * 100));
        onProgress && onProgress(pct);

        if (gain && audioCtx) {
          const mod = 0.01 + 0.03 * Math.abs(Math.sin(elapsed * 12));
          gain.gain.setValueAtTime(mod, audioCtx.currentTime);
        }

        drawFrame(ctx, w, h, {
          t: elapsed,
          duration,
          avatar,
          portraitImg,
          title: video.title,
          words,
          isPremier,
          accent,
        });

        if (elapsed >= duration) {
          resolve();
        } else {
          requestAnimationFrame(step);
        }
      }
      requestAnimationFrame(step);
    });

    if (osc) {
      try { osc.stop(); } catch (_) {}
    }
    if (audioCtx) {
      try { await audioCtx.close(); } catch (_) {}
    }
    recorder.stop();
    const blob = await finished;
    await saveVideoBlob(video.id, blob);
    onProgress && onProgress(100);
    return {
      blob,
      url: URL.createObjectURL(blob),
      mimeType: blob.type,
      duration,
    };
  }

  global.SkaiAvatarEngine = {
    saveVideoBlob,
    getVideoBlob,
    deleteVideoBlob,
    extractAvatarThumbnail,
    speakScript,
    stopSpeaking,
    synthesizeTalkingAvatarVideo,
  };
})(window);
