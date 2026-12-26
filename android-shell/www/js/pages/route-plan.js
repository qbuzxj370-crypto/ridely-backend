import { apiFetch, newIdempotencyKey } from '../api.js';
import { escapeHtml } from '../dom.js';
import { navigate } from '../router.js';
import { isLoggedIn } from '../auth.js';
import { createPriorityBar } from '../priority-bar.js';
import { wirePlaceSearch } from '../place-search.js';
import state from '../state.js';

// 직전에 실패한 요청의 { key, bodyJson } 스냅샷. FRONTEND_GUIDE.md 규칙: "실패해서 재시도할
// 때만" 같은 Idempotency-Key를 재사용해야 한다 — 새로 추천받기나 입력을 바꾼 뒤의 제출은
// 새 키를 써야 한다. 그래서 body가 직전 실패 시도와 완전히 같을 때만 키를 재사용한다.
let lastFailedRequest = null;

// "현재 위치" GPS 버튼은 없앴다 — 서버로 보내는 좌표는 항상 사용자가 검색해서 고른 장소여야
// 한다(docs/shared/0918/LOCATION_PRIVACY_ARCHITECTURE.md). 기기 GPS로 받은 좌표를 그대로
// startLat/startLng에 실으면 그게 곧 "서버가 사용자의 실제 위치를 받는 것"이 되어버린다.
export function render(container, params) {
  lastFailedRequest = null;
  const input = state.planInput || {};
  // 홈에서 거리를 골라 들어오면 새로 짜는 것이고, 거리가 없으면 결과 화면에서 되돌아온 것이다.
  const km = params.get('km') || input.km || 10;
  if (params.get('km')) {
    state.selectedStart = null;
    state.selectedEnd = null;
  }

  wireStop(container, 'start');
  wireStop(container, 'end');
  wireDistance(container, km);

  let touched = false; // 설정을 불러오는 사이에 사용자가 만진 값은 덮어쓰지 않는다
  const bar = createPriorityBar(container.querySelector('#rp-priority'), () => { touched = true; });
  if (input.priority) {
    bar.set(...input.priority);
    touched = true;
  }
  if (input.avoid != null) container.querySelector('#rp-avoid').checked = input.avoid;

  container.querySelector('#rp-submit').addEventListener('click', () => submit(container, bar));
  applySettings(container, bar, () => touched);
}

/**
 * 로그인했으면 마이페이지 기본값을 채운다. 둘의 처리가 다르다.
 * - 비율: 백엔드가 요청값을 그대로 쓰므로 기본값으로 시작하되 이번 코스만 바꿀 수 있다.
 * - 사고다발지 회피: 백엔드가 헤더를 무시하고 마이페이지 설정만 따른다(RouteController.java 주석).
 *   여기서 바꿔도 반영되지 않으므로 잠그고 바꿀 곳을 알려준다.
 */
async function applySettings(container, bar, isTouched) {
  if (!isLoggedIn()) return;
  const avoid = container.querySelector('#rp-avoid');
  const hint = container.querySelector('#rp-avoid-hint');
  avoid.disabled = true;
  hint.textContent = '마이페이지에서 바꿀 수 있어요';
  try {
    const settings = await apiFetch('/users/me/settings', { auth: true });
    avoid.checked = !!settings.avoidDangerZones;
    if (!isTouched()) bar.set(settings.defaultPriorityConvenience, settings.defaultPriorityExercise);
  } catch (e) {
    hint.textContent = '설정을 불러오지 못했어요. 저장된 설정대로 적용돼요.';
  }
}

function wireStop(container, which) {
  const key = which === 'start' ? 'selectedStart' : 'selectedEnd';
  const form = container.querySelector(`#rp-${which}-form`);
  const input = container.querySelector(`#rp-${which}-query`);
  const draw = () => form.classList.toggle('picked', !!state[key]);

  if (state[key]) input.value = state[key].placeName;
  draw();
  // 글자를 고치면 선택을 푼다 — 화면에 보이는 이름과 실제로 보내는 좌표가 어긋나지 않게
  const errorBox = container.querySelector('#rp-error');
  input.addEventListener('input', () => { state[key] = null; errorBox.replaceChildren(); draw(); });
  wirePlaceSearch({
    form,
    input,
    results: container.querySelector(`#rp-${which}-results`),
    serviceAreaOnly: true,
    onPick: (place) => {
      state[key] = { lat: place.lat, lng: place.lng, placeName: place.placeName };
      draw();
    },
  });
}

