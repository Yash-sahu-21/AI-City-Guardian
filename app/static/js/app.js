/* App Shell Bootstrap: Auth, One-Click Demo Logins, Theme Toggle, Role Routing & PWA Install */

(function () {
  let selectedRole = 'citizen';
  let authMode = 'login';
  let deferredInstallPrompt = null;

  document.addEventListener('DOMContentLoaded', async () => {
    initTheme();
    initPwaInstall();
    bindModals();
    bindAuthEvents();
    window.CGCitizen.initCitizenPortal();
    window.CGAdmin.initAdminConsole();

    await loadPublicConfig();
    await restoreSession();
  });

  function initTheme() {
    const saved = localStorage.getItem('cg_theme') || 'dark';
    applyTheme(saved);
    document.getElementById('btn-theme-toggle')?.addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme') || 'dark';
      applyTheme(current === 'dark' ? 'light' : 'dark');
    });
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('cg_theme', theme);
    const icon = document.getElementById('theme-icon');
    if (icon) icon.textContent = theme === 'dark' ? '☀️' : '🌙';
  }

  function initPwaInstall() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }

    const installBtn = document.getElementById('btn-install-pwa');
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      installBtn?.classList.remove('hidden');
    });

    installBtn?.addEventListener('click', async () => {
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      installBtn.classList.add('hidden');
    });
  }

  function bindModals() {
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.getAttribute('data-close-modal')));
    });
  }

  function updateMapPill() {
    const mapPill = document.getElementById('pill-map');
    if (!mapPill) return;
    const hasGmaps = Boolean(window.CGMapManager?.getEffectiveGoogleMapsKey());
    if (hasGmaps) {
      mapPill.textContent = 'Map: Google Maps Live';
      mapPill.className = 'pill pill-emerald';
    } else {
      mapPill.textContent = 'Map: Street Map (Add Google Key)';
      mapPill.className = 'pill pill-info';
    }
  }

  async function loadPublicConfig() {
    try {
      const cfg = await apiFetch('/api/config/public');
      window.CGState.config = cfg;

      const aiPill = document.getElementById('pill-ai');
      if (aiPill) {
        aiPill.textContent = cfg.ai_mode === 'gemini-live' ? 'AI: Gemini 2.5 Live' : 'AI: Smart Triage Ready';
        aiPill.className = `pill ${cfg.ai_mode === 'gemini-live' ? 'pill-emerald' : 'pill-info'}`;
      }
      updateMapPill();

      document.getElementById('pill-map')?.addEventListener('click', async () => {
        const existing = localStorage.getItem('cg_gmaps_key') || '';
        const entered = window.prompt(
          'Enter your Google Maps JavaScript API Key (with Maps JS, Places & Visualization enabled) or leave blank to use the built-in Street Map:',
          existing
        );
        if (entered === null) return;
        const trimmed = entered.trim();
        if (trimmed) localStorage.setItem('cg_gmaps_key', trimmed);
        else localStorage.removeItem('cg_gmaps_key');
        updateMapPill();
        await window.CGMapManager?.reinitAll();
        showToast(trimmed ? 'Switched to Google Maps API!' : 'Switched to Interactive Street Map.', 'success');
      });
    } catch {
      /* fallback safely */
    }
  }

  function bindAuthEvents() {
    document.querySelectorAll('[data-role]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedRole = btn.getAttribute('data-role');
        document.querySelectorAll('[data-role]').forEach((b) => b.classList.toggle('active', b === btn));
        updateAuthFormUi();
      });
    });

    document.querySelectorAll('[data-auth-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        authMode = btn.getAttribute('data-auth-mode');
        document.querySelectorAll('[data-auth-mode]').forEach((b) => b.classList.toggle('active', b === btn));
        updateAuthFormUi();
      });
    });

    document.getElementById('auth-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = document.getElementById('auth-email').value;
      const password = document.getElementById('auth-password').value;
      const name = document.getElementById('auth-name').value;
      const city = document.getElementById('auth-city').value;

      try {
        let res;
        if (authMode === 'register' && selectedRole === 'citizen') {
          res = await apiFetch('/api/auth/register', {
            method: 'POST',
            body: JSON.stringify({ name, email, password, city, role: 'citizen' }),
          });
        } else {
          res = await apiFetch('/api/auth/login', {
            method: 'POST',
            body: JSON.stringify({ email, password, role: selectedRole }),
          });
        }
        await onAuthenticated(res.token, res.user);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    document.getElementById('btn-demo-citizen')?.addEventListener('click', () => triggerDemoLogin('citizen'));
    document.getElementById('btn-demo-admin')?.addEventListener('click', () => triggerDemoLogin('admin'));

    document.getElementById('btn-google-signin')?.addEventListener('click', async () => {
      const cfg = window.CGState.config;
      if (cfg?.firebase_enabled && cfg.firebase_config) {
        try {
          const idToken = await signInWithFirebaseGoogle(cfg.firebase_config);
          const res = await apiFetch('/api/auth/google', {
            method: 'POST',
            body: JSON.stringify({ id_token: idToken, role: selectedRole, city: 'Jabalpur' }),
          });
          await onAuthenticated(res.token, res.user);
          return;
        } catch (err) {
          showToast(`Firebase Google Sign-In failed: ${err.message}`, 'error');
          return;
        }
      }

      const email = window.prompt('Google Sign-In (Demo/Local Mode): Enter your Google email', 'guardian.user@gmail.com');
      if (!email) return;
      try {
        const res = await apiFetch('/api/auth/google', {
          method: 'POST',
          body: JSON.stringify({ email, name: email.split('@')[0], role: selectedRole, city: 'Jabalpur' }),
        });
        await onAuthenticated(res.token, res.user);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    document.getElementById('btn-logout')?.addEventListener('click', () => {
      window.CGState.token = '';
      window.CGState.user = null;
      localStorage.removeItem('cg_token');
      routeToView();
      showToast('Signed out safely.', 'info');
    });
  }

  function updateAuthFormUi() {
    const isReg = authMode === 'register' && selectedRole === 'citizen';
    document.getElementById('field-name').classList.toggle('hidden', !isReg);
    document.getElementById('field-city').classList.toggle('hidden', !isReg);
    document.getElementById('auth-mode-tabs').classList.toggle('hidden', selectedRole === 'admin');
    document.getElementById('admin-auth-note').classList.toggle('hidden', selectedRole !== 'admin');
    document.getElementById('auth-name').required = isReg;
    document.getElementById('btn-auth-submit').textContent =
      selectedRole === 'admin'
        ? 'Sign In to Municipal Console'
        : isReg
        ? 'Create Citizen Guardian Account'
        : 'Sign In to Citizen Portal';
  }

  async function triggerDemoLogin(role) {
    try {
      const res = await apiFetch('/api/auth/demo', {
        method: 'POST',
        body: JSON.stringify({ role }),
      });
      await onAuthenticated(res.token, res.user);
      showToast(`Signed in as Demo ${role === 'admin' ? 'Municipal Admin' : 'Citizen'}!`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function restoreSession() {
    if (!window.CGState.token) {
      routeToView();
      return;
    }
    try {
      const res = await apiFetch('/api/auth/me');
      window.CGState.user = res.user;
      await routeToView();
    } catch {
      window.CGState.token = '';
      window.CGState.user = null;
      localStorage.removeItem('cg_token');
      routeToView();
    }
  }

  async function onAuthenticated(token, user) {
    window.CGState.token = token;
    window.CGState.user = user;
    localStorage.setItem('cg_token', token);
    await routeToView();
  }

  function refreshUserHeader() {
    const u = window.CGState.user;
    const chip = document.getElementById('user-chip');
    if (!u) {
      chip?.classList.add('hidden');
      return;
    }
    chip?.classList.remove('hidden');
    document.getElementById('user-avatar').textContent = (u.name || 'U')[0].toUpperCase();
    document.getElementById('user-name').textContent = u.name;
    document.getElementById('user-role-badge').textContent = u.role === 'admin' ? 'Municipal Admin' : 'Citizen';

    if (u.role === 'citizen') {
      document.getElementById('citizen-points-val').textContent = u.guardian_points ?? 0;
      const topBadge = u.badges && u.badges.length ? u.badges[u.badges.length - 1].name : 'Starter';
      document.getElementById('citizen-top-badge').textContent = topBadge;
    }
  }

  async function routeToView() {
    const u = window.CGState.user;
    const landing = document.getElementById('view-landing');
    const citizen = document.getElementById('view-citizen');
    const admin = document.getElementById('view-admin');

    landing.classList.add('hidden');
    citizen.classList.add('hidden');
    admin.classList.add('hidden');
    refreshUserHeader();

    if (!u) {
      landing.classList.remove('hidden');
      return;
    }

    if (u.role === 'admin') {
      admin.classList.remove('hidden');
      await window.CGAdmin.loadAdminData();
    } else {
      citizen.classList.remove('hidden');
      await window.CGCitizen.loadCitizenData();
    }
  }

  window.CGApp = { refreshUserHeader };

  async function signInWithFirebaseGoogle(fbConfig) {
    const loadScript = (src) =>
      new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = src;
        s.onload = resolve;
        s.onerror = reject;
        document.head.appendChild(s);
      });
    if (!window.firebase) {
      await loadScript('https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js');
      await loadScript('https://www.gstatic.com/firebasejs/10.14.1/firebase-auth-compat.js');
    }
    if (!window.firebase.apps.length) {
      window.firebase.initializeApp(fbConfig);
    }
    const provider = new window.firebase.auth.GoogleAuthProvider();
    const cred = await window.firebase.auth().signInWithPopup(provider);
    return cred.user.getIdToken();
  }
})();
