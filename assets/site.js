/* Root 7 — shared behaviour. Everything here is progressive enhancement:
   every page is complete and usable without it. Nothing is stored in the browser. */
(function () {
  "use strict";
  var doc = document;
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var year = doc.getElementById('year');
  if (year) year.textContent = new Date().getFullYear();

  /* ---- Header: clear over the scene, frosted glass once scrolled ---- */
  var header = doc.getElementById('siteHeader');
  function syncHeader() {
    if (!header) return;
    var menuOpen = btn && btn.getAttribute('aria-expanded') === 'true';
    header.classList.toggle('scrolled', window.scrollY > 40 || menuOpen);
  }

  /* ---- Mobile navigation ---- */
  var btn = doc.getElementById('menuBtn');
  var panel = doc.getElementById('mobileNav');
  function setMenu(open) {
    if (!btn || !panel) return;
    panel.classList.toggle('open', open);
    btn.setAttribute('aria-expanded', String(open));
    btn.querySelector('.menu-label').textContent = open ? 'Close' : 'Menu';
    syncHeader();
  }
  if (btn && panel) {
    btn.addEventListener('click', function () { setMenu(btn.getAttribute('aria-expanded') !== 'true'); });
    panel.addEventListener('click', function (e) { if (e.target.closest('a')) setMenu(false); });
    doc.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && panel.classList.contains('open')) { setMenu(false); btn.focus(); }
    });
    window.addEventListener('resize', function () { if (window.innerWidth > 960) setMenu(false); });
  }
  syncHeader();
  window.addEventListener('scroll', syncHeader, { passive: true });

  /* ---- Dropdowns in the main menu: open on mouse hover or with the arrow button, close on Escape or leaving ---- */
  var items = doc.querySelectorAll('.nav-item');
  function setSub(item, open) {
    item.classList.toggle('open', open);
    item.querySelector('.nav-more').setAttribute('aria-expanded', String(open));
  }
  function closeSubs(except) { items.forEach(function (i) { if (i !== except) setSub(i, false); }); }
  items.forEach(function (item) {
    var more = item.querySelector('.nav-more');
    more.addEventListener('click', function () { var open = !item.classList.contains('open'); closeSubs(item); setSub(item, open); });
    item.addEventListener('pointerenter', function (e) { if (e.pointerType === 'mouse') { closeSubs(item); setSub(item, true); } });
    item.addEventListener('pointerleave', function (e) { if (e.pointerType === 'mouse') setSub(item, false); });
    item.addEventListener('focusout', function (e) { if (!item.contains(e.relatedTarget)) setSub(item, false); });
    item.addEventListener('keydown', function (e) { if (e.key === 'Escape' && item.classList.contains('open') && item.contains(doc.activeElement)) more.focus(); });
    item.querySelector('.nav-sub').addEventListener('click', function (e) { if (e.target.closest('a')) setSub(item, false); });
  });
  if (items.length) {
    doc.addEventListener('click', function (e) { if (!e.target.closest('.nav-item')) closeSubs(); });
    doc.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeSubs(); });
  }

  /* ---- Reveal on scroll ---- */
  var io = 'IntersectionObserver' in window;
  var reveals = doc.querySelectorAll('.reveal, .iso');
  var shotM = /[?&]shot=(\d+)/.exec(location.search), shot = !!shotM;   // test screenshots only
  if (shot) {
    var secs = doc.querySelectorAll('main > section');
    secs.forEach(function (s, i) { if (i !== +shotM[1]) s.style.display = 'none'; });
  }
  if (reduce || !io || shot) {
    reveals.forEach(function (el) { el.classList.add('in'); });
  } else {
    var ro = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) { en.target.classList.add('in'); ro.unobserve(en.target); }
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -5% 0px' });
    reveals.forEach(function (el) { ro.observe(el); });
  }

  /* ---- Chapter rail: which part of the story you're in (decorative; nav is the real way around) ---- */
  var chapters = doc.querySelectorAll('[data-label]');
  if (chapters.length > 1 && io) {
    var rail = doc.createElement('div');
    rail.className = 'rail'; rail.setAttribute('aria-hidden', 'true');
    rail.innerHTML = '<div class="rail-text"><span class="rail-n"></span><span class="rail-l"></span><span class="rail-s"></span></div><div class="rail-bar"><i></i></div>';
    doc.body.appendChild(rail);
    var railN = rail.querySelector('.rail-n'), railL = rail.querySelector('.rail-l'), railS = rail.querySelector('.rail-s'), railI = rail.querySelector('.rail-bar i');
    var setChapter = function (i) {
      railN.textContent = String(i + 1).padStart(2, '0') + ' / ' + String(chapters.length).padStart(2, '0');
      railL.textContent = chapters[i].getAttribute('data-label');
      railS.textContent = chapters[i].getAttribute('data-shot') || '';
      railI.style.transform = 'scaleY(' + ((i + 1) / chapters.length) + ')';
    };
    setChapter(0);
    var co = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) setChapter(Array.prototype.indexOf.call(chapters, en.target));
      });
    }, { rootMargin: '-45% 0px -45% 0px' });
    chapters.forEach(function (c) { co.observe(c); });
  }

  /* ---- Seven stages: light each stage as it is reached ---- */
  var stages = doc.querySelectorAll('.stage');
  var fill = doc.querySelector('.stages .fill');
  if (stages.length) {
    if (reduce || !io || shot) {
      stages.forEach(function (s) { s.classList.add('lit'); });
      if (fill) fill.style.transform = 'scaleY(1)';
    } else {
      var so = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          if (en.isIntersecting) en.target.classList.add('lit');
        });
        if (fill) {
          var lit = doc.querySelectorAll('.stage.lit');
          var last = lit[lit.length - 1];
          if (last) fill.style.transform = 'scaleY(' + Math.min(1, last.offsetTop / Math.max(1, fill.offsetHeight)) + ')';
        }
      }, { rootMargin: '0px 0px -40% 0px' });
      stages.forEach(function (s) { so.observe(s); });
    }
  }

  /* ---- WhatsApp: a short topic menu, each with a useful opening line ---- */
  var WA_NUMBER = '27765660661';
  var WA_TOPICS = {
    project: "Hi Root 7, I found you through your website. I'd like to talk about a problem or project.",
    partnership: "Hi Root 7, I'm getting in touch about a possible partnership, funding conversation or pilot.",
    ihers: "Hi Root 7, I have a question about iHERS."
  };
  var waBtn = doc.getElementById('waFabBtn');
  var waMenu = doc.getElementById('waMenu');
  if (waBtn && waMenu) {
    var closeWa = function () { waMenu.classList.remove('open'); waBtn.setAttribute('aria-expanded', 'false'); };
    waBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      var open = waMenu.classList.toggle('open');
      waBtn.setAttribute('aria-expanded', String(open));
      if (open) { var first = waMenu.querySelector('a'); if (first) first.focus(); }
    });
    doc.addEventListener('click', function (e) { if (waMenu.classList.contains('open') && !waMenu.contains(e.target)) closeWa(); });
    doc.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && waMenu.classList.contains('open')) { closeWa(); waBtn.focus(); }
    });
    waMenu.querySelectorAll('[data-wa-topic]').forEach(function (a) {
      var text = WA_TOPICS[a.getAttribute('data-wa-topic')] || WA_TOPICS.project;
      a.href = 'https://wa.me/' + WA_NUMBER + '?text=' + encodeURIComponent(text);
      a.addEventListener('click', closeWa);
    });
  }

  /* ---- Cursor: a small ring that follows the pointer and opens up over links and buttons.
     Mouse only; touch, reduced motion and form fields keep the normal pointer. ---- */
  if (!reduce && !shot && window.matchMedia('(pointer: fine)').matches) {
    var cv = doc.createElement('canvas');
    cv.id = 'rootCursor'; cv.setAttribute('aria-hidden', 'true');
    doc.body.appendChild(cv);
    var cx = cv.getContext('2d'), cdpr = Math.min(2, window.devicePixelRatio || 1);
    var csize = function () { cv.width = window.innerWidth * cdpr; cv.height = window.innerHeight * cdpr; cx.setTransform(cdpr, 0, 0, cdpr, 0, 0); };
    csize(); window.addEventListener('resize', csize);
    var px = 0, py = 0, tx = 0, ty = 0, seen = false, hot = false, inField = false, ring = 9, dirty = false;
    window.addEventListener('pointermove', function (e) {
      if (e.pointerType === 'touch') return;
      tx = e.clientX; ty = e.clientY;
      if (!seen) { seen = true; px = tx; py = ty; doc.documentElement.classList.add('root-cursor'); }
      var t = e.target;
      inField = !!(t.closest && t.closest('input,textarea,select'));
      hot = !!(t.closest && t.closest('a,button,label,[role="button"]'));
    }, { passive: true });
    doc.documentElement.addEventListener('mouseleave', function () { seen = false; doc.documentElement.classList.remove('root-cursor'); });
    var tick = function () {
      requestAnimationFrame(tick);
      if (doc.hidden) return;
      if (dirty) { cx.clearRect(0, 0, window.innerWidth, window.innerHeight); dirty = false; }
      if (!seen || inField) return;
      px += (tx - px) * 0.32; py += (ty - py) * 0.32;
      ring += ((hot ? 18 : 9) - ring) * 0.2;
      cx.strokeStyle = 'rgba(142,216,194,.85)'; cx.lineWidth = 1.2;
      cx.beginPath(); cx.arc(px, py, ring, 0, 6.283); cx.stroke();
      cx.fillStyle = '#EDEAE3'; cx.beginPath(); cx.arc(tx, ty, hot ? 2 : 3, 0, 6.283); cx.fill();
      dirty = true;
    };
    requestAnimationFrame(tick);
  }
})();
