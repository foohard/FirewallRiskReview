(() => {
  'use strict';
  const button = document.getElementById('print-report');
  if (button && typeof window.print === 'function') {
    button.addEventListener('click', () => window.print());
    button.hidden = false;
  }
})();
