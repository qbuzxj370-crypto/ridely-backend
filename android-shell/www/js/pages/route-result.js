import { createMap, addRouteDot, drawPolyline, drawDangerZonePolygon, fitBounds, panTo } from '../map.js';
import { apiFetch } from '../api.js';
import { requireLoginOrRedirect } from '../auth.js';
import state from '../state.js';
import { escapeHtml } from '../dom.js';
import { fetchTourDetail, buildTourCard } from '../tour-card.js';
import { loadAllInfra } from '../infra-store.js';
import { navigate } from '../router.js';
import { intensityLabel, kmLabel } from '../format.js';
import { isTourWaypoint } from '../poi-types.js';
import { icon } from '../icons.js';
import { toast } from '../ui.js';

// 백엔드 WaypointDTO.type → 배지 라벨. 지금 서버가 보내는 값은 앞의 네 개다.
// 아래 셋은 문서에만 있던 이름인데, 섞여 와도 「경유지」로 뭉개지지 않게 남겨둔다.
const WAYPOINT_TYPE_LABELS = {
  TOUR: '관광지',
  WATER: '급수대',
  BIKE_STATION: '따릉이',
  REPAIR_SHOP: '수리센터',
  TOUR_ATTRACTION: '관광지',
  ROUTE_FACILITY: '편의시설',
  BIKE_PARKING: '보관소',
};

export function render(container, params) {
  const route = state.lastRecommend;
  if (!route) {
    container.innerHTML = '<div class="screen"><div class="empty-state"><h2>아직 추천받은 코스가 없어요</h2><p>출발지와 거리만 정하면 만들어드려요.</p><button class="btn btn-primary">코스 만들기</button></div></div>';
    container.querySelector('button').addEventListener('click', () => navigate('route-plan'));
    return;
  }

  container.querySelector('#rr-title').textContent = route.aiTitle || `${route.totalDistanceKm}km 라이딩 코스`;
  container.querySelector('#rr-comment').textContent = route.aiCoachComment || '';
  container.querySelector('#rr-distance').textContent = kmLabel(route.totalDistanceKm);
  container.querySelector('#rr-duration').textContent = route.estimatedDurationMin;
  container.querySelector('#rr-ascent').textContent = route.totalAscentM;
  container.querySelector('#rr-intensity').textContent = intensityLabel(route.intensityLevel);
  container.querySelector('#rr-next-step').textContent = route.aiNextStepSuggestion || '';
  container.querySelector('#rr-next-card').hidden = !route.aiNextStepSuggestion;

  const highlightsEl = container.querySelector('#rr-highlights');
  (route.aiHighlights || []).forEach((h) => {
    const li = document.createElement('li');
    li.textContent = h;
    highlightsEl.appendChild(li);
  });

  // FALLBACK이면 "AI 코치"로 보이면 안 된다 — 규칙 기반 표시로 대체 (FRONTEND_GUIDE.md 5장)
  if (route.aiProvider === 'FALLBACK') {
    container.querySelector('#rr-fallback-badge').hidden = false;
    container.querySelector('#rr-coach-title').textContent = '코스 소개';
  }

  const dangerZones = route.passingDangerZones || [];
  if (dangerZones.length > 0) {
    container.querySelector('#rr-danger-card').hidden = false;
    container.querySelector('#rr-danger-alert').textContent = route.aiDangerZoneAlert || '경로 중 사고다발지 구간을 지납니다.';
  }

  // 목록 클릭이 지도를 옮기려면 지도 객체가 필요한데, 카카오 SDK를 처음 불러오는 동안은
  // 아직 없다. 그 사이의 클릭은 지도 이동만 건너뛰고 목록은 그대로 동작한다.
  let map = null;
  const waypoints = orderWaypoints(route.waypoints || []);
  const openWaypoint = renderWaypoints(container, waypoints, () => map);
  initMap(container, route, waypoints, dangerZones, openWaypoint).then((m) => { map = m || null; });

  const saveBtn = container.querySelector('#rr-save');
  saveBtn.hidden = params.get('saved') === '1'; // 저장한 코스 목록에서 열었으면 또 저장할 일이 없다
  saveBtn.addEventListener('click', () => saveRoute(route, saveBtn));
  container.querySelector('#rr-ride').addEventListener('click', () => navigate('riding'));
}

/** 코스 진행 순서(출발점 기준 거리)로 정렬한다. 거리가 없는 항목은 맨 뒤로 */
function orderWaypoints(waypoints) {
  const at = (wp) => (wp.distanceFromStartKm == null ? Infinity : Number(wp.distanceFromStartKm));
  return [...waypoints].sort((a, b) => (at(a) === at(b) ? 0 : at(a) - at(b)));
}

