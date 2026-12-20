// 장소 검색 입력. 홈 지도와 코스 추천의 출발지·도착지가 같이 쓴다.
import { apiFetch } from './api.js';
import { escapeHtml } from './dom.js';

/**
 * @param {object} o
 * @param {HTMLFormElement} o.form  검색 폼 (키보드의 「검색」 키로도 제출된다)
 * @param {boolean} o.serviceAreaOnly 서비스 지역 밖 장소를 고를 수 없게 막는다
 * @param {(place) => void} o.onPick
 */
export function wirePlaceSearch({ form, input, results, serviceAreaOnly, onPick }) {
  let seq = 0;
  const note = (text) => { results.innerHTML = `<div class="place-note">${escapeHtml(text)}</div>`; };
  const clear = () => { seq += 1; results.replaceChildren(); };
  input.addEventListener('input', clear);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const query = input.value.trim();
    if (!query) { input.focus(); return; }
    input.blur(); // 키보드를 내려 결과가 보이게 한다
    const mine = ++seq;
    note('검색하고 있어요');
    try {
      const data = await apiFetch(`/geo/search?query=${encodeURIComponent(query)}`);
      if (mine !== seq) return;
      const items = data.items || data || [];
      if (!items.length) {
        note('찾는 장소가 없어요. 다른 이름으로 검색해보세요.');
        return;
      }
      results.replaceChildren(...items.map((place) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'place-row';
        const name = document.createElement('span');
        name.textContent = place.placeName;
        row.appendChild(name);
        if (!place.inServiceArea) {
          const badge = document.createElement('span');
          badge.className = 'badge badge-danger';
          badge.textContent = '서비스 지역 밖';
          row.appendChild(badge);
          row.disabled = !!serviceAreaOnly;
        }
        row.addEventListener('click', () => {
          clear();
          input.value = place.placeName;
          onPick(place);
        });
        return row;
      }));
    } catch (err) {
      if (mine === seq) results.innerHTML = `<div class="error-banner">${escapeHtml(err.message)}</div>`;
    }
  });
}
