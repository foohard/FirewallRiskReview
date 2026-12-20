// Fixed template text, or an in-memory checklist. No form or network calls.
const byId = id => document.getElementById(id);
const copy = byId('copy-template');
if (copy) {
  const ticket = byId('ticket');
  const status = byId('copy-status');
  copy.hidden = false;
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(ticket.textContent.trim());
      status.textContent = 'Copied. Paste the template into your change ticket.';
    } catch {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(ticket);
      selection.removeAllRanges();
      selection.addRange(range);
      status.textContent = 'Select Copy on your device, or download the text file.';
    }
  });
}
const list = byId('review-steps');
if (list) {
  const boxes = [...list.querySelectorAll('input[type="checkbox"]')];
  const update = () => {
    const count = boxes.filter(input => input.checked).length;
    byId('checked-count').textContent = count + ' of ' + boxes.length + ' steps completed';
    byId('completion').value = count;
  };
  list.addEventListener('change', update);
  const reset = byId('reset-steps');
  reset.addEventListener('click', () => {
    for (const box of boxes) box.checked = false;
    update();
  });
  byId('step-progress').hidden = false;
  window.addEventListener('pageshow', update);
  update();
}
const printButton = byId('print-guide');
printButton.hidden = false;
printButton.addEventListener('click', () => window.print());
