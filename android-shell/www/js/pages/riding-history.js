import { requireLoginOrRedirect } from '../auth.js';
import { listSessions } from '../ride-storage.js';
import { navigate } from '../router.js';
import { durationLabel, kmLabel } from '../format.js';

// 라이딩 기록은 서버에 없다 — 전부 이 기기의 localStorage에서만 읽는다
// (docs/shared/0918/LOCATION_PRIVACY_ARCHITECTURE.md). 앱 삭제·기기 변경 시 사라진다.
export function render(container) {
  if (!requireLoginOrRedirect('riding-history')) return;
  load(container);
}

function load(container) {
  const body = container.querySelector('#rh-body');
  const items = listSessions();
  if (!items.length) {
    body.innerHTML = '<div class="empty-state"><h2>아직 달린 기록이 없어요</h2><p>라이딩을 끝내면 거리와 속도가 여기에 남아요.</p><button class="btn btn-primary">라이딩 하러 가기</button></div>';
    body.querySelector('button').addEventListener('click', () => navigate('riding'));
    return;
  }
  body.innerHTML = '';
  items.forEach((s) => {
    const el = document.createElement('div');
    el.className = 'row';
    const day = new Date(s.startedAt).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' });
    const time = new Date(s.startedAt).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
    el.innerHTML = `
      <span class="row-km num">${kmLabel(s.distanceKm)}<small>km</small></span>
      <span class="row-main">
        <span class="row-title">${day} ${time}</span>
        <span class="row-meta"><span>${durationLabel((s.endedAt - s.startedAt) / 60000)}</span><span>평균 ${s.avgSpeedKmh}km/h</span></span>
      </span>`;
    body.appendChild(el);
  });
}
