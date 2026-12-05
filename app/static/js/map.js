/* Dual-Mode Map Controller: Google Maps JS API (when key present) + Interactive City Grid Map Fallback */

(function () {
  const CITY_BOUNDS = {
    Jabalpur: {
      center: { lat: 23.1645, lng: 79.9415 },
      latMin: 23.115,
      latMax: 23.215,
      lngMin: 79.895,
      lngMax: 79.985,
      landmarks: [
        { name: 'Wright Town Stadium Road', ward: 'Ward 14 - Wright Town', lat: 23.1649, lng: 79.9326 },
        { name: 'Napier Town Crossing', ward: 'Ward 19 - Napier Town', lat: 23.1605, lng: 79.9398 },
        { name: 'Civil Lines Tagore Garden', ward: 'Ward 11 - Civil Lines', lat: 23.1686, lng: 79.9532 },
        { name: 'Vijay Nagar Civic Hub', ward: 'Ward 24 - Vijay Nagar', lat: 23.1852, lng: 79.9142 },
        { name: 'Gwarighat Main Road', ward: 'Ward 28 - Gwarighat', lat: 23.1288, lng: 79.9277 },
        { name: 'Civic Centre Samdariya', ward: 'Ward 16 - Civic Centre', lat: 23.1695, lng: 79.9362 },
      ],
    },
    Indore: {
      center: { lat: 22.724, lng: 75.875 },
      latMin: 22.675,
      latMax: 22.775,
      lngMin: 75.825,
      lngMax: 75.925,
      landmarks: [
        { name: 'Palasia Square AB Road', ward: 'Ward 42 - Old Palasia', lat: 22.7244, lng: 75.8839 },
        { name: 'Vijay Nagar Square', ward: 'Ward 35 - Vijay Nagar', lat: 22.7533, lng: 75.8937 },
        { name: 'Bhawarkua Crossing', ward: 'Ward 54 - Bhawarkua', lat: 22.6926, lng: 75.8676 },
        { name: 'Rajwada Chowk Arcade', ward: 'Ward 68 - Rajwada', lat: 22.7186, lng: 75.8556 },
        { name: 'Chhappan Dukan New Palasia', ward: 'Ward 41 - New Palasia', lat: 22.7249, lng: 75.8848 },
      ],
    },
    Bhopal: {
      center: { lat: 23.2599, lng: 77.4126 },
      latMin: 23.205,
      latMax: 23.305,
      lngMin: 77.365,
      lngMax: 77.465,
      landmarks: [
        { name: 'MP Nagar Zone II', ward: 'Ward 45 - MP Nagar', lat: 23.2313, lng: 77.4326 },
        { name: 'New Market TT Nagar', ward: 'Ward 31 - TT Nagar', lat: 23.2375, lng: 77.3991 },
      ],
    },
    All: {
      center: { lat: 22.95, lng: 77.85 },
      latMin: 22.5,
      latMax: 23.4,
      lngMin: 75.6,
      lngMax: 80.2,
      landmarks: [],
    },
  };

  let googleMapsPromise = null;

  function loadGoogleMapsSdk(apiKey) {
    if (!apiKey) return Promise.resolve(false);
    if (window.google && window.google.maps) return Promise.resolve(true);
    if (googleMapsPromise) return googleMapsPromise;

    googleMapsPromise = new Promise((resolve) => {
      const cbName = '__cgGoogleMapsInit';
      window[cbName] = () => resolve(true);
      const script = document.createElement('script');
      script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&libraries=places,visualization&callback=${cbName}`;
      script.async = true;
      script.defer = true;
      script.onerror = () => resolve(false);
      document.head.appendChild(script);
    });
    return googleMapsPromise;
  }

  function reverseLookupLandmark(lat, lng, cityHint = 'Jabalpur') {
    let best = null;
    let bestDist = Infinity;
    const pool = [];
    for (const [cName, cObj] of Object.entries(CITY_BOUNDS)) {
      if (cName === 'All') continue;
      for (const lm of cObj.landmarks) {
        pool.push({ ...lm, city: cName });
      }
    }
    for (const lm of pool) {
      const d = Math.hypot(lm.lat - lat, lm.lng - lng);
      if (d < bestDist) {
        bestDist = d;
        best = lm;
      }
    }
    if (best && bestDist < 0.35) {
      return {
        city: best.city,
        ward: best.ward,
        address: `${best.name}, ${best.city}, Madhya Pradesh`,
      };
    }
    return {
      city: cityHint,
      ward: 'Central Ward',
      address: `Pinned Location (${lat.toFixed(4)}, ${lng.toFixed(4)}), ${cityHint}, MP`,
    };
  }

  class CityMapInstance {
    constructor(containerId, options = {}) {
      this.containerId = containerId;
      this.options = options;
      this.city = options.city || 'Jabalpur';
      this.issues = [];
      this.heatmap = false;
      this.gmap = null;
      this.gmarkers = [];
      this.gheatmap = null;
      this.gpicker = null;
      this.pickerCoords = options.initialCoords || { ...CITY_BOUNDS.Jabalpur.center };
      this.useGoogle = false;
    }

    async init() {
      const container = document.getElementById(this.containerId);
      if (!container) return;
      const key = window.CGState.config?.google_maps_api_key;
      const loaded = await loadGoogleMapsSdk(key);
      if (loaded && window.google && window.google.maps) {
        try {
          this._initGoogleMap(container);
          this.useGoogle = true;
          return;
        } catch {
          this.useGoogle = false;
        }
      }
      this._renderDemoMap();
    }

    _initGoogleMap(container) {
      const center = this.pickerCoords || CITY_BOUNDS[this.city]?.center || CITY_BOUNDS.Jabalpur.center;
      this.gmap = new google.maps.Map(container, {
        center,
        zoom: this.city === 'All' ? 7 : 13,
        mapTypeControl: false,
        streetViewControl: false,
        fullscreenControl: true,
      });

      if (this.options.pickerMode) {
        this.gpicker = new google.maps.Marker({
          position: center,
          map: this.gmap,
          draggable: true,
          title: 'Drag to pin civic issue location',
        });

        this.gpicker.addListener('dragend', () => {
          const pos = this.gpicker.getPosition();
          this._emitPick(pos.lat(), pos.lng());
        });

        this.gmap.addListener('click', (e) => {
          this.setPickerCoords(e.latLng.lat(), e.latLng.lng());
          this._emitPick(e.latLng.lat(), e.latLng.lng());
        });

        if (this.options.searchInputId) {
          const input = document.getElementById(this.options.searchInputId);
          if (input && google.maps.places) {
            const ac = new google.maps.places.Autocomplete(input, { componentRestrictions: { country: 'in' } });
            ac.addListener('place_changed', () => {
              const place = ac.getPlace();
              if (place.geometry && place.geometry.location) {
                const lat = place.geometry.location.lat();
                const lng = place.geometry.location.lng();
                this.setPickerCoords(lat, lng);
                this._emitPick(lat, lng, place.formatted_address);
              }
            });
          }
        }
      }
    }

    _emitPick(lat, lng, explicitAddress = null) {
      this.pickerCoords = { lat, lng };
      if (this.useGoogle && window.google && google.maps.Geocoder && !explicitAddress) {
        const geocoder = new google.maps.Geocoder();
        geocoder.geocode({ location: { lat, lng } }, (results, status) => {
          const addr =
            status === 'OK' && results && results[0]
              ? results[0].formatted_address
              : reverseLookupLandmark(lat, lng, this.city).address;
          const info = reverseLookupLandmark(lat, lng, this.city);
          if (this.options.onPick) {
            this.options.onPick({ lat, lng, address: addr, city: info.city, ward: info.ward });
          }
        });
        return;
      }

      const info = reverseLookupLandmark(lat, lng, this.city);
      if (this.options.onPick) {
        this.options.onPick({
          lat,
          lng,
          address: explicitAddress || info.address,
          city: info.city,
          ward: info.ward,
        });
      }
    }

    setCity(cityName) {
      this.city = CITY_BOUNDS[cityName] ? cityName : 'Jabalpur';
      const target = CITY_BOUNDS[this.city].center;
      if (this.useGoogle && this.gmap) {
        this.gmap.panTo(target);
        this.gmap.setZoom(this.city === 'All' ? 7 : 13);
      } else {
        this._renderDemoMap();
      }
    }

    setPickerCoords(lat, lng, cityOverride = null) {
      if (cityOverride && CITY_BOUNDS[cityOverride]) {
        this.city = cityOverride;
      }
      this.pickerCoords = { lat, lng };
      if (this.useGoogle && this.gmap) {
        this.gmap.panTo({ lat, lng });
        this.gmap.setZoom(15);
        if (this.gpicker) this.gpicker.setPosition({ lat, lng });
      } else {
        this._renderDemoMap();
      }
    }

    setIssues(issues) {
      this.issues = issues || [];
      if (this.useGoogle && this.gmap) {
        this.gmarkers.forEach((m) => m.setMap(null));
        this.gmarkers = [];
        for (const issue of this.issues) {
          const color = severityColor(issue.severity, issue.status);
          const marker = new google.maps.Marker({
            position: { lat: issue.lat, lng: issue.lng },
            map: this.gmap,
            title: `${issue.ticket_code}: ${issue.title}`,
            icon: {
              path: google.maps.SymbolPath.CIRCLE,
              scale: 9,
              fillColor: color,
              fillOpacity: 0.95,
              strokeColor: '#ffffff',
              strokeWeight: 2,
            },
          });
          marker.addListener('click', () => {
            if (this.options.onMarkerClick) this.options.onMarkerClick(issue);
          });
          this.gmarkers.push(marker);
        }
        this._updateGoogleHeatmap();
      } else {
        this._renderDemoMap();
      }
    }

    setHeatmap(enabled) {
      this.heatmap = Boolean(enabled);
      if (this.useGoogle && this.gmap) {
        this._updateGoogleHeatmap();
      } else {
        this._renderDemoMap();
      }
    }

    _updateGoogleHeatmap() {
      if (!this.useGoogle || !this.gmap || !google.maps.visualization) return;
      if (this.gheatmap) {
        this.gheatmap.setMap(null);
        this.gheatmap = null;
      }
      if (!this.heatmap) return;
      const pts = this.issues.map((i) => ({
        location: new google.maps.LatLng(i.lat, i.lng),
        weight: i.severity === 'Critical' ? 4 : i.severity === 'High' ? 3 : 1.5,
      }));
      this.gheatmap = new google.maps.visualization.HeatmapLayer({ data: pts, radius: 34 });
      this.gheatmap.setMap(this.gmap);
    }

    searchAddress(query) {
      const q = (query || '').trim().toLowerCase();
      if (!q) return;
      for (const [cName, cObj] of Object.entries(CITY_BOUNDS)) {
        if (cName === 'All') continue;
        for (const lm of cObj.landmarks) {
          if (lm.name.toLowerCase().includes(q) || lm.ward.toLowerCase().includes(q) || cName.toLowerCase().includes(q)) {
            this.city = cName;
            this.setPickerCoords(lm.lat, lm.lng, cName);
            this._emitPick(lm.lat, lm.lng, `${lm.name}, ${cName}, Madhya Pradesh`);
            return;
          }
        }
      }
      const fallback = CITY_BOUNDS[this.city] || CITY_BOUNDS.Jabalpur;
      this._emitPick(this.pickerCoords.lat, this.pickerCoords.lng, `${query}, ${this.city === 'All' ? 'Jabalpur' : this.city}, MP`);
      if (!this.useGoogle) this._renderDemoMap();
      return fallback;
    }

    _project(lat, lng) {
      const b = CITY_BOUNDS[this.city] || CITY_BOUNDS.Jabalpur;
      const x = ((lng - b.lngMin) / (b.lngMax - b.lngMin)) * 100;
      const y = (1 - (lat - b.latMin) / (b.latMax - b.latMin)) * 100;
      return {
        x: Math.max(5, Math.min(95, x)),
        y: Math.max(8, Math.min(92, y)),
      };
    }

    _unproject(xPct, yPct) {
      const b = CITY_BOUNDS[this.city] || CITY_BOUNDS.Jabalpur;
      const lng = b.lngMin + (xPct / 100) * (b.lngMax - b.lngMin);
      const lat = b.latMin + (1 - yPct / 100) * (b.latMax - b.latMin);
      return { lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)) };
    }

    _renderDemoMap() {
      const container = document.getElementById(this.containerId);
      if (!container) return;

      const bounds = CITY_BOUNDS[this.city] || CITY_BOUNDS.Jabalpur;
      const landmarksHtml = (bounds.landmarks || [])
        .map((lm) => {
          const p = this._project(lm.lat, lm.lng);
          return `<div style="position:absolute;left:${p.x}%;top:${p.y}%;transform:translate(-50%,-50%);pointer-events:none;font-size:10px;color:#94a3b8;background:rgba(15,23,42,0.7);padding:2px 6px;border-radius:6px;border:1px solid rgba(148,163,184,0.2);white-space:nowrap;">${escapeHtml(lm.name)}</div>`;
        })
        .join('');

      const heatHtml = this.heatmap
        ? this.issues
            .map((iss) => {
              const p = this._project(iss.lat, iss.lng);
              const r = iss.severity === 'Critical' ? 120 : iss.severity === 'High' ? 90 : 65;
              const col = iss.severity === 'Critical' ? '239,68,68' : iss.severity === 'High' ? '249,115,22' : '56,189,248';
              return `<div style="position:absolute;left:${p.x}%;top:${p.y}%;width:${r}px;height:${r}px;transform:translate(-50%,-50%);border-radius:50%;background:radial-gradient(circle, rgba(${col},0.55) 0%, rgba(${col},0.15) 50%, transparent 72%);pointer-events:none;"></div>`;
            })
            .join('')
        : '';

      const pinsHtml = this.issues
        .map((iss) => {
          const p = this._project(iss.lat, iss.lng);
          const col = severityColor(iss.severity, iss.status);
          return `
            <button type="button"
              data-issue-pin="${escapeHtml(iss.id)}"
              title="${escapeHtml(iss.ticket_code)} • ${escapeHtml(iss.title)} (${escapeHtml(iss.status)})"
              style="position:absolute;left:${p.x}%;top:${p.y}%;transform:translate(-50%,-50%);width:18px;height:18px;border-radius:50%;background:${col};border:2.5px solid #fff;box-shadow:0 0 12px ${col};cursor:pointer;z-index:4;padding:0;">
            </button>
          `;
        })
        .join('');

      let pickerHtml = '';
      if (this.options.pickerMode) {
        const pp = this._project(this.pickerCoords.lat, this.pickerCoords.lng);
        pickerHtml = `
          <div id="${this.containerId}-picker"
            title="Selected Issue Location (Click anywhere on map to move)"
            style="position:absolute;left:${pp.x}%;top:${pp.y}%;transform:translate(-50%,-100%);z-index:6;pointer-events:none;font-size:26px;filter:drop-shadow(0 4px 8px rgba(0,0,0,0.6));">
            📍
          </div>
        `;
      }

      container.innerHTML = `
        <div class="demo-map-wrap" id="${this.containerId}-surface" style="cursor:${this.options.pickerMode ? 'crosshair' : 'default'};">
          <svg width="100%" height="100%" viewBox="0 0 800 480" preserveAspectRatio="none" style="position:absolute;inset:0;opacity:0.45;">
            <defs>
              <pattern id="grid-${this.containerId}" width="40" height="40" patternUnits="userSpaceOnUse">
                <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#1e293b" stroke-width="1"/>
              </pattern>
            </defs>
            <rect width="800" height="480" fill="#091326"/>
            <rect width="800" height="480" fill="url(#grid-${this.containerId})"/>
            <path d="M 0 160 Q 250 130 500 200 T 800 175" fill="none" stroke="#1d4ed8" stroke-width="4" stroke-opacity="0.5"/>
            <path d="M 140 0 Q 220 220 190 480" fill="none" stroke="#334155" stroke-width="5"/>
            <path d="M 0 310 Q 420 270 800 340" fill="none" stroke="#334155" stroke-width="6"/>
            <path d="M 480 0 Q 520 240 610 480" fill="none" stroke="#334155" stroke-width="4"/>
            <circle cx="400" cy="240" r="95" fill="none" stroke="#0284c7" stroke-width="1.5" stroke-dasharray="6 6" stroke-opacity="0.45"/>
          </svg>
          <div class="demo-map-hud">
            🛰️ Interactive City Grid (${escapeHtml(this.city)}) ${this.options.pickerMode ? '• Click map to pin' : `• ${this.issues.length} pins`}
          </div>
          ${heatHtml}
          ${landmarksHtml}
          ${pinsHtml}
          ${pickerHtml}
          <div class="demo-map-legend">
            <span><i style="color:#ef4444;">●</i> Critical</span>
            <span><i style="color:#f97316;">●</i> High</span>
            <span><i style="color:#0ea5e9;">●</i> Medium</span>
            <span><i style="color:#10b981;">●</i> Resolved</span>
          </div>
        </div>
      `;

      const surface = document.getElementById(`${this.containerId}-surface`);
      if (this.options.pickerMode && surface) {
        surface.addEventListener('click', (e) => {
          const rect = surface.getBoundingClientRect();
          const xPct = ((e.clientX - rect.left) / rect.width) * 100;
          const yPct = ((e.clientY - rect.top) / rect.height) * 100;
          const coords = this._unproject(xPct, yPct);
          this.setPickerCoords(coords.lat, coords.lng);
          this._emitPick(coords.lat, coords.lng);
        });
      }

      container.querySelectorAll('[data-issue-pin]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const id = btn.getAttribute('data-issue-pin');
          const found = this.issues.find((x) => x.id === id);
          if (found && this.options.onMarkerClick) {
            this.options.onMarkerClick(found);
          }
        });
      });
    }
  }

  window.CityMapController = CityMapInstance;
})();
