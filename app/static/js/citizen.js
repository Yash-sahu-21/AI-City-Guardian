/* Citizen Portal Logic: Camera/Upload, Gemini AI Triage, Map Pinning, Feed, Before/After Slider & Leaderboard */

(function () {
  let reportMap = null;
  let exploreMap = null;
  let selectedFile = null;
  let capturedBase64 = '';
  let cameraStream = null;
  let feedScope = 'all';
  let currentCoords = { lat: 23.1649, lng: 79.9326 };
  let lastTriagePassed = true;

  function initCitizenPortal() {
    bindReportEvents();
    bindFeedEvents();
    bindCameraModal();
  }

  async function mountCitizenMaps() {
    if (!reportMap) {
      reportMap = new window.CityMapController('citizen-report-map', {
        city: 'Jabalpur',
        pickerMode: true,
        searchInputId: 'report-address-search',
        initialCoords: currentCoords,
        onPick: ({ lat, lng, address, city, ward }) => {
          currentCoords = { lat, lng };
          document.getElementById('report-coords-display').textContent = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
          document.getElementById('report-address-display').textContent = address;
          document.getElementById('report-address').value = address;
          if (ward) document.getElementById('report-ward').value = ward;
          if (city) document.getElementById('report-city-select').value = city;
        },
      });
      await reportMap.init();
    }
    if (!exploreMap) {
      exploreMap = new window.CityMapController('citizen-explore-map', {
        city: 'Jabalpur',
        pickerMode: false,
        onMarkerClick: (issue) => showIssueDetailModal(issue),
      });
      await exploreMap.init();
    }
  }

  function populateCitizenSelects() {
    const catSelect = document.getElementById('report-category');
    const categories = window.CGState.config?.categories || [
      'Potholes',
      'Garbage Dump',
      'Broken Streetlight',
      'Water Leakage',
      'Open Manhole',
      'Traffic Hazard',
    ];
    catSelect.innerHTML = categories.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
  }

  function bindReportEvents() {
    const uploadZone = document.getElementById('citizen-upload-zone');
    const fileInput = document.getElementById('report-photo-input');
    const btnChoose = document.getElementById('btn-choose-photo');
    const btnReanalyze = document.getElementById('btn-reanalyze-ai');
    const btnGps = document.getElementById('btn-use-gps');
    const citySelect = document.getElementById('report-city-select');
    const addrSearch = document.getElementById('report-address-search');
    const reportForm = document.getElementById('report-form');

    uploadZone?.addEventListener('click', () => fileInput.click());
    btnChoose?.addEventListener('click', () => fileInput.click());

    fileInput?.addEventListener('change', () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      selectedFile = file;
      capturedBase64 = '';
      const reader = new FileReader();
      reader.onload = (ev) => {
        showReportPreview(ev.target.result);
        runAiTriage();
      };
      reader.readAsDataURL(file);
    });

    btnReanalyze?.addEventListener('click', () => runAiTriage());

    citySelect?.addEventListener('change', () => {
      const c = citySelect.value;
      const presets = window.CGState.config?.city_presets || {};
      const coords = presets[c] || { lat: 23.1815, lng: 79.9864 };
      currentCoords = { lat: coords.lat, lng: coords.lng };
      reportMap?.setPickerCoords(coords.lat, coords.lng, c);
      document.getElementById('report-coords-display').textContent = `${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}`;
      document.getElementById('report-address').value = `${c} Central Zone, Madhya Pradesh`;
      document.getElementById('report-address-display').textContent = `${c} Central Zone, Madhya Pradesh`;
    });

    addrSearch?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        reportMap?.searchAddress(addrSearch.value);
      }
    });

    document.getElementById('btn-search-address')?.addEventListener('click', () => {
      reportMap?.searchAddress(addrSearch?.value || '');
    });

    btnGps?.addEventListener('click', () => {
      if (!navigator.geolocation) {
        showToast('Geolocation is not supported in this browser.', 'error');
        return;
      }
      btnGps.disabled = true;
      btnGps.textContent = '📡 Locating GPS...';
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          btnGps.disabled = false;
          btnGps.textContent = '📍 Use My Current GPS Location';
          const lat = pos.coords.latitude;
          const lng = pos.coords.longitude;
          currentCoords = { lat, lng };
          reportMap?.setPickerCoords(lat, lng);
          reportMap?._emitPick(lat, lng);
          showToast('GPS location locked!', 'success');
        },
        (err) => {
          btnGps.disabled = false;
          btnGps.textContent = '📍 Use My Current GPS Location';
          showToast(`GPS unavailable (${err.message}). Click map to pin manually.`, 'error');
        },
        { enableHighAccuracy: true, timeout: 8000 }
      );
    });

    reportForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!selectedFile && !capturedBase64) {
        showToast('Please upload or capture a photo of the civic issue first.', 'error');
        return;
      }
      if (!lastTriagePassed) {
        showToast('Photo was flagged by AI spam/selfie filter. Please upload a genuine civic issue photo.', 'error');
        return;
      }

      const btn = document.getElementById('btn-submit-report');
      btn.disabled = true;
      btn.textContent = 'Submitting & Verifying with Gemini AI...';

      try {
        const fd = new FormData();
        if (selectedFile) fd.append('photo', selectedFile);
        else fd.append('photo_base64', capturedBase64);

        fd.append('category', document.getElementById('report-category').value);
        fd.append('severity', document.getElementById('report-severity').value);
        fd.append('title', document.getElementById('report-title').value);
        fd.append('description', document.getElementById('report-description').value);
        fd.append('city', document.getElementById('report-city-select').value);
        fd.append('ward', document.getElementById('report-ward').value);
        fd.append('address', document.getElementById('report-address').value);
        fd.append('lat', String(currentCoords.lat));
        fd.append('lng', String(currentCoords.lng));

        const res = await apiFetch('/api/issues', { method: 'POST', body: fd });
        if (res.user) {
          window.CGState.user = res.user;
          window.CGApp?.refreshUserHeader();
        }
        showToast(`Ticket ${res.issue.ticket_code} submitted! +25 Guardian Points earned.`, 'success');

        // Reset form media
        selectedFile = null;
        capturedBase64 = '';
        document.getElementById('report-photo-input').value = '';
        document.getElementById('report-preview-img').classList.add('hidden');
        document.getElementById('upload-placeholder').classList.remove('hidden');
        document.getElementById('ai-triage-box').classList.add('hidden');
        document.getElementById('btn-reanalyze-ai').classList.add('hidden');
        reportForm.reset();

        await loadCitizenData();
        switchCitizenTab('feed');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = '🚀 Submit AI-Verified Civic Report';
      }
    });
  }

  function showReportPreview(dataUrl) {
    const img = document.getElementById('report-preview-img');
    img.src = dataUrl;
    img.classList.remove('hidden');
    document.getElementById('upload-placeholder').classList.add('hidden');
    document.getElementById('btn-reanalyze-ai').classList.remove('hidden');
  }

  async function runAiTriage() {
    const box = document.getElementById('ai-triage-box');
    const pill = document.getElementById('triage-status-pill');
    const details = document.getElementById('triage-details');
    box.classList.remove('hidden', 'rejected');
    pill.className = 'pill pill-info';
    pill.textContent = 'Analyzing with Gemini...';
    details.innerHTML = '<span class="muted">Running multimodal image check, severity scoring, and spam filter...</span>';

    try {
      const fd = new FormData();
      if (selectedFile) fd.append('photo', selectedFile);
      else if (capturedBase64) fd.append('photo_base64', capturedBase64);
      fd.append('hint', document.getElementById('report-description').value || '');

      const res = await apiFetch('/api/issues/triage', { method: 'POST', body: fd });
      const t = res.triage;
      lastTriagePassed = Boolean(t.is_valid_civic_issue);

      if (!t.is_valid_civic_issue) {
        box.classList.add('rejected');
        pill.className = 'pill pill-crimson';
        pill.textContent = 'Spam / Selfie Blocked';
        details.innerHTML = `<p><strong>Verification Failed:</strong> ${escapeHtml(t.rejection_reason)}</p>`;
        showToast('AI filter flagged this photo as non-civic.', 'error');
        return;
      }

      pill.className = 'pill pill-emerald';
      pill.textContent = `AI Verified (${t.confidence}%)`;

      // Auto-fill fields
      document.getElementById('report-category').value = t.category;
      document.getElementById('report-severity').value = t.severity;
      document.getElementById('report-title').value = t.title;
      document.getElementById('report-description').value = t.description;

      details.innerHTML = `
        <div><strong>Category:</strong> ${escapeHtml(t.category)} &bull; <strong>Severity:</strong> ${escapeHtml(t.severity)} &bull; <strong>Dept:</strong> ${escapeHtml(t.department)}</div>
        <div><strong>Safety Risk:</strong> ${escapeHtml(t.safety_risk)}</div>
      `;
    } catch (err) {
      pill.className = 'pill pill-amber';
      pill.textContent = 'Triage Error';
      details.innerHTML = `<span class="muted">${escapeHtml(err.message)}</span>`;
    }
  }

  function bindCameraModal() {
    const btnOpen = document.getElementById('btn-open-camera');
    const btnCapture = document.getElementById('btn-capture-frame');
    const video = document.getElementById('camera-video');
    const canvas = document.getElementById('camera-canvas');

    btnOpen?.addEventListener('click', async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        document.getElementById('report-photo-input').click();
        return;
      }
      try {
        cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        video.srcObject = cameraStream;
        openModal('modal-camera');
      } catch {
        showToast('Camera access denied. Falling back to file/camera picker.', 'error');
        document.getElementById('report-photo-input').click();
      }
    });

    btnCapture?.addEventListener('click', () => {
      if (!video.videoWidth) return;
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      canvas.getContext('2d').drawImage(video, 0, 0);
      capturedBase64 = canvas.toDataURL('image/jpeg', 0.88);
      selectedFile = null;
      stopCamera();
      closeModal('modal-camera');
      showReportPreview(capturedBase64);
      runAiTriage();
    });

    document.getElementById('modal-camera')?.addEventListener('close', stopCamera);
  }

  function stopCamera() {
    if (cameraStream) {
      cameraStream.getTracks().forEach((t) => t.stop());
      cameraStream = null;
    }
  }

  function bindFeedEvents() {
    document.querySelectorAll('[data-ctab]').forEach((btn) => {
      btn.addEventListener('click', () => switchCitizenTab(btn.getAttribute('data-ctab')));
    });

    document.querySelectorAll('[data-feed-scope]').forEach((btn) => {
      btn.addEventListener('click', () => {
        feedScope = btn.getAttribute('data-feed-scope');
        document.querySelectorAll('[data-feed-scope]').forEach((b) => b.classList.toggle('active', b === btn));
        loadCitizenFeed();
      });
    });

    ['citizen-filter-city', 'citizen-filter-status', 'citizen-filter-search'].forEach((id) => {
      document.getElementById(id)?.addEventListener('input', () => loadCitizenFeed());
    });

    document.getElementById('btn-citizen-map-jbp')?.addEventListener('click', () => exploreMap?.setCity('Jabalpur'));
    document.getElementById('btn-citizen-map-ind')?.addEventListener('click', () => exploreMap?.setCity('Indore'));
  }

  function switchCitizenTab(tabName) {
    document.querySelectorAll('[data-ctab]').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-ctab') === tabName);
    });
    document.querySelectorAll('.ctab-panel').forEach((p) => p.classList.add('hidden'));
    document.getElementById(`ctab-${tabName}`)?.classList.remove('hidden');

    if (tabName === 'report' && reportMap) {
      reportMap.resize();
    }
    if (tabName === 'map' && exploreMap) {
      exploreMap.setIssues(window.CGState.issues);
      exploreMap.resize();
    }
    if (tabName === 'leaderboard') {
      loadLeaderboard();
    }
  }

  async function loadCitizenData() {
    populateCitizenSelects();
    await mountCitizenMaps();
    await loadCitizenFeed();
    await loadLeaderboard();
  }

  async function loadCitizenFeed() {
    const params = new URLSearchParams();
    const city = document.getElementById('citizen-filter-city')?.value;
    const status = document.getElementById('citizen-filter-status')?.value;
    const search = document.getElementById('citizen-filter-search')?.value;
    if (feedScope === 'mine') params.set('mine', 'true');
    if (city && city !== 'All') params.set('city', city);
    if (status && status !== 'All') params.set('status', status);
    if (search) params.set('search', search);

    const data = await apiFetch(`/api/issues?${params.toString()}`);
    window.CGState.issues = data.issues || [];
    renderCitizenFeed(window.CGState.issues);
    exploreMap?.setIssues(window.CGState.issues);
  }

  function renderCitizenFeed(issues) {
    const grid = document.getElementById('citizen-issues-grid');
    if (!grid) return;
    if (!issues.length) {
      grid.innerHTML = '<div class="card glass"><p class="muted">No civic issues match your current filters.</p></div>';
      return;
    }

    grid.innerHTML = issues
      .map((iss) => {
        const hasComparison = Boolean(iss.after_photo_url);
        return `
          <article class="issue-card glass">
            <div class="issue-media">
              <img src="${escapeHtml(iss.before_photo_url)}" alt="${escapeHtml(iss.title)}" loading="lazy" />
              <div class="issue-media-badges">
                <span class="pill ${severityPillClass(iss.severity)}">${escapeHtml(iss.severity)}</span>
                <span class="pill ${statusPillClass(iss.status)}">${escapeHtml(iss.status)}</span>
              </div>
            </div>
            <div class="issue-body">
              <div class="issue-meta-top">
                <span class="ticket-code">${escapeHtml(iss.ticket_code)}</span>
                <span>${escapeHtml(iss.city)} • ${escapeHtml(iss.department)}</span>
              </div>
              <h3 class="issue-title">${escapeHtml(iss.title)}</h3>
              <p class="issue-desc">${escapeHtml(iss.description)}</p>
              <small class="muted">📍 ${escapeHtml(iss.address)}</small>
              ${renderStatusPipeline(iss.status)}
              ${
                iss.ai_resolution_score !== null && iss.ai_resolution_score !== undefined
                  ? `<div class="pill pill-emerald">✨ AI Audit Score: ${iss.ai_resolution_score}% Verified Fixed</div>`
                  : ''
              }
              <div class="issue-footer">
                <button type="button" class="btn btn-sm ${iss.upvoted_by_me ? 'btn-primary' : 'btn-outline'}" data-upvote-id="${escapeHtml(iss.id)}">
                  👍 Me Too (${iss.upvotes_count})
                </button>
                <button type="button" class="btn btn-sm btn-outline" data-detail-id="${escapeHtml(iss.id)}">
                  ${hasComparison ? '🔍 Before & After' : '🔎 Track Details'}
                </button>
              </div>
            </div>
          </article>
        `;
      })
      .join('');

    grid.querySelectorAll('[data-upvote-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-upvote-id');
        try {
          await apiFetch(`/api/issues/${id}/upvote`, { method: 'POST' });
          await loadCitizenFeed();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    grid.querySelectorAll('[data-detail-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-detail-id');
        const found = window.CGState.issues.find((x) => x.id === id);
        if (found) showIssueDetailModal(found);
      });
    });
  }

  async function loadLeaderboard() {
    try {
      const data = await apiFetch('/api/leaderboard');
      const board = data.leaderboard || [];
      const me = window.CGState.user;

      const listEl = document.getElementById('leaderboard-list');
      if (listEl) {
        listEl.innerHTML = board
          .map(
            (u) => `
              <div class="leader-row ${me && u.id === me.id ? 'me' : ''}">
                <div style="display:flex;align-items:center;gap:10px;">
                  <span class="leader-rank">#${u.rank}</span>
                  <div>
                    <strong>${escapeHtml(u.name)}</strong>
                    <div class="muted" style="font-size:0.76rem;">${escapeHtml(u.city)} • ${u.reports_count} reports • ${u.resolved_count} resolved</div>
                  </div>
                </div>
                <span class="pill pill-emerald">${u.guardian_points} pts</span>
              </div>
            `
          )
          .join('');
      }

      const badgesPanel = document.getElementById('citizen-badges-panel');
      if (badgesPanel && me) {
        const allBadges = [
          { name: 'First Spark', min: 25, desc: 'First verified civic report' },
          { name: 'Neighborhood Watch', min: 75, desc: '75+ Guardian Points' },
          { name: 'Street Sentinel', min: 150, desc: '150+ Guardian Points' },
          { name: 'City Hero', min: 300, desc: '300+ Guardian Points' },
          { name: 'Guardian Legend', min: 500, desc: '500+ Guardian Points' },
        ];
        const pts = me.guardian_points || 0;
        badgesPanel.innerHTML = `
          <div style="display:flex;align-items:center;justify-content:space-between;margin:12px 0;">
            <div>
              <strong style="font-size:1.3rem;">${escapeHtml(me.name)}</strong>
              <div class="muted">${escapeHtml(me.city)} Guardian</div>
            </div>
            <div class="pill pill-emerald" style="font-size:1rem;">🛡️ ${pts} Points</div>
          </div>
          <div class="badges-grid">
            ${allBadges
              .map((b) => {
                const unlocked = pts >= b.min;
                return `
                  <div class="badge-tile ${unlocked ? 'unlocked' : 'locked'}">
                    <strong>${unlocked ? '🏅' : '🔒'} ${escapeHtml(b.name)}</strong>
                    <div class="muted" style="font-size:0.76rem;margin-top:4px;">${escapeHtml(b.desc)}</div>
                  </div>
                `;
              })
              .join('')}
          </div>
        `;
      }
    } catch {
      /* ignore non-critical leaderboard refresh failure */
    }
  }

  function showIssueDetailModal(issue) {
    document.getElementById('detail-ticket-code').textContent = `${issue.ticket_code} • ${issue.city}`;
    document.getElementById('detail-title').textContent = issue.title;
    const body = document.getElementById('detail-body');

    const hasAfter = Boolean(issue.after_photo_url);
    const hasInspect = Boolean(issue.inspection_photo_url);

    body.innerHTML = `
      <div class="stack-md">
        <div class="btn-row">
          <span class="pill ${severityPillClass(issue.severity)}">Severity: ${escapeHtml(issue.severity)}</span>
          <span class="pill ${statusPillClass(issue.status)}">Status: ${escapeHtml(issue.status)}</span>
          <span class="pill pill-info">Dept: ${escapeHtml(issue.department)}</span>
          <span class="pill pill-neutral">AI Triage: ${issue.ai_confidence}%</span>
        </div>

        ${renderStatusPipeline(issue.status)}

        <p>${escapeHtml(issue.description)}</p>
        <div class="muted">
          <strong>Location:</strong> ${escapeHtml(issue.address)} (${escapeHtml(issue.ward)})
          &bull;
          <a href="https://www.google.com/maps?q=${encodeURIComponent(issue.lat)},${encodeURIComponent(issue.lng)}" target="_blank" rel="noopener noreferrer">Open in Google Maps ↗</a>
        </div>
        ${issue.safety_risk ? `<div class="muted"><strong>AI Safety Risk:</strong> ${escapeHtml(issue.safety_risk)}</div>` : ''}
        ${
          issue.inspector_notes
            ? `<div class="ai-triage-box"><strong>Municipal Inspector Notes:</strong> ${escapeHtml(issue.inspector_notes)} ${
                issue.estimated_completion_date ? `<br/><small>Estimated Completion: ${escapeHtml(issue.estimated_completion_date)}</small>` : ''
              }</div>`
            : ''
        }

        ${
          hasAfter
            ? `
              <div>
                <h4>Interactive Before vs. After Verification</h4>
                <div class="ba-compare" id="ba-compare-widget">
                  <img src="${escapeHtml(issue.before_photo_url)}" alt="Before repair" />
                  <div class="ba-after-layer" id="ba-after-layer">
                    <img src="${escapeHtml(issue.after_photo_url)}" alt="After repair" />
                  </div>
                </div>
                <input type="range" min="0" max="100" value="50" class="ba-slider-input" id="ba-slider-range" aria-label="Before and After slider" />
                <div class="ai-triage-box" style="margin-top:10px;">
                  <div class="ai-triage-head">
                    <span>✨ Gemini Before-vs-After Resolution Audit</span>
                    <span class="pill pill-emerald">${issue.ai_resolution_score ?? 92}% Confidence</span>
                  </div>
                  <p>${escapeHtml(issue.ai_resolution_summary)}</p>
                </div>
              </div>
            `
            : ''
        }

        <div class="ba-side-by-side">
          <figure class="ba-photo-box">
            <img src="${escapeHtml(issue.before_photo_url)}" alt="Citizen Before Photo" />
            <figcaption>1. Citizen Reported ("Before") • ${formatDateShort(issue.created_at)}</figcaption>
          </figure>
          ${
            hasInspect
              ? `<figure class="ba-photo-box">
                   <img src="${escapeHtml(issue.inspection_photo_url)}" alt="Admin Inspection Photo" />
                   <figcaption>2. Stage 1 Inspection Photo • ${formatDateShort(issue.inspected_at)}</figcaption>
                 </figure>`
              : ''
          }
          ${
            hasAfter
              ? `<figure class="ba-photo-box">
                   <img src="${escapeHtml(issue.after_photo_url)}" alt="Admin After Photo" />
                   <figcaption>3. Stage 2 Completion Proof • ${formatDateShort(issue.resolved_at)}</figcaption>
                 </figure>`
              : ''
          }
        </div>
      </div>
    `;

    const range = document.getElementById('ba-slider-range');
    const afterLayer = document.getElementById('ba-after-layer');
    if (range && afterLayer) {
      range.addEventListener('input', () => {
        afterLayer.style.width = `${range.value}%`;
      });
    }

    openModal('modal-issue-detail');
  }

  window.CGCitizen = {
    initCitizenPortal,
    loadCitizenData,
    switchCitizenTab,
    showIssueDetailModal,
  };
})();
