// 백엔드 값을 화면 문구로 바꾼다. 강도 값의 뜻은 RouteRecommendResponseDTO.intensityLevel 주석을 따른다.
const INTENSITY = { LIGHT: '가볍게', MODERATE: '적당히', HARD: '힘들게', CHALLENGE: '도전' };

export const intensityLabel = (level) => INTENSITY[level] || level || '';

export function durationLabel(min) {
  const total = Math.round(Number(min) || 0);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (!h) return `${m}분`;
  return m ? `${h}시간 ${m}분` : `${h}시간`;
}

/** 15.20 → "15.2", 24.0 → "24". 목록과 요약의 큰 숫자용 */
export const kmLabel = (km) => String(Math.round((Number(km) || 0) * 10) / 10);
