/* The January announcement follows the visitor's calendar. Publication is managed separately. */
(() => {
  const root = document.documentElement;
  const script = document.currentScript;
  const expectedDay = Date.parse(script.dataset.launchDate);
  const launched = script.hasAttribute('data-launched');
  let countdown, lastDay, midnightTimer, onDayChange;

  function updateAnnouncement() {
    const now = new Date();
    const year = now.getFullYear(), month = now.getMonth(), date = now.getDate();
    const day = Date.UTC(year, month, date);
    const daysToRelease = (expectedDay - day) / 86_400_000;
    const withinSeason = day >= Date.UTC(2026, 11, 29) && daysToRelease >= 0;
    let state = '';
    if (withinSeason && (!launched || daysToRelease === 0)) {
      state = daysToRelease === 0 ? 'release-day' : year === 2027 ? 'countdown' : 'year-turn';
    }
    if (state) root.dataset.newYearState = state;
    else delete root.dataset.newYearState;

    if (countdown) countdown.textContent = state === 'countdown'
      ? (daysToRelease === 1 ? '1 day to go' : daysToRelease + ' days to go') : '';

    if (lastDay !== day) onDayChange?.();
    lastDay = day;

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
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const control = announcement.querySelector('.new-year-control');
    const greeting = announcement.querySelector('.new-year-greeting');
    let timer, fromY;

    function canPlay() {
      const state = root.dataset.newYearState;
      return !motion.matches && (state === 'year-turn' || state === 'countdown');
    }
    function onScroll() {
      if (Math.abs(window.scrollY - fromY) > 36) finish();
    }
    function finish() {
      clearTimeout(timer);
      timer = undefined;
      announcement.classList.remove('new-year-playing', 'new-year-turning');
      control.textContent = 'Replay animation';
      window.removeEventListener('scroll', onScroll);
    }
    function syncControl() {
      finish();
      const available = canPlay();
      if (!available && document.activeElement === control) greeting.focus({ preventScroll: true });
      control.hidden = !available;
    }
    function play() {
      fromY = window.scrollY;
      announcement.classList.add('new-year-playing');
      if (root.dataset.newYearState === 'year-turn') announcement.classList.add('new-year-turning');
      control.textContent = 'Skip animation';
      window.addEventListener('scroll', onScroll, { passive: true });
      timer = setTimeout(finish, 4400);
    }

    control.addEventListener('click', () => {
      if (timer !== undefined) finish();
      else if (canPlay()) {
        void announcement.offsetWidth;
        play();
      }
    });
    onDayChange = syncControl;
    motion.addEventListener('change', syncControl);
    syncControl();
    if (!canPlay() || window.scrollY > 40 || location.hash) return;

    const sessionKey = 'ap-new-year-2027';
    try {
      if (sessionStorage.getItem(sessionKey)) return;
      sessionStorage.setItem(sessionKey, 'seen');
    } catch {
      // Still offer replay when session storage is blocked.
      return;
    }
    play();
  }, { once: true });
})();
