// 화면 전체에서 쓰는 선 아이콘. 이모지는 기기마다 모양과 색이 달라서 쓰지 않는다.
const PATHS = {
  back: '<path d="m15 5-7 7 7 7"/>',
  next: '<path d="m9 5 7 7-7 7"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  locate: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5" fill="currentColor"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-.7 4.5M20 5v6h-6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  bookmark: '<path d="M6 3h12v18l-6-4-6 4V3Z"/>',
  star: '<path d="m12 3 2.7 5.8 6.3.7-4.7 4.3 1.3 6.2L12 16.9 6.4 20l1.3-6.2L3 9.500l6.3-.7L12 3Z"/>',
  alert: '<path d="M12 3 2 20.500h20L12 3Z"/><path d="M12 10v5M12 17.800v.1"/>',
  pin: '<path d="M12 21s7-6.2 7-11.500a7 7 0 0 0-14 0C5 14.8 12 21 12 21Z"/><circle cx="12" cy="9.5" r="2.3"/>',
  phone: '<path d="M5 3h4l2 5-2.5 1.500a11 11 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2Z"/>',
  WATER: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11Z"/>',
  TOILET: '<circle cx="7" cy="4.5" r="1.7"/><circle cx="17" cy="4.5" r="1.7"/><path d="M4.5 9h5v6h-1v6h-3v-6h-1V9ZM17 8.500l-3 7.500h1.500v5h3v-5H20l-3-7.500ZM12 3v18"/>',
  CERT_CENTER: '<path d="M8 13V9a4 4 0 1 1 8 0v4M4 13h16v4H4zM6 21h12"/>',
  AIR_PUMP: '<path d="M8 3h8M12 3v7M9 10h6v10H9zM6 20h12M15 15h3a2 2 0 0 0 2-2V8"/>',
  REPAIR_SHOP: '<path d="M20 7a5 5 0 0 1-6.5 5.500L7 19a2.1 2.1 0 0 1-3-3l6.5-6.500A5 5 0 0 1 17 4l-3 3 3 3 3-3Z"/>',
  BIKE_STATION: '<circle cx="5.5" cy="16" r="3.5"/><circle cx="18.5" cy="16" r="3.5"/><path d="m5.5 16 4-8h6l3 8M9.5 8l4 8h-8M15 8l-1.5 8M14.5 5H17M8 8h3"/>',
  ACCIDENT_ZONE: '<path d="M12 4v10M12 19v.2"/>',
  TOUR: '<path d="m3 19 6-10 4 6 2-3 6 7H3Z"/><circle cx="17" cy="6" r="2"/>',
};

export function icon(name) {
  return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name] || ''}</svg>`;
}

export function iconPaths(name) {
  return PATHS[name] || '';
}

/** pages/*.html의 data-icon="이름" 자리에 아이콘을 채운다 (router.js가 화면을 넣을 때 부른다) */
export function fillIcons(root) {
  root.querySelectorAll('[data-icon]').forEach((el) => {
    el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon));
    el.removeAttribute('data-icon');
  });
}
