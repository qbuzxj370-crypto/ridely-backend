import { apiFetch } from '../api.js';
import { escapeHtml } from '../dom.js';
import { requireLoginOrRedirect } from '../auth.js';
import { navigate } from '../router.js';
import state from '../state.js';
import { createMap, drawPolyline, drawDangerZonePolygon, fitBounds, addMeMarker } from '../map.js';
import { newSessionId, saveCompletedSession } from '../ride-storage.js';
import { haversineM, describeGeoError } from '../geo.js';
import { intensityLabel, durationLabel, kmLabel } from '../format.js';
import { icon } from '../icons.js';
import { isTourWaypoint } from '../poi-types.js';
import { toast, confirmDialog } from '../ui.js';

// 여의도한강공원 — 추천 코스도 없고 GPS 첫 위치도 아직 없을 때 지도 초기 중심
const FALLBACK_CENTER = { lat: 37.5265, lng: 126.9339 };

const SAMPLE_INTERVAL_MS = 10000; // 10초 또는 50m 중 먼저 오는 것 — 지도에 그릴 궤적(track, 로컬 전용) 샘플링
const SAMPLE_MIN_DISTANCE_M = 50;
const DANGER_ALERT_DISTANCE_M = 200; // ridely.route.danger-zone-alert-distance-m 기본값과 동일

// 코스에 든 관광지에 이 거리 안으로 들어오면 한 번 알려준다. 사고다발지 경고와 값은 같지만
// 안전 경고와 따로 조정할 수 있게 상수를 나눴다.
const TOUR_ALERT_DISTANCE_M = 200;
// 관광 안내는 안전과 무관한 참고 정보라, 지나친 뒤에도 화면에 남아 있으면 오히려 틀린 정보가
// 된다. 잠깐 보여주고 스스로 치운다(사고다발지 경고는 범위를 벗어날 때까지 남는다).
const TOUR_ALERT_VISIBLE_MS = 10000;

// GPS 정확도가 이보다 나쁜(숫자가 큰) 갱신은 이동거리 계산에서 뺀다.
// 실측(2026-09-17 지쿠터 테스트)에서 정확도 필터·중복 누적 버그 때문에 평균속도가 터무니없이 튀었다.
const MAX_ACCEPTABLE_ACCURACY_M = 30;

// 한 번의 GPS 갱신 사이에 이 속도를 넘는 이동은 실제 주행이 아니라 GPS 튐으로 본다.
// 지쿠터 법정 최고속도가 25km/h라 여유를 크게 둬도 45면 충분하다.
const MAX_PLAUSIBLE_KMH = 45;

// 진행 중인 라이딩을 로컬에 계속 저장해둔다. 화면이 꺼지거나 앱이 백그라운드로 밀려나면
// 안드로이드가 프로세스를 죽일 수 있는데, 그러면 메모리에만 있던 기록이 통째로 날아간다
// (실측 2026-09-17: 지쿠터 테스트 중 실제로 겪었다). 이 키에 매 GPS 갱신마다 저장해두면
// 앱이 다시 켜졌을 때 render()가 이어서 추적을 재개할 수 있다.
const STORAGE_KEY = 'ridely.riding.active_session';

function callNative(action, ...args) {
  return new Promise((resolve) => {
    const plugin = window.cordova && window.cordova.plugins && window.cordova.plugins.ridelyRideLifecycle;
    const fallback = action === 'consumePendingForceEnd' ? 0 : null;
    if (!plugin || typeof plugin[action] !== 'function') {
      resolve(fallback);
      return;
    }
    plugin[action](...args, resolve, () => resolve(fallback));
  });
}

