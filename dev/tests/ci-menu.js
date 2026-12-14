// Check-in tab (owner 15/12): the rare actions of a line (Extend, Change room, In, Add a person…) are behind "⋯".
// Tests keep clicking the button they mean: this opens the "⋯" of its line first, as a receptionist would.
module.exports = page => {
  const click = page.click.bind(page);
  page.click = async (sel, opts) => {
    if (typeof sel === 'string') {
      await page.evaluate(s => {
        let el = null; try { el = document.querySelector(s); } catch { /* a Playwright-only selector */ }
        const m = el && el.closest('details.cimore');
        if (m && !m.open) m.querySelector('summary').click();
      }, sel).catch(() => {});
    }
    return click(sel, opts);
  };
  return page;
};
