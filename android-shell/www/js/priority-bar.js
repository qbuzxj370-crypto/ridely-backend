// 편의/운동/풍경 비율 조절. 막대 하나를 셋으로 나누므로 합이 항상 1이다(서버 ROUTE-001 조건).
// 코스 추천 입력과 마이페이지 기본값이 같이 쓴다.
const LABELS = ['편의', '운동', '풍경'];
const COLORS = ['var(--color-primary)', 'var(--color-accent)', 'var(--color-ink)'];
const PRESETS = [
  ['기본', [50, 30, 20]],
  ['편하게', [60, 20, 20]],
  ['운동', [20, 60, 20]],
  ['풍경', [20, 20, 60]],
];
const STEP = 5;

export function createPriorityBar(root, onChange) {
  root.innerHTML = `
    <div class="pri-presets">${PRESETS.map(([label], i) => `<button type="button" data-preset="${i}">${label}</button>`).join('')}</div>
    <div class="pri-bar">
      ${[0, 1, 2].map((i) => `<div class="pri-seg pri-seg-${i}"></div>`).join('')}
      <button type="button" class="pri-handle" role="slider" aria-label="편의와 운동의 경계" aria-valuemin="0" aria-valuemax="100"></button>
      <button type="button" class="pri-handle" role="slider" aria-label="운동과 풍경의 경계" aria-valuemin="0" aria-valuemax="100"></button>
    </div>
    <div class="pri-legend">${LABELS.map((l, i) => `<span><i style="background:${COLORS[i]}"></i>${l} <b></b></span>`).join('')}</div>`;

  const bar = root.querySelector('.pri-bar');
  const segs = root.querySelectorAll('.pri-seg');
  const handles = root.querySelectorAll('.pri-handle');
  const values = root.querySelectorAll('.pri-legend b');
  const presets = root.querySelectorAll('[data-preset]');
  let cuts = [50, 80]; // 두 경계의 위치(%)

  const parts = () => [cuts[0], cuts[1] - cuts[0], 100 - cuts[1]];

  function draw() {
    const p = parts();
    segs.forEach((el, i) => { el.style.width = `${p[i]}%`; });
    values.forEach((el, i) => { el.textContent = `${p[i]}%`; });
    handles.forEach((el, i) => {
      el.style.left = `${cuts[i]}%`;
      el.setAttribute('aria-valuenow', cuts[i]);
      el.setAttribute('aria-valuetext', LABELS.map((l, n) => `${l} ${p[n]}%`).join(', '));
    });
    presets.forEach((el, i) => el.setAttribute('aria-pressed', PRESETS[i][1].every((v, n) => v === p[n])));
  }

  function moveCut(i, value) {
    const min = i === 0 ? 0 : cuts[0];
    const max = i === 0 ? cuts[1] : 100;
    cuts[i] = Math.max(min, Math.min(max, Math.round(value / STEP) * STEP));
    draw();
    if (onChange) onChange();
  }

  let dragging = -1;
  bar.addEventListener('pointerdown', (e) => {
    const r = bar.getBoundingClientRect();
    const at = ((e.clientX - r.left) / r.width) * 100;
    const d0 = Math.abs(at - cuts[0]);
    const d1 = Math.abs(at - cuts[1]);
    // 두 손잡이가 겹쳐 있으면 움직일 여유가 있는 쪽을 잡는다
    dragging = d0 === d1 || cuts[0] === cuts[1] ? (at < cuts[0] || cuts[0] === 100 ? 0 : 1) : (d0 < d1 ? 0 : 1);
    bar.setPointerCapture(e.pointerId);
    moveCut(dragging, at);
  });
  bar.addEventListener('pointermove', (e) => {
    if (dragging < 0) return;
    const r = bar.getBoundingClientRect();
    moveCut(dragging, ((e.clientX - r.left) / r.width) * 100);
  });
  const stop = () => { dragging = -1; };
  bar.addEventListener('pointerup', stop);
  bar.addEventListener('pointercancel', stop);

  handles.forEach((el, i) => el.addEventListener('keydown', (e) => {
    const dir = { ArrowLeft: -STEP, ArrowDown: -STEP, ArrowRight: STEP, ArrowUp: STEP }[e.key];
    if (!dir) return;
    e.preventDefault();
    moveCut(i, cuts[i] + dir);
  }));
  presets.forEach((el, i) => el.addEventListener('click', () => {
    const [a, b] = PRESETS[i][1];
    cuts = [a, a + b];
    draw();
    if (onChange) onChange();
  }));

  draw();
  return {
    /** 서버 필드 순서대로 [편의, 운동, 풍경]. 각각 소수 둘째 자리, 합 1.00 */
    get: () => parts().map((v) => v / 100),
    set: (conv, ex) => {
      const a = Math.max(0, Math.min(100, Math.round(Number(conv) * 100) || 0));
      cuts = [a, Math.max(a, Math.min(100, Math.round((Number(conv) + Number(ex)) * 100) || 0))];
      draw();
    },
  };
}
