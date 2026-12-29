/* The January announcement follows the visitor's calendar. Publication is managed separately. */
(() => {
  const root = document.documentElement;
  const script = document.currentScript;
  const expectedDay = Date.parse(script.dataset.launchDate);
  const launched = script.hasAttribute('data-launched');
  let countdown, lastDay, midnightTimer, stopAnimation;

  function updateAnnouncement() {
    const now = new Date();
    const year = now.getFullYear(), month = now.getMonth(), date = now.getDate();
    const day = Date.UTC(year, month, date);
    const daysToRelease = (expectedDay - day) / 86_400_000;
    const withinSeason = day >= Date.UTC(2026, 11, 29) && daysToRelease >= 0;
    if (lastDay !== day) stopAnimation?.();
    lastDay = day;

    let state = '';
    if (withinSeason && (!launched || daysToRelease === 0)) {
      state = daysToRelease === 0 ? 'release-day' : year === 2027 ? 'countdown' : 'year-turn';
    }
    if (state) root.dataset.newYearState = state;
    else delete root.dataset.newYearState;

    if (countdown) countdown.textContent = state === 'countdown'
      ? (daysToRelease === 1 ? '1 day to go' : daysToRelease + ' days to go') : '';

    clearTimeout(midnightTimer);
    if (daysToRelease >= 0) {
      const nextMidnight = new Date(year, month, date + 1);
      midnightTimer = setTimeout(updateAnnouncement, nextMidnight - now);
    }
  }

  // Pick the layout in the head. The browser can paint it as soon as it reaches the hero.
  updateAnnouncement();
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) updateAnnouncement();
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted) updateAnnouncement();
  });

  document.addEventListener('DOMContentLoaded', () => {
    const announcement = document.querySelector('[data-new-year]');
    countdown = announcement.querySelector('.new-year-countdown');
    updateAnnouncement();
    const state = root.dataset.newYearState;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    if (!state || state === 'release-day' || motion.matches || window.scrollY > 40 || location.hash) return;

    const sessionKey = 'ap-new-year-2027';
    try {
      if (sessionStorage.getItem(sessionKey)) return;
      sessionStorage.setItem(sessionKey, 'seen');
    } catch {
      // Without session storage, keep the announcement in its static state.
      return;
    }

    const skip = announcement.querySelector('.new-year-skip');
    const greeting = announcement.querySelector('.new-year-greeting');
    const fromY = window.scrollY;
    function onScroll() {
      if (Math.abs(window.scrollY - fromY) > 36) finish();
    }
    function onMotionChange(event) {
      if (event.matches) finish();
    }
    function finish() {
      clearTimeout(timer);
      stopAnimation = undefined;
      announcement.classList.remove('new-year-playing', 'new-year-turning');
      if (document.activeElement === skip) greeting.focus({ preventScroll: true });
      skip.hidden = true;
      skip.removeEventListener('click', finish);
      window.removeEventListener('scroll', onScroll);
      motion.removeEventListener('change', onMotionChange);
    }

    announcement.classList.add('new-year-playing');
    if (state === 'year-turn') announcement.classList.add('new-year-turning');
    skip.hidden = false;
    skip.addEventListener('click', finish);
    window.addEventListener('scroll', onScroll, { passive: true });
    motion.addEventListener('change', onMotionChange);
    const timer = setTimeout(finish, 5000);
    stopAnimation = finish;
  }, { once: true });
})();
