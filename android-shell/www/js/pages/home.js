import { createMap, addPoiMarker, addMeMarker, onMapDragEnd } from '../map.js';
import { apiFetch } from '../api.js';
import { icon } from '../icons.js';
import { buildTourCard, buildPoiCard } from '../tour-card.js';
import { loadAllInfra, filterNearby } from '../infra-store.js';
import { getCurrentPosition, describeGeoError } from '../geo.js';
import { wirePlaceSearch } from '../place-search.js';
import { POI_TYPES } from '../poi-types.js';
import { navigate } from '../router.js';

// 여의도한강공원 — 서비스 지역 안이라 확인하기 좋다 (FRONTEND_GUIDE.md 5장).
const DEFAULT_CENTER = { lat: 37.5265, lng: 126.9339 };

// TourAPI 관광타입: 12=관광지, 14=문화시설. 음식점(39)은 자전거 정보와 결이 달라 뺀다.
const TOUR_CONTENT_TYPES = '12,14';

/**
 * 반경 내 관광지. /tours/nearby는 결과가 0건이면 200+빈 배열이 아니라 404 POI-001을 낸다
 * (/pois/nearby와 다르다). 여기서는 0건이 정상 상태라 그대로 두면 관광지가 없는 곳을 볼
 * 때마다 에러 처리가 된다 — POI-001만 빈 결과로 바꾸고 나머지 오류는 그대로 던진다.
 */
async function fetchNearbyTours(center, radiusM) {
  try {
    return await apiFetch(
      `/tours/nearby?lat=${center.lat}&lng=${center.lng}&radiusM=${radiusM}&contentTypeIds=${TOUR_CONTENT_TYPES}`);
  } catch (e) {
    if (e.code === 'POI-001') return { items: [] };
    throw e;
  }
}

