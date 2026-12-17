// SyncUp project website — small enhancements only. No external requests.
(function () {
  'use strict';

  var root = document.documentElement;

  // ---------- Theme toggle (dark is the default) ----------
  var themeBtn = document.getElementById('theme-toggle');

  function applyTheme(theme) {
    root.setAttribute('data-theme', theme);
    if (themeBtn) {
      themeBtn.setAttribute('aria-label', theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
    }
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#09090F' : '#F5F4FB');
  }

  applyTheme(root.getAttribute('data-theme') === 'light' ? 'light' : 'dark');

  if (themeBtn) {
    themeBtn.addEventListener('click', function () {
      var next = root.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
      applyTheme(next);
      try {
        localStorage.setItem('syncup-site-theme', next);
      } catch (e) {
        /* storage can be blocked; theme still applies for this visit */
      }
    });
  }

  // ---------- Mobile menu ----------
  var header = document.getElementById('site-header');
  var navToggle = document.getElementById('nav-toggle');

  function setMenu(open) {
    if (!header || !navToggle) return;
    header.classList.toggle('nav-open', open);
    navToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    navToggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  }

  if (navToggle) {
    navToggle.addEventListener('click', function () {
      setMenu(!header.classList.contains('nav-open'));
    });
  }

  if (header) {
    header.addEventListener('click', function (event) {
      var link = event.target.closest && event.target.closest('.nav-links a');
      if (link) setMenu(false);
    });
  }

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') setMenu(false);
  });

  document.addEventListener('click', function (event) {
    if (!header || !header.classList.contains('nav-open')) return;
    if (!header.contains(event.target)) setMenu(false);
  });

  window.addEventListener('resize', function () {
    if (window.innerWidth > 900) setMenu(false);
  });

  // ---------- Copy quick-start commands ----------
  var copyBtn = document.getElementById('copy-btn');
  var copyLabel = document.getElementById('copy-label');

  function fallbackCopy(text) {
    var area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    var ok = false;
    try {
      ok = document.execCommand('copy');
    } catch (e) {
      ok = false;
    }
    document.body.removeChild(area);
    return ok;
  }

  if (copyBtn) {
    var resetTimer = null;
    copyBtn.addEventListener('click', function () {
      var text = copyBtn.getAttribute('data-copy') || '';
      var done = function (ok) {
        if (!copyLabel) return;
        copyLabel.textContent = ok ? 'Copied!' : 'Press Ctrl+C';
        copyBtn.classList.toggle('copied', ok);
        if (ok) {
          clearTimeout(resetTimer);
          resetTimer = setTimeout(function () {
            copyLabel.textContent = 'Copy';
            copyBtn.classList.remove('copied');
          }, 1800);
        }
      };

      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(
          function () {
            done(true);
          },
          function () {
            done(fallbackCopy(text));
          }
        );
      } else {
        done(fallbackCopy(text));
      }
    });
  }

  // ---------- Screenshot lightbox ----------
  var dialog = document.getElementById('lightbox');
  var lightboxImg = document.getElementById('lightbox-img');
  var lightboxCaption = document.getElementById('lightbox-caption');
  var lightboxClose = document.getElementById('lightbox-close');
  var shots = document.querySelectorAll('.shot');

  function openLightbox(button) {
    if (!dialog || !lightboxImg || typeof dialog.showModal !== 'function') return;
    lightboxImg.src = button.getAttribute('data-full') || '';
    lightboxImg.alt = button.querySelector('img') ? button.querySelector('img').alt : '';
    if (lightboxCaption) {
      lightboxCaption.textContent = '';
      var title = document.createElement('strong');
      title.textContent = button.getAttribute('data-title') || '';
      var caption = button.getAttribute('data-caption') || '';
      lightboxCaption.appendChild(title);
      if (caption) lightboxCaption.appendChild(document.createTextNode(' — ' + caption));
    }
    if (typeof dialog.showModal === 'function') dialog.showModal();
  }

  Array.prototype.forEach.call(shots, function (button) {
    button.addEventListener('click', function () {
      openLightbox(button);
    });
  });

  if (dialog) {
    if (lightboxClose) {
      lightboxClose.addEventListener('click', function () {
        dialog.close();
      });
    }
    // Close when the backdrop (the dialog element itself) is clicked.
    dialog.addEventListener('click', function (event) {
      if (event.target === dialog) dialog.close();
    });
    dialog.addEventListener('close', function () {
      if (lightboxImg) lightboxImg.removeAttribute('src');
    });
  }
})();
