/* Admin / Municipal Command Console Logic: Live Map, Heatmap, Analytics, Mandatory 2-Stage Workflow & Exports */

(function () {
  let adminMap = null;

  function initAdminConsole() {
    bindAdminEvents();
  }

  async function mountAdminMap() {
    if (!adminMap) {
      adminMap = new window.CityMapController('admin-command-map', {
        city: 'All',
        pickerMode: false,
        onMarkerClick: (issue) => window.CGCitizen.showIssueDetailModal(issue),
      });
      await adminMap.init();
    }
  }

  function populateAdminFilters() {
    const catSel = document.getElementById('admin-filter-category');
    const cats = window.CGState.config?.categories || [];
    if (catSel && catSel.options.length <= 1) {
      cats.forEach((c) => {
        const opt = document.createElement('option');
        opt.value = c;
        opt.textContent = c;
        catSel.appendChild(opt);
      });
    }
    const stage1Dept = document.getElementById('stage1-dept');
    const depts = window.CGState.config?.departments || [];
    if (stage1Dept && stage1Dept.options.length === 0) {
      depts.forEach((d) => {
        const opt = document.createElement('option');
        opt.value = d;
        opt.textContent = d;
        stage1Dept.appendChild(opt);
      });
    }
  }

  function bindAdminEvents() {
    [
      'admin-filter-city',
      'admin-filter-category',
      'admin-filter-severity',
      'admin-filter-status',
      'admin-filter-date',
      'admin-filter-search',
    ].forEach((id) => {
      document.getElementById(id)?.addEventListener('input', () => loadAdminData());
    });

    document.getElementById('btn-toggle-heatmap')?.addEventListener('click', (e) => {
      window.CGState.heatmapEnabled = !window.CGState.heatmapEnabled;
      e.currentTarget.textContent = `🔥 Heatmap: ${window.CGState.heatmapEnabled ? 'ON' : 'OFF'}`;
      adminMap?.setHeatmap(window.CGState.heatmapEnabled);
    });

    document.getElementById('btn-admin-map-all')?.addEventListener('click', () => adminMap?.setCity('All'));
    document.getElementById('btn-admin-map-jbp')?.addEventListener('click', () => adminMap?.setCity('Jabalpur'));
    document.getElementById('btn-admin-map-ind')?.addEventListener('click', () => adminMap?.setCity('Indore'));

    document.getElementById('btn-export-csv')?.addEventListener('click', () => {
      const qs = buildFilterParams();
      qs.set('token', window.CGState.token);
      window.open(`/api/admin/export/csv?${qs.toString()}`, '_blank');
    });

    document.getElementById('btn-export-pdf')?.addEventListener('click', () => {
      window.print();
    });

    // Stage 1 preview + submit
    document.getElementById('stage1-photo')?.addEventListener('change', (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      const r = new FileReader();
      r.onload = (ev) => {
        const img = document.getElementById('stage1-preview');
        img.src = ev.target.result;
        img.classList.remove('hidden');
      };
      r.readAsDataURL(f);
    });

    document.getElementById('stage1-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('stage1-issue-id').value;
      const file = document.getElementById('stage1-photo').files?.[0];
      if (!file) {
        showToast('Inspection Photo is mandatory for Stage 1!', 'error');
        return;
      }

      const btn = document.getElementById('btn-stage1-submit');
      btn.disabled = true;
      btn.textContent = 'Uploading Inspection Proof...';
      try {
        const fd = new FormData();
        fd.append('photo', file);
        fd.append('department', document.getElementById('stage1-dept').value);
        fd.append('estimated_completion_date', document.getElementById('stage1-eta').value);
        fd.append('inspector_notes', document.getElementById('stage1-notes').value);

        const res = await apiFetch(`/api/admin/issues/${id}/inspect`, { method: 'POST', body: fd });
        closeModal('modal-stage1');
        showToast(`Stage 1 Inspection verified for ${res.issue.ticket_code}`, 'success');
        await loadAdminData();
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = '✅ Confirm Inspection & Upload Proof';
      }
    });

    // Stage 2 preview + submit
    document.getElementById('stage2-photo')?.addEventListener('change', (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      const r = new FileReader();
      r.onload = (ev) => {
        const img = document.getElementById('stage2-preview');
        img.src = ev.target.result;
        img.classList.remove('hidden');
      };
      r.readAsDataURL(f);
    });

    document.getElementById('stage2-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('stage2-issue-id').value;
      const file = document.getElementById('stage2-photo').files?.[0];
      if (!file) {
        showToast('Completion Photo is mandatory to mark Resolved!', 'error');
        return;
      }

      const btn = document.getElementById('btn-stage2-submit');
      btn.disabled = true;
      btn.textContent = 'Running Gemini Before/After Audit...';
      try {
        const fd = new FormData();
        fd.append('photo', file);
        fd.append('resolution_notes', document.getElementById('stage2-notes').value);

        const res = await apiFetch(`/api/admin/issues/${id}/resolve`, { method: 'POST', body: fd });
        closeModal('modal-stage2');
        showToast(
          `Ticket ${res.issue.ticket_code} Resolved! Gemini Audit Confidence: ${res.audit.confidence_score}%`,
          'success'
        );
        await loadAdminData();
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = '✨ Run AI Audit & Mark Resolved';
      }
    });
  }

  function buildFilterParams() {
    const qs = new URLSearchParams();
    const city = document.getElementById('admin-filter-city')?.value;
    const cat = document.getElementById('admin-filter-category')?.value;
    const sev = document.getElementById('admin-filter-severity')?.value;
    const st = document.getElementById('admin-filter-status')?.value;
    const df = document.getElementById('admin-filter-date')?.value;
    const search = document.getElementById('admin-filter-search')?.value;
    if (city && city !== 'All') qs.set('city', city);
    if (cat && cat !== 'All') qs.set('category', cat);
    if (sev && sev !== 'All') qs.set('severity', sev);
    if (st && st !== 'All') qs.set('status', st);
    if (df) qs.set('date_from', df);
    if (search) qs.set('search', search);
    return qs;
  }

  async function loadAdminData() {
    populateAdminFilters();
    await mountAdminMap();
    adminMap?.resize();

    const qs = buildFilterParams().toString();
    const [analyticsRes, issuesRes] = await Promise.all([
      apiFetch(`/api/admin/analytics?${qs}`),
      apiFetch(`/api/issues?${qs}`),
    ]);

    const stats = analyticsRes.analytics;
    const issues = issuesRes.issues || [];
    window.CGState.issues = issues;

    renderKpis(stats);
    renderBreakdown(stats);
    renderAdminIssues(issues);
    adminMap?.setIssues(issues);
  }

  function renderKpis(stats) {
    document.getElementById('kpi-total').textContent = stats.total_reports;
    document.getElementById('kpi-pending').textContent = stats.pending_inspections;
    document.getElementById('kpi-avg-time').textContent = `${stats.avg_resolution_hours}h`;
    document.getElementById('kpi-resolved').textContent = stats.resolved_issues;
    document.getElementById('kpi-rate').textContent = `${stats.resolution_rate_pct}% Resolution Rate`;
  }

  function renderBreakdown(stats) {
    const el = document.getElementById('admin-breakdown');
    if (!el) return;
    const total = Math.max(1, stats.total_reports);
    const deptEntries = Object.entries(stats.by_department || {});
    const sevEntries = Object.entries(stats.by_severity || {});

    el.innerHTML = `
      <div>
        <small class="muted" style="font-weight:700;">BY MUNICIPAL DEPARTMENT</small>
        <div class="stack-md" style="margin-top:8px;">
          ${deptEntries
            .map(
              ([dept, count]) => `
                <div class="bar-row">
                  <div class="bar-row-top"><span>${escapeHtml(dept)}</span><strong>${count}</strong></div>
                  <div class="bar-track"><div class="bar-fill" style="width:${Math.round((count / total) * 100)}%"></div></div>
                </div>
              `
            )
            .join('')}
        </div>
      </div>
      <div style="margin-top:8px;">
        <small class="muted" style="font-weight:700;">BY SEVERITY</small>
        <div class="btn-row" style="margin-top:8px;">
          ${sevEntries
            .map(([sev, count]) => `<span class="pill ${severityPillClass(sev)}">${escapeHtml(sev)}: ${count}</span>`)
            .join('')}
        </div>
      </div>
    `;
  }

  function renderAdminIssues(issues) {
    const container = document.getElementById('admin-issues-list');
    if (!container) return;
    if (!issues.length) {
      container.innerHTML = '<div class="card glass"><p class="muted">No civic tickets match your active filters.</p></div>';
      return;
    }

    const depts = window.CGState.config?.departments || [];
    container.innerHTML = issues
      .map((iss) => {
        const canInspect = !iss.inspection_photo_url;
        const canProgress = Boolean(iss.inspection_photo_url) && iss.status === 'Under Inspection';
        const canResolve = Boolean(iss.inspection_photo_url) && iss.status !== 'Resolved';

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
                <span>👍 ${iss.upvotes_count} upvotes • ${escapeHtml(iss.city)}</span>
              </div>
              <h3 class="issue-title">${escapeHtml(iss.title)}</h3>
              <p class="issue-desc">${escapeHtml(iss.description)}</p>
              <small class="muted">📍 ${escapeHtml(iss.address)}</small>
              ${renderStatusPipeline(iss.status)}

              <div class="field" style="margin-top:4px;">
                <label style="font-size:0.74rem;">Assigned Department</label>
                <select data-dept-issue="${escapeHtml(iss.id)}">
                  ${depts
                    .map(
                      (d) => `<option value="${escapeHtml(d)}" ${d === iss.department ? 'selected' : ''}>${escapeHtml(d)}</option>`
                    )
                    .join('')}
                </select>
              </div>

              ${
                iss.ai_resolution_score !== null && iss.ai_resolution_score !== undefined
                  ? `<div class="pill pill-emerald">✨ Gemini Audit: ${iss.ai_resolution_score}% Verified Resolved</div>`
                  : ''
              }

              <div class="issue-footer">
                ${
                  canInspect
                    ? `<button type="button" class="btn btn-sm btn-primary" data-stage1-id="${escapeHtml(iss.id)}">📷 Stage 1: Inspect</button>`
                    : ''
                }
                ${
                  canProgress
                    ? `<button type="button" class="btn btn-sm btn-outline" data-progress-id="${escapeHtml(iss.id)}">🛠️ Mark In Progress</button>`
                    : ''
                }
                ${
                  canResolve
                    ? `<button type="button" class="btn btn-sm btn-emerald" data-stage2-id="${escapeHtml(iss.id)}">✅ Stage 2: Resolve + AI Audit</button>`
                    : ''
                }
                ${
                  !iss.inspection_photo_url
                    ? `<span class="muted" style="font-size:0.74rem;">Stage 1 Inspection Photo required before Resolve</span>`
                    : ''
                }
                <button type="button" class="btn btn-sm btn-ghost" data-admin-detail="${escapeHtml(iss.id)}">View</button>
              </div>
            </div>
          </article>
        `;
      })
      .join('');

    container.querySelectorAll('[data-dept-issue]').forEach((sel) => {
      sel.addEventListener('change', async () => {
        const id = sel.getAttribute('data-dept-issue');
        try {
          await apiFetch(`/api/admin/issues/${id}/department`, {
            method: 'PATCH',
            body: JSON.stringify({ department: sel.value }),
          });
          showToast(`Department updated to ${sel.value}`, 'success');
          loadAdminData();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    container.querySelectorAll('[data-stage1-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-stage1-id');
        const issue = issues.find((x) => x.id === id);
        if (!issue) return;
        document.getElementById('stage1-issue-id').value = id;
        document.getElementById('stage1-dept').value = issue.department;
        document.getElementById('stage1-photo').value = '';
        document.getElementById('stage1-preview').classList.add('hidden');
        document.getElementById('stage1-notes').value = '';
        const tomorrow = new Date(Date.now() + 86400000 * 2).toISOString().split('T')[0];
        document.getElementById('stage1-eta').value = tomorrow;
        openModal('modal-stage1');
      });
    });

    container.querySelectorAll('[data-progress-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-progress-id');
        try {
          await apiFetch(`/api/admin/issues/${id}/progress`, {
            method: 'POST',
            body: JSON.stringify({ inspector_notes: 'Repair crew mobilized on site.' }),
          });
          showToast('Issue marked In Progress', 'success');
          await loadAdminData();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    container.querySelectorAll('[data-stage2-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-stage2-id');
        const issue = issues.find((x) => x.id === id);
        if (!issue) return;
        document.getElementById('stage2-issue-id').value = id;
        document.getElementById('stage2-before-ref').src = issue.before_photo_url;
        document.getElementById('stage2-photo').value = '';
        document.getElementById('stage2-preview').classList.add('hidden');
        document.getElementById('stage2-notes').value = '';
        openModal('modal-stage2');
      });
    });

    container.querySelectorAll('[data-admin-detail]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-admin-detail');
        const issue = issues.find((x) => x.id === id);
        if (issue) window.CGCitizen.showIssueDetailModal(issue);
      });
    });
  }

  window.CGAdmin = {
    initAdminConsole,
    loadAdminData,
  };
})();