export function render(container) {
  const $ = (sel) => container.querySelector(sel);
  let map = null;
  let markers = [];
  let meMarker = null;
  // 인프라·관광지 두 요청이 나가므로 검색을 연달아 누르면 늦게 온 옛 응답이 새 결과를 덮을
  // 수 있다. 가장 최근 검색의 응답만 화면에 반영한다.
  let searchSeq = 0;
  // 지금 지도에 보이는 결과의 기준점. 칩이나 반경을 바꾸면 같은 기준으로 다시 찾는다.
  // ⚠️ source가 'me'인 좌표는 기기 GPS다 — 절대 서버 요청에 싣지 않고 폰 안에서만 거른다
  // (docs/shared/0918/LOCATION_PRIVACY_ARCHITECTURE.md).
  let origin = { source: 'map', ...DEFAULT_CENTER };

  const chipsEl = $('#home-type-checks');
  const statusEl = $('#infra-summary-body');
  const researchBtn = $('#home-infra-search');
  const placeSheet = $('#home-place');

  chipsEl.innerHTML = Object.entries(POI_TYPES).map(([key, t]) => `
    <label class="chip" style="--chip-color:${t.textColor || t.color}">
      <input type="checkbox" value="${key}" checked><span>${icon(key)}${t.label}<b></b></span>
    </label>`).join('');

  const say = (text) => { statusEl.textContent = text; };
  const radiusM = () => parseInt($('#home-radius').value, 10) || 1000;
  const checkedTypes = () => Array.from(chipsEl.querySelectorAll('input:checked')).map((el) => el.value);

  function setCounts(counts) {
    chipsEl.querySelectorAll('input').forEach((el) => {
      const n = counts && el.checked ? counts[el.value] || 0 : '';
      el.parentElement.querySelector('b').textContent = n;
    });
  }

  function clearMarkers() {
    markers.forEach((m) => m.setMap(null));
    markers = [];
  }

  function showPlace(typeKey, card) {
    const type = $('#home-place-type');
    type.textContent = POI_TYPES[typeKey] ? POI_TYPES[typeKey].label : '장소';
    type.className = typeKey === 'TOUR' ? 'badge badge-tour' : typeKey === 'ACCIDENT_ZONE' ? 'badge badge-danger' : 'badge';
    $('#home-place-body').replaceChildren(card);
    placeSheet.hidden = false;
    placeSheet.scrollTop = 0;
  }
  const hidePlace = () => { placeSheet.hidden = true; };

  function plotInfra(item, typeKey) {
    markers.push(addPoiMarker(map, item.lat, item.lng, item.name || '', typeKey,
      () => showPlace(typeKey, buildPoiCard(item, POI_TYPES[typeKey]?.label))));
  }

  /** 지도에서 고른 지점 주변을 서버에서 찾는다 */
  async function searchAround(center) {
    if (!map) return;
    origin = { source: 'map', ...center };
    researchBtn.hidden = true;
    const selected = checkedTypes();
    const types = selected.filter((t) => t !== 'TOUR');
    const includeTours = selected.includes('TOUR');
    const seq = ++searchSeq;
    // 인프라 종류를 하나도 안 보내면 서버가 「미지정=전체」로 받는다 — 요청 없이 안내만 한다.
    if (!selected.length) {
      clearMarkers();
      setCounts(null);
      say('보고 싶은 시설을 골라주세요');
      return;
    }
    say('시설을 찾고 있어요');

    // 두 요청은 서로 독립이다 — 한쪽이 실패해도 다른 쪽 결과는 그대로 보여준다.
    const r = radiusM();
    const [infra, tours] = await Promise.allSettled([
      types.length ? apiFetch(`/pois/nearby?lat=${center.lat}&lng=${center.lng}&radiusM=${r}&types=${types.join(',')}`) : null,
      includeTours ? fetchNearbyTours(center, r) : null,
    ]);
    if (seq !== searchSeq) return;

    const infraFailed = infra.status === 'rejected';
    const toursFailed = tours.status === 'rejected';
    if ((!types.length || infraFailed) && (!includeTours || toursFailed)) {
      const reason = infraFailed ? infra.reason : tours.reason;
      say(`시설을 불러오지 못했어요. ${(reason && reason.message) || ''}`);
      // 실패했을 때 다시 시도할 버튼이 없으면 막힌다
      researchBtn.hidden = false;
      return;
    }

    clearMarkers();
    hidePlace();
    const counts = {};
    const infraItems = (!infraFailed && infra.value && infra.value.items) || [];
    infraItems.forEach((item) => {
      const key = item.type === 'ROUTE_FACILITY' ? item.facilityType : item.type;
      counts[key] = (counts[key] || 0) + 1;
      plotInfra(item, key);
    });
    const tourItems = (!toursFailed && tours.value && tours.value.items) || [];
    tourItems.forEach((tour) => {
      counts.TOUR = (counts.TOUR || 0) + 1;
      // /tours/nearby의 항목은 상세 조회와 같은 DTO(개요까지 포함)라 다시 요청하지 않는다
      markers.push(addPoiMarker(map, tour.lat, tour.lng, tour.title, 'TOUR', () => showPlace('TOUR', buildTourCard(tour))));
    });
    setCounts(counts);
    if (infraFailed) say('시설은 불러오지 못하고 관광지만 표시했어요');
    else if (toursFailed) say('관광지는 불러오지 못했어요');
    else say(markers.length ? '' : '이 근처엔 없어요. 반경을 넓혀보세요.');
  }

  /**
   * 내 주변 시설. <b>내 위치는 서버로 나가지 않는다.</b> 서버에는 「전부 주세요」(GET /pois/all,
   * 파라미터 없음)만 묻고 GPS와의 거리는 폰 안에서 계산한다(js/infra-store.js,
   * docs/shared/0919/NEARBY_INFRA_LOCAL_PLAN.md). 관광지는 서버 반경 조회로만 받을 수 있어 빠진다.
   */
  async function showNearMe() {
    if (!map) return;
    const seq = ++searchSeq;
    say('내 위치를 찾고 있어요');
    let position;
    try {
      position = await getCurrentPosition();
    } catch (e) {
      if (seq === searchSeq) say(describeGeoError(e));
      return;
    }
    if (seq !== searchSeq) return;
    origin = { source: 'me', lat: position.coords.latitude, lng: position.coords.longitude };
    if (meMarker) meMarker.setMap(null);
    meMarker = addMeMarker(map, origin.lat, origin.lng);
    map.setCenter(new kakao.maps.LatLng(origin.lat, origin.lng));
    await filterAroundMe();
  }

  async function filterAroundMe() {
    const seq = ++searchSeq;
    researchBtn.hidden = true;
    const selected = checkedTypes();
    const types = selected.filter((t) => t !== 'TOUR');
    if (!types.length) {
      clearMarkers();
      setCounts(null);
      say(selected.length ? '관광지는 지도를 움직여 「이 지역에서 찾기」로 볼 수 있어요' : '보고 싶은 시설을 골라주세요');
      return;
    }
    say('시설을 찾고 있어요');
    let all;
    try {
      all = await loadAllInfra();
    } catch (e) {
      if (seq === searchSeq) say(`시설을 불러오지 못했어요. ${(e && e.message) || ''}`);
      return;
    }
    if (seq !== searchSeq) return;

    clearMarkers();
    hidePlace();
    const counts = {};
    filterNearby(all.items, origin.lat, origin.lng, radiusM(), types).forEach((item) => {
      counts[item.typeKey] = (counts[item.typeKey] || 0) + 1;
      plotInfra(item, item.typeKey);
    });
    setCounts(counts);
    // 관광지는 이 방식으로 조회하지 않는다 — 0으로 적으면 「없다」는 뜻이 되므로 비워 둔다
    const tourChip = chipsEl.querySelector('input[value="TOUR"]');
    tourChip.parentElement.querySelector('b').textContent = '';
    if (!markers.length) say('내 주변엔 없어요. 서비스 지역은 한강 서울 구간이에요.');
    else say(all.stale ? '서버에 연결하지 못해 저장해둔 목록을 보여드려요' : '');
  }

  const refresh = () => (origin.source === 'me' ? filterAroundMe() : searchAround({ lat: origin.lat, lng: origin.lng }));
  let refreshTimer = null;
  chipsEl.addEventListener('change', () => {
    // 칩을 연달아 끄고 켤 때 매번 서버를 부르지 않는다
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(refresh, 350);
  });
  $('#home-radius').addEventListener('change', refresh);
  $('#home-near-me').addEventListener('click', showNearMe);
  $('#home-place-close').addEventListener('click', hidePlace);
  researchBtn.addEventListener('click', () => {
    if (!map) return;
    const c = map.getCenter();
    searchAround({ lat: c.getLat(), lng: c.getLng() });
  });

  wirePlaceSearch({
    form: $('#home-search'),
    input: $('#home-search-query'),
    results: $('#home-search-results'),
    onPick: (place) => {
      if (!map) return;
      map.setCenter(new kakao.maps.LatLng(place.lat, place.lng));
      searchAround({ lat: place.lat, lng: place.lng });
    },
  });

  const planBtn = $('#home-route-plan-btn');
  const pickedKm = () => $('#home-km input:checked').value;
  $('#home-km').addEventListener('change', () => { planBtn.textContent = `${pickedKm()}km 코스 추천받기`; });
  // location.hash를 직접 바꾸지 않고 navigate()를 쓴다 — 그래야 뒤로가기 스택에 홈이 쌓인다.
  planBtn.addEventListener('click', () => navigate('route-plan', { km: pickedKm() }));

  createMap('home-map', DEFAULT_CENTER).then((m) => {
    map = m;
    // 확대·축소로는 중심이 그대로라 버튼을 띄우지 않는다. 사용자가 직접 끌어 고른 지점만 서버로 보낸다.
    onMapDragEnd(map, () => { researchBtn.hidden = false; say(''); });
    searchAround(DEFAULT_CENTER);
  }).catch((e) => {
    console.error('kakao map load failed', e);
    say('지도를 불러오지 못했어요. 인터넷 연결을 확인하고 앱을 다시 열어주세요.');
  });

  return {};
}
