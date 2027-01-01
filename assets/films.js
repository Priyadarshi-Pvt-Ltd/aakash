(() => {
  const track = (el, name) => window.apGaEvent?.(name, { film: el.closest('[data-film]').dataset.film });
  function bindPlayer(screen) {
    const video = screen.querySelector('video');
    const error = screen.querySelector('[role=status]');
    const end = screen.closest('dialog')?.querySelector('.cinema-end');
    let started = false;
    video.addEventListener('error', () => { error.hidden = false; });
    video.addEventListener('playing', () => {
      error.hidden = true;
      if (end) end.hidden = true;
      if (!started) {
        const film = video.closest('[data-film]').dataset.film;
        if (window.apTrack) window.apTrack('video_start', { film });
        else track(video, 'video_start');
      }
      started = true;
    });
    video.addEventListener('ended', () => {
      if (started) track(video, 'video_complete');
      started = false;
      if (end) end.hidden = false;
    });
    return video;
  }
  document.querySelectorAll('.film-screen').forEach(bindPlayer);
  for (const dialog of document.querySelectorAll('.cinema')) {
    if (!dialog.showModal) break;
    const template = dialog.querySelector('template');
    for (const link of document.querySelectorAll('[data-trailer], [data-play-film]')) {
      if (link.pathname !== '/films/' + dialog.dataset.film) continue;
      link.setAttribute('aria-haspopup', 'dialog');
      link.addEventListener('click', event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        const screen = template.content.firstElementChild.cloneNode(true);
        template.after(screen);
        const video = bindPlayer(screen);
        dialog.showModal();
        video.play().catch(() => {}); // Native controls remain available if playback is blocked.
      });
    }
    dialog.addEventListener('close', () => {
      const video = dialog.querySelector('video');
      if (!video) return;
      video.pause();
      video.closest('.film-screen').remove();
      video.removeAttribute('src');
      video.load();
      const end = dialog.querySelector('.cinema-end');
      if (end) end.hidden = true;
    });
    dialog.addEventListener('click', e => {
      if (e.target === dialog || e.target.closest('a[href="/book#editions"]')) dialog.close();
    });
    window.addEventListener('pagehide', () => { if (dialog.open) dialog.close(); });
  }

  const events = { whatsapp: 'video_whatsapp', download: 'video_download', chapter: 'chapter_read_click', editions: 'purchase_click' };
  for (const link of document.querySelectorAll('[data-film-action]')) {
    link.addEventListener('click', () => track(link, events[link.dataset.filmAction]));
  }
  for (const actions of document.querySelectorAll('.film-actions')) {
    const hi = actions.lang === 'hi';
    const message = actions.dataset.message;
    const note = actions.querySelector('[role=status]');
    for (const copy of actions.querySelectorAll('[data-copy], [data-copy-message]')) {
      const link = copy.dataset.copy;
      copy.hidden = false;
      copy.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(link || message);
          note.textContent = link ? (hi ? 'लिंक कॉपी हो गया।' : 'Link copied.') : (hi ? 'संदेश कॉपी हो गया।' : 'Message copied.');
          track(copy, link ? 'video_copy_link' : 'video_copy_message');
        } catch { note.textContent = link || message; }
      });
    }

    const send = actions.querySelector('[data-send]');
    const download = actions.querySelector('a[download]');
    if (!send || !navigator.share || !navigator.canShare || !window.File) continue;
    const mp4 = data => new File([data], download.download, { type: 'video/mp4' });
    if (!navigator.canShare({ files: [mp4('video')] })) continue;
    send.hidden = false;
    let file;
    send.addEventListener('click', async () => {
      send.disabled = true;
      try {
        if (!file) {
          note.textContent = hi ? 'वीडियो तैयार हो रहा है…' : 'Preparing the video…';
          const res = await fetch(download.href);
          if (!res.ok || !res.headers.get('content-type')?.startsWith('video/mp4')) throw new Error();
          file = mp4(await res.blob());
        }
        const payload = { files: [file], text: message };
        if (!navigator.canShare(payload)) {
          note.textContent = hi ? 'वीडियो डाउनलोड करें और संदेश अलग से कॉपी करें।' : 'Download the MP4 and copy the message to share them together.';
          return;
        }
        note.textContent = '';
        await navigator.share(payload);
        track(send, 'video_share');
      } catch (err) {
        if (err.name === 'NotAllowedError' && file) note.textContent = hi ? 'वीडियो तैयार है। फिर से शेयर करें या डाउनलोड करें।' : 'Video ready. Tap Share video again, or download the MP4.';
        else if (err.name !== 'AbortError') note.textContent = hi ? 'वीडियो डाउनलोड करें और संदेश कॉपी करें।' : 'Download the MP4 to share it from your device.';
      } finally { send.disabled = false; }
    });
  }
})();
