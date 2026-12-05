/* Shared API helper, state store, and UI utilities for AI City Guardian */

window.CGState = {
  token: localStorage.getItem('cg_token') || '',
  user: null,
  config: null,
  issues: [],
  heatmapEnabled: false,
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, 3800);
}

async function apiFetch(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (window.CGState.token) {
    headers.set('Authorization', `Bearer ${window.CGState.token}`);
  }
  const isFormData = options.body instanceof FormData;
  if (!isFormData && options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(path, { ...options, headers });
  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();

  if (!res.ok) {
    const msg = (data && data.error) || `Request failed (${res.status})`;
    const err = new Error(msg);
    err.status = res.status;
    err.payload = data;
    throw err;
  }
  return data;
}

function severityPillClass(severity) {
  switch (severity) {
    case 'Critical':
      return 'pill-crimson';
    case 'High':
      return 'pill-amber';
    case 'Medium':
      return 'pill-info';
    default:
      return 'pill-neutral';
  }
}

function statusPillClass(status) {
  switch (status) {
    case 'Resolved':
      return 'pill-emerald';
    case 'Under Inspection':
    case 'In Progress':
      return 'pill-amber';
    case 'AI Verified':
      return 'pill-info';
    default:
      return 'pill-neutral';
  }
}

function severityColor(severity, status) {
  if (status === 'Resolved') return '#10b981';
  switch (severity) {
    case 'Critical':
      return '#ef4444';
    case 'High':
      return '#f97316';
    case 'Medium':
      return '#0ea5e9';
    default:
      return '#94a3b8';
  }
}

function renderStatusPipeline(status) {
  const steps = ['Submitted', 'AI Verified', 'Under Inspection', 'In Progress', 'Resolved'];
  const idx = Math.max(0, steps.indexOf(status));
  return `
    <div class="status-pipeline" title="Status: ${escapeHtml(status)}">
      ${steps
        .map((step, i) => {
          let cls = 'pipe-step';
          if (i < idx || (status === 'Resolved' && i === idx)) cls += ' done';
          else if (i === idx) cls += ' current';
          return `<div class="${cls}" title="${escapeHtml(step)}"></div>`;
        })
        .join('')}
    </div>
  `;
}

function formatDateShort(isoStr) {
  if (!isoStr) return '—';
  try {
    const d = new Date(isoStr);
    return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  } catch {
    return isoStr;
  }
}

function openModal(id) {
  const dlg = document.getElementById(id);
  if (dlg && typeof dlg.showModal === 'function') {
    dlg.showModal();
  }
}

function closeModal(id) {
  const dlg = document.getElementById(id);
  if (dlg && dlg.open) {
    dlg.close();
  }
}