function wireDistance(container, km) {
  const input = container.querySelector('#rp-distance');
  const range = container.querySelector('#rp-km-range');
  // 숫자 길이만큼만 자리를 차지해야 「20km」가 가운데 온다
  const fit = () => { input.style.width = `${Math.max(1, input.value.length) + 0.15}ch`; };
  const set = (value) => {
    input.value = Math.max(1, Math.min(100, value));
    range.value = input.value;
    fit();
  };
  range.addEventListener('input', () => { input.value = range.value; fit(); });
  input.addEventListener('input', () => { range.value = input.value || 1; fit(); });
  set(Number(km) || 10);
  container.querySelector('#rp-km-minus').addEventListener('click', () => set((parseFloat(input.value) || 1) - 1));
  container.querySelector('#rp-km-plus').addEventListener('click', () => set((parseFloat(input.value) || 0) + 1));
}

async function submit(container, bar) {
  const submitBtn = container.querySelector('#rp-submit');
  // 연타 방지 — 이 요청은 LLM을 불러 20초 넘게 걸리기도 한다. 버튼을 여기서 바로 잠그지 않으면
  // 응답을 기다리는 동안 여러 번 눌러 같은 요청이 겹쳐 나가고, 서버 스레드가 붙잡힌 채
  // 뒤섞여 타임아웃·연결 오류로 보인다 (실기기에서 실제로 3초에 13번 나간 걸 확인했다).
  if (submitBtn.disabled) return;
  submitBtn.disabled = true;

  const errorBox = container.querySelector('#rp-error');
  errorBox.innerHTML = '';
  const reject = (message) => {
    submitBtn.disabled = false;
    errorBox.innerHTML = `<div class="error-banner">${escapeHtml(message)}</div>`;
    errorBox.scrollIntoView({ block: 'center' });
  };

  if (!state.selectedStart) {
    reject('출발지를 검색해서 목록에서 골라주세요');
    return;
  }
  // 도착지를 적기만 하고 고르지 않으면 조용히 순환 코스가 된다 — 의도와 다르므로 막는다
  if (!state.selectedEnd && container.querySelector('#rp-end-query').value.trim()) {
    reject('도착지를 검색해서 목록에서 고르거나, 비워주세요');
    return;
  }
  const targetDistanceKm = parseFloat(container.querySelector('#rp-distance').value);
  if (!(targetDistanceKm >= 1 && targetDistanceKm <= 100)) {
    reject('목표 거리는 1~100km로 정해주세요');
    return;
  }
  const [conv, ex, sc] = bar.get();

  const body = {
    startLat: state.selectedStart.lat,
    startLng: state.selectedStart.lng,
    targetDistanceKm,
    priorityConvenience: conv,
    priorityExercise: ex,
    priorityScenery: sc,
  };
  if (state.selectedEnd) {
    body.endLat = state.selectedEnd.lat;
    body.endLng = state.selectedEnd.lng;
  }

  // 회원은 백엔드가 이 헤더를 무시하고 마이페이지 설정을 쓴다 — 굳이 보내서 착각을 남기지 않는다.
  const avoid = container.querySelector('#rp-avoid').checked;
  const headers = !isLoggedIn() && avoid ? { 'X-Ridely-Avoid-Danger-Zones': 'true' } : {};

  state.planInput = { km: targetDistanceKm, priority: [conv, ex], avoid };
  const loading = container.querySelector('#rp-loading');
  loading.hidden = false;

  // 직전 실패 시도랑 요청 내용이 완전히 같으면(=같은 입력으로 재시도) 그 키를 재사용하고,
  // 아니면(첫 시도 또는 입력을 바꿈) 새 키를 만든다.
  const bodyJson = JSON.stringify(body);
  const idempotencyKey =
    lastFailedRequest && lastFailedRequest.bodyJson === bodyJson
      ? lastFailedRequest.key
      : newIdempotencyKey();

  try {
    const data = await apiFetch('/routes/recommend', {
      method: 'POST',
      auth: true,
      body,
      headers,
      idempotencyKey,
    });
    lastFailedRequest = null; // 성공했으니 다음 클릭(다시 추천받기 등)은 완전히 새 요청으로 취급
    state.lastRecommend = data;
    navigate('route-result');
  } catch (e) {
    lastFailedRequest = { key: idempotencyKey, bodyJson };
    loading.hidden = true;
    reject(e.message);
  }
}
