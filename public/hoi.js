const $ = (id) => document.getElementById(id);
const form = $('ask');
const error = $('ask-error');
const questions = [...form.querySelectorAll('fieldset')];

async function api(body) {
  const res = await fetch('/api/answers', body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error), { status: res.status });
  return data;
}

function fail(message, target) {
  error.textContent = message;
  error.hidden = false;
  (target || error).scrollIntoView({ block: 'center' });
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const data = new FormData(form);
  const skipped = questions.find((q) => !data.get(q.dataset.q));
  if (skipped) return fail(`Bạn chưa trả lời câu ${questions.indexOf(skipped) + 1}.`, skipped);
  const button = form.querySelector('button');
  button.disabled = true;
  try {
    await api({ ...Object.fromEntries(questions.map((q) => [q.dataset.q, data.get(q.dataset.q)])), proxy: data.has('proxy') });
    form.hidden = true;
    $('thanks').hidden = false;
    $('thanks').querySelector('h2').focus();
  } catch (err) {
    if (err.status === 410) api().then(showResults);
    else fail(err.status === 429 ? 'Mạng này đã gửi quá nhiều lần. Bạn thử lại sau một giờ nhé.' : 'Chưa gửi được. Bạn thử lại sau một lát nhé.');
  }
  button.disabled = false;
});

$('again').addEventListener('click', () => {
  form.reset();
  form.elements.proxy.checked = true;
  error.hidden = true;
  $('thanks').hidden = true;
  form.hidden = false;
  form.scrollIntoView();
});

// After the closing day the page shows the counts instead of the questions.
function showResults({ total, own, proxy }) {
  form.hidden = true;
  $('results').hidden = false;
  $('results-total').textContent = `Có ${total} câu trả lời: ${own.total} người tự trả lời, ${proxy.total} câu được trả lời thay.`;
  $('results-tables').replaceChildren(...questions.map((q) => {
    const table = document.createElement('table');
    const row = (cells, tag = 'td') => {
      const tr = table.insertRow();
      cells.forEach((text, i) => { const cell = document.createElement(i ? tag : 'th'); cell.textContent = text; tr.append(cell); });
    };
    row([q.querySelector('legend').lastChild.textContent, 'Tự trả lời', 'Trả lời thay'], 'th');
    for (const input of q.querySelectorAll('input')) row([input.parentNode.textContent, own[q.dataset.q][input.value], proxy[q.dataset.q][input.value]]);
    return table;
  }));
}

api().then((summary) => { if (!summary.open) showResults(summary); }).catch(() => {});
