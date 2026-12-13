(function () {
  'use strict';

  function initNav() {
    const toggle = document.querySelector('.nav-toggle');
    const nav = document.querySelector('.nav');
    if (!toggle || !nav) return;
    toggle.addEventListener('click', () => {
      const open = nav.classList.toggle('open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });

    nav.querySelectorAll('a').forEach(a => {
      a.addEventListener('click', () => {
        nav.classList.remove('open');
        toggle.setAttribute('aria-expanded', 'false');
      });
    });
  }

  function initCopy() {
    document.querySelectorAll('.code').forEach(block => {
      const pre = block.querySelector('pre');
      if (!pre) return;
      let head = block.querySelector('.code-head');
      if (!head) {
        head = document.createElement('div');
        head.className = 'code-head';
        const label = document.createElement('span');
        label.textContent = block.dataset.lang || 'lisp';
        head.appendChild(label);
        block.insertBefore(head, pre);
      }
      if (head.querySelector('.code-copy')) return;

      const btn = document.createElement('button');
      btn.className = 'code-copy';
      btn.type = 'button';
      btn.setAttribute('aria-label', 'Copy code');
      btn.textContent = 'copy';
      head.appendChild(btn);

      btn.addEventListener('click', async () => {
        const src = pre.textContent;
        try {
          await navigator.clipboard.writeText(src);
        } catch (_) {
          const ta = document.createElement('textarea');
          ta.value = src;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          try { document.execCommand('copy'); } catch (_) {}
          document.body.removeChild(ta);
        }
        btn.textContent = 'copied!';
        btn.classList.add('copied');
        setTimeout(() => {
          btn.textContent = 'copy';
          btn.classList.remove('copied');
        }, 1600);
      });
    });

    document.querySelectorAll('.install-block').forEach(block => {
      if (block.querySelector('.code-copy')) return;
      const cmd = block.querySelector('.cmd');
      if (!cmd) return;
      const btn = document.createElement('button');
      btn.className = 'code-copy';
      btn.type = 'button';
      btn.textContent = 'copy';
      block.appendChild(btn);
      btn.addEventListener('click', async () => {
        const txt = cmd.textContent.trim();
        try { await navigator.clipboard.writeText(txt); } catch (_) {}
        btn.textContent = 'copied!';
        btn.classList.add('copied');
        setTimeout(() => {
          btn.textContent = 'copy';
          btn.classList.remove('copied');
        }, 1600);
      });
    });
  }

  function initReveal() {
    const els = document.querySelectorAll('.reveal');
    if (!els.length) return;
    if (typeof IntersectionObserver === 'undefined') {
      els.forEach(el => el.classList.add('visible'));
      return;
    }
    const io = new IntersectionObserver((entries) => {
      entries.forEach(e => {
        if (e.isIntersecting) {
          e.target.classList.add('visible');
          io.unobserve(e.target);
        }
      });
    }, { rootMargin: '0px 0px -80px 0px', threshold: 0.05 });
    els.forEach(el => io.observe(el));
  }

  function initYear() {
    document.querySelectorAll('[data-year]').forEach(el => {
      el.textContent = new Date().getFullYear();
    });
  }

  function initActiveNav() {
    const path = location.pathname.replace(/\/$/, '');
    const slug = path.split('/').pop() || 'index.html';
    document.querySelectorAll('.nav a').forEach(a => {
      const href = a.getAttribute('href');
      if (!href) return;
      const hslug = href.replace(/^\.?\//, '');
      if (hslug === slug || (slug === '' && hslug === 'index.html')) {
        a.classList.add('active');
      }
    });
  }

  function initBackToTop() {
    const btn = document.querySelector('.back-to-top');
    if (!btn) return;

    btn.hidden = false;

    const threshold = 400;
    const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    function update() {
      const y = window.scrollY || document.documentElement.scrollTop;
      btn.classList.toggle('visible', y > threshold);
    }

    update();
    window.addEventListener('scroll', update, { passive: true });

    btn.addEventListener('click', () => {
      window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
    });
  }

  function init() {
    initNav();
    initActiveNav();
    initCopy();
    initReveal();
    initYear();
    initBackToTop();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
