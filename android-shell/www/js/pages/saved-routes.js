import { apiFetch } from '../api.js';
import { escapeHtml } from '../dom.js';
import { requireLoginOrRedirect } from '../auth.js';
import { navigate } from '../router.js';
import state from '../state.js';
import { intensityLabel, durationLabel, kmLabel } from '../format.js';
import { icon } from '../icons.js';
import { toast } from '../ui.js';

export function render(container) {
  if (!requireLoginOrRedirect('saved-routes')) return null;
  load(container);
  return { onShow: () => {
    if (!requireLoginOrRedirect('saved-routes')) return false;
    load(container);
  } };
}

async function load(container) {
  const body = container.querySelector('#sr-body');
  try {
    const data = await apiFetch('/saved-routes?page=0&size=20&sort=latest', { auth: true });
    const items = data.content || [];
    if (!items.length) {
      body.innerHTML = '<div class="empty-state"><h2>저장한 코스가 없어요</h2><p>마음에 드는 추천 코스를 저장해두면 여기서 바로 달릴 수 있어요.</p><button class="btn btn-primary">코스 만들기</button></div>';
      body.querySelector('button').addEventListener('click', () => navigate('route-plan'));
      return;
    }
    body.innerHTML = '';
    items.forEach((r) => {
      const el = document.createElement('button');
      el.className = 'row';
      el.innerHTML = `
        <span class="row-km num">${kmLabel(r.totalDistanceKm)}<small>km</small></span>
        <span class="row-main">
          <span class="row-title">${escapeHtml(r.customName || r.aiTitle)}</span>
          <span class="row-meta"><span>${durationLabel(r.estimatedDurationMin)}</span><span>${escapeHtml(intensityLabel(r.intensityLevel))}</span></span>
        </span>
        ${r.isFavorite ? `<span class="row-star" role="img" aria-label="즐겨찾기">${icon('star')}</span>` : ''}
        ${icon('next')}`;
      el.addEventListener('click', async () => {
        try {
          const full = await apiFetch(`/routes/${r.recommendedRouteId}`);
          state.lastRecommend = full;
          navigate('route-result', { saved: '1' });
        } catch (e) {
          toast('코스를 불러오지 못했어요. ' + e.message);
        }
      });
      body.appendChild(el);
    });
  } catch (e) {
    body.innerHTML = `<div class="error-banner">${escapeHtml(e.message)}</div>`;
  }
}
