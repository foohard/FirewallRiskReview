(() => {
  'use strict';
  const one = selector => document.querySelector(selector);
  const menu = one('.toggle');
  const nav = one('#navigation');
  const groups = Array.from(nav.querySelectorAll('details'));
  const compact = window.matchMedia('(max-width: 1080px)');
  function closeGroups(except) {
    for (const group of groups) if (group !== except) group.open = false;
  }
  function showMenu(expanded) {
    menu.setAttribute('aria-expanded', String(expanded));
    if (!expanded) closeGroups();
  }
  function resetMenu() {
    menu.hidden = !compact.matches;
    showMenu(false);
  }
  menu.addEventListener('click', () => showMenu(menu.getAttribute('aria-expanded') !== 'true'));
  compact.addEventListener('change', resetMenu);
  resetMenu();
  document.addEventListener('click', event => {
    if (menu.contains(event.target)) return;
    if (nav.contains(event.target) && !event.target.closest('a')) {
      closeGroups(event.target.closest('details'));
    } else showMenu(false);
  });
  document.addEventListener('focusin', event => {
    if (!nav.contains(event.target) && !menu.contains(event.target)) showMenu(false);
    else if (nav.contains(event.target)) closeGroups(event.target.closest('details'));
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    const opened = groups.find(group => group.open);
    if (opened) {
      opened.open = false;
      opened.querySelector('summary').focus();
    } else if (menu.getAttribute('aria-expanded') === 'true') {
      showMenu(false);
      menu.focus();
    }
  });

  one('[data-year]').textContent = new Date().getFullYear();
  const chooser = one('.chooser');
  if (!chooser) return;
  const options = Array.from(chooser.querySelectorAll('button'));
  chooser.addEventListener('click', event => {
    const active = event.target.closest('button');
    if (!active) return;
    for (const option of options) {
      option.setAttribute('aria-pressed', String(option === active));
      document.getElementById(option.getAttribute('aria-controls')).hidden = option !== active;
    }
  });
  chooser.hidden = false;
  const motion = one('.motion');
  motion.addEventListener('click', () => {
    const paused = one('.art').classList.toggle('paused');
    motion.setAttribute('aria-label', paused ? 'Resume animation' : 'Pause animation');
  });
  motion.hidden = false;
})();