export function render(container) {
  if (!requireLoginOrRedirect('riding')) return null;

  let watchId = null;
  let timerId = null;
  let isVisible = true;
  let startedAt = null;
  let lastSample = null; // 로컬 궤적(track) 샘플링 기준점 (10초/50m) — 서버로는 전송되지 않는다
  let lastFix = null;    // 이동거리 누적 기준점 — 매 GPS 갱신마다 갱신, 샘플링과 무관
  let track = []; // [lng, lat]
  let distanceM = 0;
  let isPaused = false;
  let suspendedByBackground = false;
  let instantSpeedKmh = 0;
  let sessionId = null;
  let alertedZones = new Set();
  // 이미 안내한 관광지 번호(waypoint id). 사고다발지와 별도로 센다 — alertedZones.size가
  // 라이딩 기록의 alertReceivedCount(안전 경고 횟수)로 저장되므로 섞으면 통계가 오염된다.
  let alertedTours = new Set();
  let shownZone = null; // 지금 경고를 띄운 사고다발지 번호
  let tourAlertTimerId = null;
  let dangerZones = (state.lastRecommend && state.lastRecommend.passingDangerZones) || [];

  let map = null;
  let liveMarker = null;
  let traveledPolyline = null;
  let traveledPath = []; // kakao.maps.LatLng[] — 지금까지 실제로 달린 경로(빵부스러기)

  const idleBox = container.querySelector('#riding-idle');
  const activeBox = container.querySelector('#riding-active');
  const distanceEl = container.querySelector('#riding-distance');
  const elapsedEl = container.querySelector('#riding-elapsed');
  const speedEl = container.querySelector('#riding-speed');
  const instantSpeedEl = container.querySelector('#riding-instant-speed');
  const alertEl = container.querySelector('#riding-alert');
  const idleNoticeEl = container.querySelector('#riding-idle-notice');
  const pauseNoticeEl = container.querySelector('#riding-pause-notice');
  // 사고다발지 근접 경고 전용 슬롯. alertEl과 같이 쓰면 이어서 추적 안내·GPS 에러·종료 실패
  // 같은 일반 메시지가 뒤이어 뜰 때 안전 경고가 그대로 덮여서 사라졌다 — 안전 관련이라 분리한다.
  const dangerAlertEl = container.querySelector('#riding-danger-alert');
  // 관광지 근접 안내 전용 슬롯. dangerAlertEl과 같이 쓰면 뒤에 오는 메시지가 앞의 것을 덮는데,
  // 관광 안내가 안전 경고를 지우는 순서가 나온다 — 슬롯을 나눈 이유가 그것이다.
  const tourAlertEl = container.querySelector('#riding-tour-alert');
  const startBtn = container.querySelector('#riding-start');
  const savedListEl = container.querySelector('#riding-saved-list');
  const endBtn = container.querySelector('#riding-end');
  const pauseBtn = container.querySelector('#riding-pause');

  let savedItems = [];
  let savedError = null;
  let freeRide = !state.lastRecommend;
  let seenRoute = state.lastRecommend; // 다른 화면에서 코스를 바꿔 왔는지 보는 기준

  startBtn.addEventListener('click', () => {
    if (freeRide) {
      // dangerZones도 같이 비워야 한다 — 안 비우면 무관한 이전 코스의 사고다발지가 지도에
      // 계속 그려지고 근접 알림도 그 기준으로 떴다.
      state.lastRecommend = null;
      seenRoute = null;
      dangerZones = [];
    }
    startRiding();
  });
  container.querySelector('#riding-history-btn').addEventListener('click', () => navigate('riding-history'));
  endBtn.addEventListener('click', endRiding);
  pauseBtn.addEventListener('click', () => {
    if (isPaused) resumeFromPause();
    else pauseRiding();
  });
  document.addEventListener('pause', onAppPause, false);
  document.addEventListener('resume', onAppResume, false);

  renderCourses();
  loadSavedRoutes();
  resumeInterruptedSession();

  async function loadSavedRoutes() {
    try {
      const data = await apiFetch('/saved-routes?page=0&size=20&sort=latest', { auth: true });
      savedItems = data.content || [];
      savedError = null;
    } catch (e) {
      savedError = e.message;
    }
    renderCourses();
  }

  /** 자유 주행 + (방금 추천받은 코스) + 저장한 코스 중 하나를 고르는 목록 */
  function renderCourses() {
    const current = state.lastRecommend;
    const currentId = current ? current.recommendedRouteId : null;
    const rows = savedItems.map((r) => ({
      id: r.recommendedRouteId, title: r.customName || r.aiTitle, km: r.totalDistanceKm,
      min: r.estimatedDurationMin, level: r.intensityLevel,
    }));
    // 추천 결과에서 바로 넘어왔으면 아직 저장 목록에 없다
    if (current && !rows.some((r) => r.id === currentId)) {
      rows.unshift({
        id: currentId, title: current.aiTitle || '추천받은 코스', km: current.totalDistanceKm,
        min: current.estimatedDurationMin, level: current.intensityLevel,
      });
    }
    rows.push({ id: null, title: '자유 주행' });

    savedListEl.replaceChildren(...rows.map((r) => {
      const row = document.createElement('label');
      row.className = 'row course-row';
      const km = r.id == null ? '' : `<span class="row-km num">${kmLabel(r.km)}<small>km</small></span>`;
      const meta = r.id == null ? '<span>정해진 코스 없이 기록만 남겨요</span>'
        : `<span>${durationLabel(r.min)}</span><span>${escapeHtml(intensityLabel(r.level))}</span>`;
      row.innerHTML = `<input type="radio" name="riding-course"><span class="course-mark"></span>
        <span class="row-main"><span class="row-title">${escapeHtml(r.title)}</span><span class="row-meta">${meta}</span></span>${km}`;
      const input = row.querySelector('input');
      input.checked = r.id == null ? freeRide : !freeRide && r.id === currentId;
      input.addEventListener('change', () => (r.id == null ? selectFreeRide() : selectCourse(r.id)));
      return row;
    }));
    if (savedError) {
      const error = document.createElement('div');
      error.className = 'error-banner';
      error.textContent = `저장한 코스를 불러오지 못했어요. ${savedError}`;
      savedListEl.prepend(error);
    }
    startBtn.textContent = freeRide ? '자유 주행 시작' : '이 코스로 출발';
  }

  let selectSeq = 0;
  function selectFreeRide() {
    selectSeq += 1;
    freeRide = true;
    startBtn.disabled = false;
    renderCourses();
  }

  async function selectCourse(recommendedRouteId) {
    const seq = ++selectSeq;
    if (state.lastRecommend && state.lastRecommend.recommendedRouteId === recommendedRouteId) {
      freeRide = false;
      startBtn.disabled = false;
      renderCourses();
      return;
    }
    // 코스를 받기 전에 출발하면 이전에 고른 코스로 시작된다 — 받을 때까지 잠근다
    startBtn.disabled = true;
    startBtn.textContent = '코스를 불러오는 중';
    try {
      const route = await apiFetch(`/routes/${recommendedRouteId}`);
      if (seq !== selectSeq) return;
      state.lastRecommend = route;
      seenRoute = route;
      dangerZones = route.passingDangerZones || [];
      freeRide = false;
    } catch (e) {
      if (seq !== selectSeq) return;
      toast(`코스를 불러오지 못했어요. ${e.message}`);
    }
    startBtn.disabled = false;
    renderCourses();
  }

  /** 주행 중엔 지도와 계기판만 남긴다. 상단 바·탭바 숨김은 base.css의 body[data-ride]가 맡는다 */
  function setRideMode(mode) {
    if (mode) document.body.dataset.ride = mode;
    else delete document.body.dataset.ride;
    idleBox.hidden = !!mode;
    activeBox.hidden = !mode;
  }

  async function startRiding() {
    // 라이딩 세션은 서버에 만들지 않는다 — GPS로 계산되는 모든 것(궤적·거리·속도)이 서버에
    // 닿는 순간이 없어야 한다(docs/shared/0918/LOCATION_PRIVACY_ARCHITECTURE.md). sessionId도
    // 서버 발급이 아니라 클라이언트에서 생성한다.
    sessionId = newSessionId();

    startedAt = Date.now();
    track = [];
    distanceM = 0;
    isPaused = false;
    instantSpeedKmh = 0;
    lastSample = null;
    lastFix = null;
    alertedZones = new Set();
    alertedTours = new Set();
    traveledPath = [];

    setRideMode('active');
    distanceEl.textContent = '0.00';
    instantSpeedEl.textContent = '0.0';
    speedEl.textContent = '0.0';
    elapsedEl.textContent = '00:00';
    setPauseButtonState(false);
    alertEl.innerHTML = '';
    clearDangerAlert();
    clearTourAlert();

    await initMap();
    if (isVisible && startedAt != null) beginTracking();
    saveProgress();
    if (isVisible && startedAt != null) callNative('setActive', true);
  }

  /**
   * 화면이 꺼졌다 켜지는 사이 안드로이드가 앱 프로세스를 죽였다가 다시 실행한 경우를 감지해
   * 진행 중이던 라이딩을 이어서 추적한다. 배터리 최적화·백그라운드 제한 때문에 실제로 겪었다.
   */
  async function resumeInterruptedSession() {
    let saved;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      saved = JSON.parse(raw);
    } catch (e) {
      return;
    }

    const wasForceEnded = !!(await callNative('consumePendingForceEnd'));
    if (wasForceEnded && !saved.isPaused) {
      const payload = finalizeSavedSession(saved);
      idleNoticeEl.innerHTML = `<div class="info-banner">이전 라이딩이 앱 종료로 자동 종료되었어요 (${payload.distanceKm.toFixed(2)}km).</div>`;
      return;
    }

    sessionId = saved.sessionId;
    startedAt = saved.startedAt;
    distanceM = saved.distanceM || 0;
    track = saved.track || [];
    alertedZones = new Set(saved.alertedZones || []);
    // 재개된 세션에서 이미 안내한 관광지를 또 알리지 않는다(예전에 저장된 진행 기록엔 이 필드가 없다)
    alertedTours = new Set(saved.alertedTours || []);
    isPaused = !!saved.isPaused;
    lastSample = track.length
      ? { lat: track[track.length - 1][1], lng: track[track.length - 1][0], time: Date.now() }
      : null;
    lastFix = lastSample ? { lat: lastSample.lat, lng: lastSample.lng, time: Date.now() } : null;

    if (saved.recommendedRouteId && (!state.lastRecommend || state.lastRecommend.recommendedRouteId !== saved.recommendedRouteId)) {
      try {
        state.lastRecommend = await apiFetch(`/routes/${saved.recommendedRouteId}`);
        dangerZones = state.lastRecommend.passingDangerZones || [];
      } catch (e) { /* 지도에 계획 경로만 다시 못 그릴 뿐, 추적 재개는 계속 진행한다 */ }
    }

    setRideMode(isPaused ? 'paused' : 'active');
    alertEl.innerHTML = isPaused
      ? '' // 일시중지 안내(pauseNoticeEl)가 따로 뜬다
      : '<div class="info-banner">중단됐던 라이딩을 이어서 기록해요</div>';
    setTimeout(() => { alertEl.innerHTML = ''; }, 6000); // 지도를 계속 가리지 않게
    distanceEl.textContent = (distanceM / 1000).toFixed(2);

    await initMap();
    traveledPath = track.map(([lng, lat]) => new kakao.maps.LatLng(lat, lng));
    if (traveledPolyline) traveledPolyline.setPath(traveledPath);

    if (isPaused) {
      setPauseButtonState(true);
    } else {
      if (isVisible && startedAt != null) {
        beginTracking();
        callNative('setActive', true);
      }
    }
  }

  function beginTracking() {
    if (watchId != null || startedAt == null) return;
    timerId = setInterval(updateElapsed, 1000);
    watchId = navigator.geolocation.watchPosition(onPosition, onPositionError, {
      enableHighAccuracy: true,
      maximumAge: 2000,
      timeout: 15000,
    });
  }

  function saveProgress() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        sessionId,
        startedAt,
        distanceM,
        track,
        alertedZones: Array.from(alertedZones),
        alertedTours: Array.from(alertedTours),
        recommendedRouteId: state.lastRecommend ? state.lastRecommend.recommendedRouteId : null,
        lastUpdatedAt: Date.now(),
        isPaused,
      }));
    } catch (e) { /* localStorage 꽉 찼거나 비활성화면 무시 — 추적 자체는 막지 않는다 */ }
  }

  function clearProgress() {
    try { localStorage.removeItem(STORAGE_KEY); } catch (e) { /* 무시 */ }
  }

  /**
   * 지도를 띄운다 — 내비게이션처럼 계획한 경로·사고다발지·내 실시간 위치를 한 화면에 보여준다.
   * 추천 코스가 있으면 그 경로선을 그리고, 없으면(자유 주행) 빈 지도에서 시작해 GPS로 채운다.
   */
  async function initMap() {
    const route = state.lastRecommend;
    let center = FALLBACK_CENTER;
    let routeCoords = null;

    if (track.length) {
      // 이어서 추적하는 경우 지금까지 온 위치를 중심으로 잡는다
      center = { lat: track[track.length - 1][1], lng: track[track.length - 1][0] };
    }

    if (route && route.routeGeoJson) {
      try {
        const geo = JSON.parse(route.routeGeoJson);
        routeCoords = geo.coordinates;
        if (!track.length) {
          const [firstLng, firstLat] = routeCoords[0];
          center = { lat: firstLat, lng: firstLng };
        }
      } catch (e) {
        console.error('riding route geoJson parse failed', e);
      }
    }

    try {
      map = await createMap('riding-map', { ...center, level: 5 });
    } catch (e) {
      console.error('riding map load failed', e);
      map = null;
      return;
    }

    if (routeCoords) {
      drawPolyline(map, routeCoords); // 계획한 경로 (초록)
      fitBounds(map, routeCoords.map(([lng, lat]) => [lat, lng]));
    }

    dangerZones.forEach((zone) => {
      if (!zone.polygonGeoJson) return;
      try {
        const polyGeo = JSON.parse(zone.polygonGeoJson);
        const ring = (polyGeo.coordinates && polyGeo.coordinates[0]) || [];
        if (ring.length) drawDangerZonePolygon(map, ring);
      } catch (e) { /* 폴리곤 파싱 실패는 표시만 건너뛴다 */ }
    });

    // 지금까지 달린 경로 — 계획 경로와 구분되게 강조색(오렌지)으로, GPS 업데이트마다 setPath로 늘린다
    traveledPolyline = new kakao.maps.Polyline({
      path: traveledPath,
      strokeWeight: 6,
      strokeColor: '#FF7A45',
      strokeOpacity: 0.9,
      strokeStyle: 'solid',
    });
    traveledPolyline.setMap(map);
  }

  function onPosition(pos) {
    const { latitude, longitude, accuracy } = pos.coords;
    if (alertEl.querySelector('[data-geo-error]')) alertEl.replaceChildren(); // 신호가 돌아왔다
    const now = Date.now();

    // 정확도가 나쁜 갱신(도심 협곡, 실내 근처 등)은 이동거리 계산에서 뺀다 — 그대로 두면
    // 오차 자체가 이동거리로 잡힌다. 위치 표시·위험구역 판정에는 그대로 쓴다.
    const accuracyOk = accuracy == null || accuracy <= MAX_ACCEPTABLE_ACCURACY_M;

    if (accuracyOk && lastFix) {
      const deltaM = haversineM(lastFix.lat, lastFix.lng, latitude, longitude);
      const deltaSec = (now - lastFix.time) / 1000;
      const impliedKmh = deltaSec > 0 ? (deltaM / deltaSec) * 3.6 : 0;

      // 순간 속도가 지쿠터로 물리적으로 불가능하면 GPS가 튄 것으로 보고 이번 이동은 버린다.
      // ⚠️ 예전 버전은 "10초/50m 샘플링용 마지막 지점"을 기준으로 매 GPS 갱신마다 거리를
      // 다시 더해서, 같은 구간이 여러 번 중복으로 누적됐다(실측: 지쿠터 테스트에서 평균속도가
      // 터무니없이 높게 나온 원인). 기준점을 매 갱신마다 갱신되는 lastFix로 분리해서 고쳤다.
      if (impliedKmh <= MAX_PLAUSIBLE_KMH) {
        distanceM += deltaM;
        instantSpeedKmh = impliedKmh;
      }
    }

    if (accuracyOk) {
      lastFix = { lat: latitude, lng: longitude, time: now };
    }

    const shouldSample =
      !lastSample ||
      now - lastSample.time >= SAMPLE_INTERVAL_MS ||
      haversineM(lastSample.lat, lastSample.lng, latitude, longitude) >= SAMPLE_MIN_DISTANCE_M;
    if (shouldSample) {
      track.push([longitude, latitude]);
      lastSample = { lat: latitude, lng: longitude, time: now };
    }

    checkDangerZones(latitude, longitude);
    checkTourProximity(latitude, longitude);
    updateLivePosition(latitude, longitude);
    distanceEl.textContent = (distanceM / 1000).toFixed(2);
    instantSpeedEl.textContent = instantSpeedKmh.toFixed(1);
    saveProgress();
  }

  /**
   * 네비게이션처럼 지도 위 내 위치를 옮기고 지도를 따라오게 한다.
   * 지금까지 달린 경로선도 매번 늘려 그린다 — GPS 업데이트마다 부르므로 잦다.
   */
  function updateLivePosition(lat, lng) {
    if (!map) return; // 지도 로드 실패했으면(카카오 SDK 문제 등) 위치 추적만 계속한다
    const point = new kakao.maps.LatLng(lat, lng);

    if (!liveMarker) {
      liveMarker = addMeMarker(map, lat, lng);
    } else {
      liveMarker.setPosition(point);
    }

    traveledPath.push(point);
    if (traveledPolyline) traveledPolyline.setPath(traveledPath);

    map.setCenter(point); // 따라가기 — 사용자가 지도를 직접 움직이면 다음 업데이트에 다시 튕겨간다(단순화)
  }

  /**
   * 가장 가까운 사고다발지 하나를 화면 맨 위에 띄운다. 크게 보이는 경고라서 지나친 뒤에도 남거나
   * 거리가 멈춰 있으면 틀린 정보가 된다 — 거리를 계속 고치고 범위를 벗어나면 치운다.
   * alertedZones는 기록의 경고 횟수(alertReceivedCount)라 구역마다 한 번만 센다.
   */
  function checkDangerZones(lat, lng) {
    let nearest = null;
    dangerZones.forEach((zone, idx) => {
      if (zone.lat == null || zone.lng == null) return;
      const d = haversineM(lat, lng, zone.lat, zone.lng);
      if (d > DANGER_ALERT_DISTANCE_M) return;
      alertedZones.add(idx);
      if (!nearest || d < nearest.d) nearest = { idx, d, zone };
    });
    if (!nearest) {
      clearDangerAlert();
      return;
    }
    if (shownZone !== nearest.idx) {
      shownZone = nearest.idx;
      dangerAlertEl.innerHTML = `<div class="ride-danger">${icon('alert')}<div><strong>사고다발지 근처예요</strong>${escapeHtml(nearest.zone.name || '속도를 줄여주세요')} <span></span></div></div>`;
    }
    dangerAlertEl.querySelector('span').textContent = `${Math.round(nearest.d)}m`;
  }

  function clearDangerAlert() {
    shownZone = null;
    dangerAlertEl.replaceChildren();
  }

  /**
   * 코스에 든 관광지(waypoints 중 isTourWaypoint)에 가까워지면 한 번 알려준다. 사고다발지
   * 경고와 같은 구조지만 슬롯·스타일·집계가 전부 따로다. 판정은 단말에서만 한다 — 서버는
   * 부르지 않고, 위치는 어디로도 나가지 않는다.
   *
   * 자유 주행이면 state.lastRecommend가 없어 아무 일도 하지 않는다. 저장한 코스를 골랐을 때도
   * GET /routes/{id}가 같은 waypoints를 돌려주므로 그대로 동작한다.
   */
  function checkTourProximity(lat, lng) {
    const waypoints = (state.lastRecommend && state.lastRecommend.waypoints) || [];
    const reached = [];
    waypoints.forEach((wp) => {
      if (!isTourWaypoint(wp) || alertedTours.has(wp.id)) return;
      if (typeof wp.lat !== 'number' || typeof wp.lng !== 'number') return;
      const d = haversineM(lat, lng, wp.lat, wp.lng);
      if (d <= TOUR_ALERT_DISTANCE_M) {
        alertedTours.add(wp.id);
        reached.push({ name: wp.name || '', d });
      }
    });
    if (!reached.length) return;

    // 이름은 외부 데이터라 textContent로만 넣는다. 한 번에 둘 이상이 걸리면 모두 보여준다.
    tourAlertEl.replaceChildren(...reached.map(({ name, d }) => {
      const banner = document.createElement('div');
      banner.className = 'info-banner';
      banner.textContent = `${Math.round(d)}m 거리에 ${name}`;
      return banner;
    }));
    if (tourAlertTimerId != null) clearTimeout(tourAlertTimerId);
    tourAlertTimerId = setTimeout(clearTourAlert, TOUR_ALERT_VISIBLE_MS);
  }

  function clearTourAlert() {
    if (tourAlertTimerId != null) clearTimeout(tourAlertTimerId);
    tourAlertTimerId = null;
    tourAlertEl.replaceChildren();
  }

  function onPositionError(err) {
    alertEl.innerHTML = `<div class="error-banner" data-geo-error>${escapeHtml(describeGeoError(err))}</div>`;
  }

  function updateElapsed() {
    const sec = Math.floor((Date.now() - startedAt) / 1000);
    const mm = String(Math.floor(sec / 60)).padStart(2, '0');
    const ss = String(sec % 60).padStart(2, '0');
    elapsedEl.textContent = `${mm}:${ss}`;
    const hours = sec / 3600;
    const km = distanceM / 1000;
    // "평균 속도"는 정지 시간까지 포함한 총거리/총시간이라 멈춰 서있으면 계속 떨어진다 —
    // 정상 계산이지만 라이더가 보고 싶은 건 대개 지금 속도라, onPosition에서 구하는
    // "현재 속도"(riding-instant-speed)를 따로 보여준다. 최종 저장값은 평균 쪽을 그대로 쓴다.
    speedEl.textContent = hours > 0 ? (km / hours).toFixed(1) : '0.0';
  }

  async function endRiding() {
    // 달리다 잘못 누르면 기록이 그대로 끝난다 — 한 번 묻는다. 묻는 동안에도 추적은 계속된다.
    const ok = await confirmDialog({
      title: '라이딩을 끝낼까요?',
      message: `${(distanceM / 1000).toFixed(2)}km 달렸어요. 끝내면 기록이 저장돼요.`,
      confirmText: '끝내고 저장',
      cancelText: '계속 달리기',
    });
    if (!ok || startedAt == null) return;

    // 서버 왕복이 없어졌으니(로컬 저장뿐) 예전처럼 "API 실패 시 추적을 살려두고 재시도"할
    // 이유가 없다 — 저장은 실패하지 않는다고 보고 바로 멈춘다.
    const endedAt = Date.now();
    const payload = buildCompletedPayload(sessionId,
      state.lastRecommend ? state.lastRecommend.recommendedRouteId : null,
      startedAt, endedAt, distanceM, alertedZones.size);
    saveCompletedSession(payload);

    stopTracking();
    startedAt = null;
    setRideMode(null);
    container.querySelector('#riding-map').replaceChildren(); // 다음 라이딩에서 지도를 새로 만든다
    if (liveMarker) liveMarker.setMap(null);
    if (traveledPolyline) traveledPolyline.setMap(null);
    map = null;
    liveMarker = null;
    traveledPolyline = null;
    traveledPath = [];
    clearProgress();
    callNative('setActive', false);
    toast(`${payload.distanceKm}km 라이딩을 저장했어요`);
    navigate('riding-history');
  }

  function buildCompletedPayload(sid, routeId, startMs, endMs, distM, alertCount) {
    const distanceKm = distM / 1000;
    const elapsedHours = (endMs - startMs) / 3600000;
    return {
      sessionId: sid,
      recommendedRouteId: routeId,
      startedAt: startMs,
      endedAt: endMs,
      distanceKm: Math.round(distanceKm * 100) / 100,
      avgSpeedKmh: elapsedHours > 0 ? Math.round(distanceKm / elapsedHours * 10) / 10 : 0,
      alertReceivedCount: alertCount,
    };
  }

  function finalizeSavedSession(saved) {
    const payload = buildCompletedPayload(saved.sessionId, saved.recommendedRouteId,
      saved.startedAt, saved.lastUpdatedAt || Date.now(), saved.distanceM || 0,
      (saved.alertedZones || []).length);
    saveCompletedSession(payload);
    clearProgress();
    callNative('setActive', false);
    return payload;
  }

  function pauseRiding() {
    stopTracking();
    isPaused = true;
    instantSpeedKmh = 0; // 멈췄는데 직전 속도가 남아 있으면 달리는 중으로 보인다
    instantSpeedEl.textContent = '0.0';
    saveProgress();
    callNative('setActive', false);
    setPauseButtonState(true);
    setRideMode('paused');
  }

  function resumeFromPause() {
    isPaused = false;
    saveProgress();
    callNative('setActive', true);
    setPauseButtonState(false);
    setRideMode('active');
    beginTracking();
  }

  function setPauseButtonState(paused) {
    pauseBtn.textContent = paused ? '계속 달리기' : '일시중지';
    pauseNoticeEl.hidden = !paused;
  }

  function onAppPause() {
    if (watchId != null) {
      stopTracking();
      suspendedByBackground = true;
    }
  }

  function onAppResume() {
    if (suspendedByBackground) {
      suspendedByBackground = false;
      if (!isPaused && isVisible) beginTracking();
    }
  }

  function stopTracking() {
    if (watchId != null) navigator.geolocation.clearWatch(watchId);
    if (timerId != null) clearInterval(timerId);
    if (tourAlertTimerId != null) clearTimeout(tourAlertTimerId);
    watchId = null;
    timerId = null;
    tourAlertTimerId = null;
  }

  return {
    onHide: () => {
      isVisible = false;
      stopTracking();
    },
    onShow: () => {
      if (!requireLoginOrRedirect('riding')) return false;
      isVisible = true;
      if (startedAt == null) {
        // 대기 화면에서만 최신 코스 기준을 반영한다.
        dangerZones = (state.lastRecommend && state.lastRecommend.passingDangerZones) || [];
        if (state.lastRecommend !== seenRoute) {
          seenRoute = state.lastRecommend;
          freeRide = !state.lastRecommend;
        }
        renderCourses();
        loadSavedRoutes();
      } else if (!isPaused && watchId == null) {
        beginTracking();
        callNative('setActive', true);
      }
    },
  };
}