/**
 * 경유지 목록. 지도에 이름만 달린 마커로 찍히고 끝나던 것을, 종류·이름·출발점 기준 거리와
 * AI가 쓴 「왜 이곳인지」 문장(reason)으로 보여준다 — 다른 지도 앱과 갈리는 지점이 reason이다.
 *
 * 이름·reason은 AI/외부 문자열이라 innerHTML에 넣지 않고 textContent로만 채운다.
 * reason은 FALLBACK 코스면 항상 비고, 아닐 때도 비어 있을 수 있어서 없으면 그 줄만 뺀다.
 */
function renderWaypoints(container, waypoints, getMap) {
  const listEl = container.querySelector('#rr-waypoints');
  let openSheet = null;
  const open = (wp) => {
    const map = getMap();
    if (map) panTo(map, wp.lat, wp.lng);
    if (openSheet) openSheet.remove();
    openSheet = openWaypointSheet(container, wp);
  };

  waypoints.forEach((wp, index) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = index === waypoints.length - 1 ? 'wp-item last' : 'wp-item';
    const add = (parent, tag, className, text) => {
      const el = document.createElement(tag);
      el.className = className;
      el.textContent = text;
      parent.appendChild(el);
      return el;
    };
    add(item, 'span', `wp-dot route-dot ${isTourWaypoint(wp) ? 'tour' : ''}`, index + 1);
    const head = add(item, 'div', 'wp-head', '');
    add(head, 'span', 'wp-name', wp.name || '이름 없는 경유지');
    if (wp.distanceFromStartKm != null) add(head, 'span', 'wp-dist', `${Number(wp.distanceFromStartKm).toFixed(1)}km`);
    add(item, 'div', 'wp-type', WAYPOINT_TYPE_LABELS[wp.type] || '경유지');
    if (wp.reason) add(item, 'p', 'wp-reason', wp.reason);
    item.addEventListener('click', () => open(wp));
    listEl.appendChild(item);
  });

  container.querySelector('#rr-waypoints-card').hidden = !waypoints.length;
  return open;
}

function showSheetStatus(body, message) {
  body.replaceChildren();
  const el = document.createElement('div');
  el.className = 'wp-detail-status';
  el.textContent = message;
  body.appendChild(el);
}

function showSheetLoading(body, message) {
  body.replaceChildren();
  const el = document.createElement('div');
  el.className = 'wp-detail-status';
  const spinner = document.createElement('span');
  spinner.className = 'spinner-inline';
  spinner.setAttribute('aria-hidden', 'true');
  el.append(spinner, document.createTextNode(message));
  body.appendChild(el);
}

function addSheetLine(body, label, value) {
  if (value == null || value === '') return;
  const line = document.createElement('div');
  line.className = 'wp-sheet-line';
  const title = document.createElement('strong');
  title.textContent = label;
  const detail = document.createElement('span');
  detail.textContent = String(value);
  line.append(title, detail);
  body.appendChild(line);
}

function renderInfraDetail(body, wp, item) {
  body.replaceChildren();
  if (!item) {
    showSheetStatus(body, '추가 정보가 없어요');
    return;
  }

  if (item.type === 'ROUTE_FACILITY') {
    const facilityLabels = {
      WATER: '급수대', TOILET: '화장실', CERT_CENTER: '인증센터',
      AIR_PUMP: '공기주입기', ETC: '기타',
    };
    addSheetLine(body, '시설 종류', facilityLabels[item.facilityType] || item.facilityType);
  } else if (wp.type === 'REPAIR_SHOP') {
    addSheetLine(body, '주소', item.addr);
    addSheetLine(body, '전화', item.tel);
    addSheetLine(body, '운영 시간', item.operatingHours);
    addSheetLine(body, '이용 요금', item.isFree == null ? null : item.isFree ? '무료' : '유료');
  } else if (wp.type === 'BIKE_STATION') {
    showSheetStatus(body, '따릉이 대여소예요');
  }

  if (!body.hasChildNodes()) showSheetStatus(body, '추가 정보가 없어요');
}

const SHEET_DISMISS_DISTANCE = 90;

function wireSheetDrag(header, sheet, dismiss) {
  let startY = 0;
  let dy = 0;
  let dragging = false;

  header.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) return;
    startY = e.touches[0].clientY;
    dragging = true;
    sheet.style.transition = 'none';
  }, { passive: true });

  header.addEventListener('touchmove', (e) => {
    if (!dragging) return;
    dy = Math.max(0, e.touches[0].clientY - startY);
    sheet.style.transform = `translateY(${dy}px)`;
  }, { passive: true });

  header.addEventListener('touchend', () => {
    if (!dragging) return;
    dragging = false;
    sheet.style.transition = '';
    sheet.style.transform = '';
    if (dy > SHEET_DISMISS_DISTANCE) dismiss();
    dy = 0;
  }, { passive: true });
}

