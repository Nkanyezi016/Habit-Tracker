// Landing page: for signed-in visitors, the calls to action open their board instead of signing in again.
(function () {
  'use strict';

  const HH = window.HH;

  HH.session()
    .then((session) => {
      if (!session || !session.user) return;

      document.querySelectorAll('[data-start], [data-start-hero], [data-start-closing]').forEach((link) => {
        link.hidden = true;
      });
      document.querySelectorAll('[data-log-in], [data-log-in-hero], [data-log-in-closing]').forEach((link) => {
        link.href = 'index.html';
        link.textContent = 'Open your board';
        link.classList.remove('hh-btn--ghost');
        link.classList.add('hh-btn--primary');
      });
    })
    .catch(() => {
      // Without a session check the page still works: visitors just see the sign-in links.
    });
})();
