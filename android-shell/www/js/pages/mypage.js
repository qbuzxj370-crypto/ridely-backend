import { apiFetch } from '../api.js';
import { escapeHtml } from '../dom.js';
import { requireLoginOrRedirect, logout } from '../auth.js';
import { navigate } from '../router.js';
import { getSummary } from '../ride-storage.js';
import { createPriorityBar } from '../priority-bar.js';
import { kmLabel } from '../format.js';
import { toast } from '../ui.js';

export function render(container) {
  if (!requireLoginOrRedirect('mypage')) return null;
  const bar = createPriorityBar(container.querySelector('#mp-priority'));
  loadSummary(container);
  loadSettings(container, bar);

  container.querySelector('#mp-history').addEventListener('click', () => navigate('riding-history'));
  container.querySelector('#mp-save-settings').addEventListener('click', () => saveSettings(container, bar));
  container.querySelector('#mp-logout').addEventListener('click', async () => {
    await logout();
    navigate('home');
  });
  return { onShow: () => {
    if (!requireLoginOrRedirect('mypage')) return false;
    loadSummary(container);
    loadSettings(container, bar);
  } };
}

// 서버 GET /riding-sessions/summary 대신 로컬 기록을 직접 합산한다
// (docs/shared/0918/LOCATION_PRIVACY_ARCHITECTURE.md) — 라이딩 기록 자체가 서버에 없다.
function loadSummary(container) {
  const el = container.querySelector('#mp-summary');
  const s = getSummary();
  el.innerHTML = `
    <div>지금까지 달린 거리</div>
    <div class="total-km"><span class="num">${kmLabel(s.totalDistanceKm)}</span>km</div>
    <dl>
      <div><dt>라이딩</dt><dd>${s.totalRideCount}회</dd></div>
      <div><dt>평균 속도</dt><dd>${s.avgSpeedKmh != null ? `${s.avgSpeedKmh}km/h` : '-'}</dd></div>
    </dl>`;
}

async function loadSettings(container, bar) {
  try {
    const settings = await apiFetch('/users/me/settings', { auth: true });
    bar.set(settings.defaultPriorityConvenience, settings.defaultPriorityExercise);
    container.querySelector('#mp-avoid').checked = !!settings.avoidDangerZones;
  } catch (e) {
    container.querySelector('#mp-settings-error').innerHTML = `<div class="error-banner">${escapeHtml(e.message)}</div>`;
  }
}

async function saveSettings(container, bar) {
  const errorBox = container.querySelector('#mp-settings-error');
  errorBox.innerHTML = '';
  const [conv, ex, sc] = bar.get();
  try {
    await apiFetch('/users/me/settings', {
      method: 'PATCH',
      auth: true,
      body: {
        defaultPriorityConvenience: conv,
        defaultPriorityExercise: ex,
        defaultPriorityScenery: sc,
        avoidDangerZones: container.querySelector('#mp-avoid').checked,
      },
    });
    toast('기본값을 저장했어요');
  } catch (e) {
    errorBox.innerHTML = `<div class="error-banner">${escapeHtml(e.message)}</div>`;
  }
}
