// Kakao Map JS SDK 초기화·마커·경로·사고다발지 폴리곤 헬퍼.
import { KAKAO_JS_KEY } from './config.local.js';
import { iconPaths } from './icons.js';
import { POI_TYPES } from './poi-types.js';

let loadPromise = null;

function loadKakaoSdk() {
  if (window.kakao && window.kakao.maps && window.kakao.maps.Map) return Promise.resolve();
  if (loadPromise) return loadPromise;
  loadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${KAKAO_JS_KEY}&autoload=false&libraries=services`;
    script.onload = () => window.kakao.maps.load(resolve);
    script.onerror = (e) => {
      // 실패한 프로미스를 캐시에 남겨두면, 원인(네트워크 순간 끊김 등)이 사라진 뒤에도
      // 이 세션 안에서는 지도가 영원히 안 뜬다 — 다음 시도가 새로 로드해볼 수 있게 지운다.
      loadPromise = null;
      reject(new Error('카카오맵 SDK 로드 실패: ' + e));
    };
    document.head.appendChild(script);
  });
  return loadPromise;
}

export async function createMap(containerId, { lat, lng, level = 4 }) {
  await loadKakaoSdk();
  const container = document.getElementById(containerId);
  const map = new kakao.maps.Map(container, {
    center: new kakao.maps.LatLng(lat, lng),
    level,
  });
  // 탭 전환·키보드·탭바 숨김으로 지도 칸 크기가 바뀌면 카카오맵은 스스로 다시 그리지 않는다.
  // 화면마다 relayout을 부르는 대신 여기서 한 번에 처리한다. 숨겨진 동안(크기 0)은 건너뛴다.
  new ResizeObserver(() => {
    if (!container.clientWidth || !container.clientHeight) return;
    const center = map.getCenter();
    map.relayout();
    map.setCenter(center);
  }).observe(container);
  return map;
}

export function onMapDragEnd(map, handler) {
  kakao.maps.event.addListener(map, 'dragend', handler);
}

// 시설 마커. 종류마다 수십~백 개가 찍히므로 DOM 요소(CustomOverlay) 대신 이미지 마커를 쓴다.
const markerImages = new Map();

function poiMarkerImage(typeKey) {
  if (!markerImages.has(typeKey)) {
    const type = POI_TYPES[typeKey] || { color: '#1E7B6C' };
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="34" height="40" viewBox="0 0 34 40">
      <path d="M17 39 11 31a15 15 0 1 1 12 0Z" fill="${type.color}" stroke="#fff" stroke-width="2"/>
      <g transform="translate(8.5 8.5) scale(.71)" fill="none" stroke="${type.glyph || '#fff'}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">${iconPaths(typeKey)}</g></svg>`;
    markerImages.set(typeKey, new kakao.maps.MarkerImage(
      `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
      new kakao.maps.Size(34, 40),
      { offset: new kakao.maps.Point(17, 39) }
    ));
  }
  return markerImages.get(typeKey);
}

export function addPoiMarker(map, lat, lng, title, typeKey, onClick) {
  const marker = new kakao.maps.Marker({
    position: new kakao.maps.LatLng(lat, lng),
    title: title || '',
    image: poiMarkerImage(typeKey),
    clickable: true, // 눌림이 지도로 넘어가지 않게 한다
  });
  marker.setMap(map);
  if (onClick) kakao.maps.event.addListener(marker, 'click', onClick);
  return marker;
}

// 코스 위의 출발점·경유지. 번호가 아래 경유지 목록의 번호와 같다.
export function addRouteDot(map, lat, lng, text, kind, onClick) {
  const dot = document.createElement('div');
  dot.className = `route-dot ${kind || ''}`;
  dot.textContent = text;
  if (onClick) dot.addEventListener('click', onClick);
  const overlay = new kakao.maps.CustomOverlay({
    position: new kakao.maps.LatLng(lat, lng),
    content: dot,
    xAnchor: 0.5,
    yAnchor: 0.5,
    clickable: true,
    zIndex: 5,
  });
  overlay.setMap(map);
  return overlay;
}

// 내 현재 위치 표시. 시설 마커(아이콘이 든 핀)와 모양으로 구분되게 번지는 점으로 그린다.
// 반환값은 setPosition()으로 옮기고 setMap(null)로 지운다.
export function addMeMarker(map, lat, lng) {
  const dot = document.createElement('div');
  dot.className = 'me-dot';
  dot.title = '내 위치';
  const overlay = new kakao.maps.CustomOverlay({
    position: new kakao.maps.LatLng(lat, lng),
    content: dot,
    xAnchor: 0.5,
    yAnchor: 0.5,
    zIndex: 10, // 주변 마커 위에 보이게
  });
  overlay.setMap(map);
  return overlay;
}

export function drawPolyline(map, coordinates) {
  // coordinates: [[lng, lat], ...] (GeoJSON 순서)
  const path = coordinates.map(([lng, lat]) => new kakao.maps.LatLng(lat, lng));
  const polyline = new kakao.maps.Polyline({
    path,
    strokeWeight: 7,
    strokeColor: '#1E7B6C',
    strokeOpacity: 0.9,
    strokeStyle: 'solid',
  });
  polyline.setMap(map);
  return polyline;
}

export function drawDangerZonePolygon(map, coordinates) {
  // coordinates: [[lng, lat], ...] (폴리곤 외곽선, GeoJSON 순서)
  const path = coordinates.map(([lng, lat]) => new kakao.maps.LatLng(lat, lng));
  const polygon = new kakao.maps.Polygon({
    path,
    strokeWeight: 2,
    strokeColor: '#E5484D',
    strokeOpacity: 0.8,
    fillColor: '#E5484D',
    fillOpacity: 0.35,
  });
  polygon.setMap(map);
  return polygon;
}

// 목록에서 항목을 눌렀을 때 지도를 그 지점으로 부드럽게 옮긴다. setCenter는 순간이동이라
// 어디로 갔는지 놓치기 쉽다. 마커를 줌 변경 없이 화면 중앙으로 가져오는 용도다.
export function panTo(map, lat, lng) {
  map.panTo(new kakao.maps.LatLng(lat, lng));
}

export function fitBounds(map, latLngList) {
  const bounds = new kakao.maps.LatLngBounds();
  latLngList.forEach(([lat, lng]) => bounds.extend(new kakao.maps.LatLng(lat, lng)));
  map.setBounds(bounds);
}
