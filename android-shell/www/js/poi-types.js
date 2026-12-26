// 지도에 찍는 시설 종류. 칩 순서, 이름, 마커 색을 한곳에서 정한다.
// 색은 뜻으로만 나눈다: 청록=편의시설, 주황=관광지, 빨강=위험.
const TEAL = '#1E7B6C';
export const POI_TYPES = {
  WATER: { label: '급수대', color: TEAL },
  TOILET: { label: '화장실', color: TEAL },
  TOUR: { label: '관광지', color: '#FF7A45', glyph: '#0B2F29', textColor: 'var(--color-accent-text)' },
  REPAIR_SHOP: { label: '수리소', color: TEAL },
  AIR_PUMP: { label: '공기주입기', color: TEAL },
  BIKE_STATION: { label: '따릉이', color: '#0B2F29' },
  CERT_CENTER: { label: '인증센터', color: TEAL },
  ACCIDENT_ZONE: { label: '사고다발지', color: '#C9262D' },
};

// 추천 응답의 경유지 종류. 서버는 TOUR·WATER로 보내는데 문서에는 TOUR_ATTRACTION·ROUTE_FACILITY로
// 적혀 있어서, 앱이 관광지를 하나도 못 알아보고 전부 「경유지」로 표시했다(2026-12-26 운영 응답으로 확인).
// 어느 이름으로 와도 관광지로 알아보게 판정을 여기 한곳에 둔다.
export const isTourWaypoint = (wp) => wp.type === 'TOUR' || wp.type === 'TOUR_ATTRACTION';