function openWaypointSheet(container, wp) {
  const root = container.querySelector('.screen');
  const overlay = document.createElement('div');
  overlay.className = 'wp-sheet-overlay';
  const backdrop = document.createElement('div');
  backdrop.className = 'wp-sheet-backdrop';
  const sheet = document.createElement('section');
  sheet.className = 'wp-sheet';
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-label', '경유지 상세 정보');
  const header = document.createElement('div');
  header.className = 'wp-sheet-header';
  const heading = document.createElement('div');
  const badge = document.createElement('span');
  badge.className = isTourWaypoint(wp) ? 'badge badge-tour' : 'badge';
  badge.textContent = WAYPOINT_TYPE_LABELS[wp.type] || '경유지';
  const name = document.createElement('h3');
  name.textContent = wp.name || '이름 없는 경유지';
  heading.append(badge, name);
  if (wp.distanceFromStartKm != null) {
    const distance = document.createElement('div');
    distance.className = 'wp-sheet-distance';
    distance.textContent = `${Number(wp.distanceFromStartKm).toFixed(1)}km 지점`;
    heading.appendChild(distance);
  }
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'icon-btn wp-sheet-close';
  close.setAttribute('aria-label', '닫기');
  close.innerHTML = icon('close');
  const dismiss = () => {
    overlay.classList.remove('open');
    setTimeout(() => overlay.remove(), 250); // Match .wp-sheet transition duration.
  };
  wireSheetDrag(header, sheet, dismiss);
  close.addEventListener('click', dismiss);
  backdrop.addEventListener('click', dismiss);
  header.append(heading, close);
  const body = document.createElement('div');
  body.className = 'wp-sheet-body';
  if (wp.reason) {
    const reason = document.createElement('p');
    reason.className = 'wp-reason';
    reason.textContent = wp.reason;
    sheet.append(header, reason, body);
  } else {
    sheet.append(header, body);
  }
  overlay.append(backdrop, sheet);
  root.appendChild(overlay);
  requestAnimationFrame(() => overlay.classList.add('open'));

  if (wp.id == null) {
    showSheetStatus(body, '추가 정보가 없어요');
  } else if (isTourWaypoint(wp)) {
    showSheetLoading(body, '불러오는 중...');
    fetchTourDetail(wp.id).then((tour) => {
      if (overlay.isConnected) body.replaceChildren(buildTourCard(tour));
    }).catch((e) => {
      if (!overlay.isConnected) return;
      showSheetStatus(body, e.code === 'COMMON-004'
        ? '관광지 정보를 찾을 수 없어요'
        : `${e.message || '불러오지 못했어요'} — 다시 눌러 재시도해요`);
    });
  } else {
    // 급수대는 시설 목록(/pois/all)에서는 ROUTE_FACILITY로 묶여 있다
    const infraType = wp.type === 'WATER' ? 'ROUTE_FACILITY' : wp.type;
    showSheetLoading(body, '불러오는 중...');
    loadAllInfra().then(({ items }) => {
      if (overlay.isConnected) renderInfraDetail(body, wp,
        items.find((item) => item.type === infraType && item.id === wp.id));
    }).catch(() => {
      if (overlay.isConnected) showSheetStatus(body, '추가 정보를 불러오지 못했어요');
    });
  }
  return overlay;
}

async function initMap(container, route, waypoints, dangerZones, openWaypoint) {
  try {
    const geo = JSON.parse(route.routeGeoJson);
    const coords = geo.coordinates || [];
    if (!coords.length) return null;

    const [firstLng, firstLat] = coords[0];
    const map = await createMap('rr-map', { lat: firstLat, lng: firstLng, level: 6 });
    drawPolyline(map, coords);

    addRouteDot(map, firstLat, firstLng, '출발', 'start');
    waypoints.forEach((wp, i) => addRouteDot(map, wp.lat, wp.lng, i + 1,
      isTourWaypoint(wp) ? 'tour' : '', () => openWaypoint(wp)));
    dangerZones.forEach((zone) => {
      if (!zone.polygonGeoJson) return;
      try {
        const polyGeo = JSON.parse(zone.polygonGeoJson);
        const ring = (polyGeo.coordinates && polyGeo.coordinates[0]) || [];
        if (ring.length) drawDangerZonePolygon(map, ring);
      } catch (e) { /* 폴리곤 파싱 실패는 지도 표시만 건너뛴다 */ }
    });

    fitBounds(map, coords.map(([lng, lat]) => [lat, lng]));
    return map;
  } catch (e) {
    console.error('route map render failed', e);
    const box = container.querySelector('#rr-map');
    if (box) box.outerHTML = `<div class="error-banner">경로 지도를 불러오지 못했어요: ${escapeHtml(e.message)}</div>`;
    return null;
  }
}

async function saveRoute(route, saveBtn) {
  if (!requireLoginOrRedirect('route-result')) return;
  if (saveBtn.disabled) return;
  saveBtn.disabled = true;
  try {
    await apiFetch('/saved-routes', {
      method: 'POST',
      auth: true,
      body: { recommendedRouteId: route.recommendedRouteId },
    });
    // 저장하고 바로 달릴 수 있게 이 화면에 머문다
    saveBtn.lastChild.textContent = '저장됨';
    toast('코스를 저장했어요');
  } catch (e) {
    saveBtn.disabled = false;
    toast('저장하지 못했어요. ' + e.message);
  }
}
