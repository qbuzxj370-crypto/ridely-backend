// 브라우저 기본 alert/confirm 대신 쓰는 알림과 확인 창.
let hideTimer = null;

export function toast(message, ms = 2400) {
  let el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.className = 'toast';
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => el.classList.remove('show'), ms);
}

/** @returns {Promise<boolean>} 확인을 누르면 true. 뒤로가기 등으로 닫히면 false */
export function confirmDialog({ title, message, confirmText, cancelText }) {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'dialog';
    const h = document.createElement('h2');
    h.textContent = title;
    const p = document.createElement('p');
    p.textContent = message;
    const actions = document.createElement('div');
    actions.className = 'dialog-actions';
    const ok = document.createElement('button');
    ok.className = 'btn btn-primary';
    ok.textContent = confirmText;
    const cancel = document.createElement('button');
    cancel.className = 'btn btn-text';
    cancel.textContent = cancelText;
    actions.append(ok, cancel);
    dialog.append(h, p, actions);
    let result = false;
    ok.addEventListener('click', () => { result = true; dialog.close(); });
    cancel.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => { dialog.remove(); resolve(result); });
    document.body.appendChild(dialog);
    dialog.showModal();
  });
}

/** 열린 확인 창이 있으면 닫고 true (하드웨어 뒤로가기용) */
export function closeDialogs() {
  const open = document.querySelectorAll('dialog[open]');
  open.forEach((d) => d.close());
  return open.length > 0;
}
