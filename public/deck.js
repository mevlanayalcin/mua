const names = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
for (const chart of document.querySelectorAll('.months')) {
  const values = chart.dataset.values.split(' ').map(Number);
  chart.append(...values.map((value, month) => {
    const column = document.createElement('div');
    column.innerHTML = `<b>${value}</b><i style="height:${(value / 195) * 68}%"></i><span>${names[month]}</span>`;
    return column;
  }));
}
addEventListener('keydown', (e) => {
  const step = { ArrowRight: 1, ArrowDown: 1, PageDown: 1, ' ': 1, ArrowLeft: -1, ArrowUp: -1, PageUp: -1 }[e.key];
  if (!step) return;
  e.preventDefault();
  scrollTo({ top: (Math.round(scrollY / innerHeight) + step) * innerHeight, behavior: 'smooth' });
});
