/* Multi-Engine Interactive Map Controller:
   1. Google Maps JavaScript API (when GOOGLE_MAPS_API_KEY is configured in .env or UI)
   2. Real Street-Level Interactive Map via Leaflet + Street/Satellite Tiles + Nominatim Geocoding
   3. Offline SVG City Grid fallback */

(function () {
  const CITY_BOUNDS = {
    Jabalpur: {
      center: { lat: 23.1645, lng: 79.9415 },
      zoom: 13,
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
      zoom: 13,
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
      zoom: 13,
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
      zoom: 7,
      latMin: 22.5,
      latMax: 23.4,
      lngMin: 75.6,
      lngMax: 80.2,
      landmarks: [],
    },
  };

  let googleMapsPromise = null;
  let googleAuthFailed = false;
  const activeInstances = new Set();

  window.gm_authFailure = () => {
    googleAuthFailed = true;
    showToast('Google Maps key invalid or billing inactive — switched to interactive Street Map.', 'error');
    activeInstances.forEach((inst) => {
      inst.useGoogle = false;
      inst.init();
    });
  };

  function getEffectiveGoogleMapsKey() {
    return (
      window.CGState.config?.google_maps_api_key ||
      localStorage.getItem('cg_gmaps_key') ||
      ''
    ).trim();
  }

  function loadGoogleMapsSdk(apiKey) {
    if (!apiKey || googleAuthFailed) return Promise.resolve(false);
    if (window.google && window.google.maps) return Promise.resolve(true);
    if (googleMapsPromise) return googleMapsPromise;

    googleMapsPromise = new Promise((resolve) => {
      const cbName = '__cgGoogleMapsInit';
      window[cbName] = () => resolve(!googleAuthFailed);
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
      city: cityHint === 'All' ? 'Jabalpur' : cityHint,
      ward: 'Central Ward',
      address: `Pinned Location (${lat.toFixed(4)}, ${lng.toFixed(4)}), ${cityHint === 'All' ? 'Jabalpur' : cityHint}, MP`,
    };
  }

  async function nominatimReverseGeocode(lat, lng, fallbackInfo) {
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}`,
        { headers: { Accept: 'application/json' } }
      );
      if (!res.ok) return fallbackInfo;
      const data = await res.json();
      if (data && data.display_name) {
        const addrObj = data.address || {};
        const city = addrObj.city || addrObj.town || addrObj.state_district || fallbackInfo.city;
        const ward = addrObj.suburb || addrObj.neighbourhood || addrObj.road || fallbackInfo.ward;
        return {
          city,
          ward,
          address: data.display_name.split(',').slice(0, 4).join(', '),
        };
      }
    } catch {
      /* fallback safely */
    }
    return fallbackInfo;
  }

  async function nominatimSearch(query) {
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=in&limit=1&q=${encodeURIComponent(query)}`,
        { headers: { Accept: 'application/json' } }
      );
      if (!res.ok) return null;
      const items = await res.json();
      if (items && items.length) {
        const hit = items[0];
        return {
          lat: parseFloat(hit.lat),
          lng: parseFloat(hit.lon),
          address: hit.display_name.split(',').slice(0, 4).join(', '),
        };
      }
    } catch {
      /* fallback safely */
    }
    return null;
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
      this.lmap = null;
      this.lmarkersLayer = null;
      this.lheatLayer = null;
      this.lpicker = null;
      this.pickerCoords = options.initialCoords || { ...CITY_BOUNDS.Jabalpur.center };
      this.useGoogle = false;
      this.useLeaflet = false;
      activeInstances.add(this);
    }

    async init() {
      const container = document.getElementById(this.containerId);
      if (!container) return;

      this._teardown();

      const key = getEffectiveGoogleMapsKey();
      const loaded = await loadGoogleMapsSdk(key);
      if (loaded && window.google && window.google.maps && !googleAuthFailed) {
        try {
          this._initGoogleMap(container);
          this.useGoogle = true;
          this.useLeaflet = false;
          this.setIssues(this.issues);
          return;
        } catch {
          this.useGoogle = false;
        }
      }

      if (window.L) {
        try {
          this._initLeafletMap(container);
          this.useLeaflet = true;
          this.useGoogle = false;
          this.setIssues(this.issues);
          return;
        } catch {
          this.useLeaflet = false;
        }
      }

      this._renderDemoMap();
    }

    _teardown() {
      if (this.lmap) {
        try {
          this.lmap.remove();
        } catch {
          /* ignore */
        }
        this.lmap = null;
      }
      this.gmap = null;
      this.gmarkers = [];
      this.gheatmap = null;
      this.gpicker = null;
      this.lmarkersLayer = null;
      this.lheatLayer = null;
      this.lpicker = null;
      const container = document.getElementById(this.containerId);
      if (container) container.innerHTML = '';
    }

    resize() {
      if (this.useLeaflet && this.lmap) {
        setTimeout(() => this.lmap.invalidateSize(), 60);
      } else if (this.useGoogle && this.gmap && window.google?.maps) {
        setTimeout(() => google.maps.event.trigger(this.gmap, 'resize'), 60);
      }
    }

    _initGoogleMap(container) {
      const b = CITY_BOUNDS[this.city] || CITY_BOUNDS.Jabalpur;
      const center = this.options.pickerMode ? this.pickerCoords : b.center;
      this.gmap = new google.maps.Map(container, {
        center,
        zoom: this.options.pickerMode ? 14 : b.zoom,
        mapTypeControl: true,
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

    _initLeafletMap(container) {
      const b = CITY_BOUNDS[this.city] || CITY_BOUNDS.Jabalpur;
      const center = this.options.pickerMode ? this.pickerCoords : b.center;
      const zoom = this.options.pickerMode ? 14 : b.zoom;

      this.lmap = L.map(container, {
        center: [center.lat, center.lng],
        zoom,
        zoomControl: true,
      });

      const streetLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; OpenStreetMap contributors',
      });

      const satelliteLayer = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        {
          maxZoom: 19,
          attribution: '&copy; Esri World Imagery',
        }
      );

      streetLayer.addTo(this.lmap);
      L.control.layers({ 'Street Map': streetLayer, Satellite: satelliteLayer }, null, { position: 'topright' }).addTo(this.lmap);

      this.lheatLayer = L.layerGroup().addTo(this.lmap);
      this.lmarkersLayer = L.layerGroup().addTo(this.lmap);

      if (this.options.pickerMode) {
        const pinIcon = L.divIcon({
          className: 'cg-picker-pin',
          html: '<div style="font-size:30px;line-height:1;transform:translate(-50%,-100%);filter:drop-shadow(0 3px 6px rgba(0,0,0,0.55));">📍</div>',
          iconSize: [0, 0],
          iconAnchor: [0, 0],
        });

        this.lpicker = L.marker([center.lat, center.lng], {
          draggable: true,
          icon: pinIcon,
        }).addTo(this.lmap);

        this.lpicker.on('dragend', () => {
          const pos = this.lpicker.getLatLng();
          this._emitPick(pos.lat, pos.lng);
        });

        this.lmap.on('click', (e) => {
          this.setPickerCoords(e.latlng.lat, e.latlng.lng);
          this._emitPick(e.latlng.lat, e.latlng.lng);
        });
      }

      this.resize();
    }

    async _emitPick(lat, lng, explicitAddress = null) {
      this.pickerCoords = { lat, lng };
      if (this.useGoogle && window.google && google.maps.Geocoder && !explicitAddress) {
        const geocoder = new google.maps.Geocoder();
        geocoder.geocode({ location: { lat, lng } }, (results, status) => {
          const info = reverseLookupLandmark(lat, lng, this.city);
          const addr = status === 'OK' && results && results[0] ? results[0].formatted_address : info.address;
          if (this.options.onPick) {
            this.options.onPick({ lat, lng, address: addr, city: info.city, ward: info.ward });
          }
        });
        return;
      }

      const fallbackInfo = reverseLookupLandmark(lat, lng, this.city);
      if (explicitAddress) {
        if (this.options.onPick) {
          this.options.onPick({
            lat,
            lng,
            address: explicitAddress,
            city: fallbackInfo.city,
            ward: fallbackInfo.ward,
          });
        }
        return;
      }

      const resolved = await nominatimReverseGeocode(lat, lng, fallbackInfo);
      if (this.options.onPick) {
        this.options.onPick({
          lat,
          lng,
          address: resolved.address,
          city: resolved.city,
          ward: resolved.ward,
        });
      }
    }

    setCity(cityName) {
      this.city = CITY_BOUNDS[cityName] ? cityName : 'Jabalpur';
      const target = CITY_BOUNDS[this.city];
      if (this.useGoogle && this.gmap) {
        this.gmap.panTo(target.center);
        this.gmap.setZoom(target.zoom);
      } else if (this.useLeaflet && this.lmap) {
        this.lmap.setView([target.center.lat, target.center.lng], target.zoom);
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
      } else if (this.useLeaflet && this.lmap) {
        this.lmap.setView([lat, lng], Math.max(14, this.lmap.getZoom()));
        if (this.lpicker) this.lpicker.setLatLng([lat, lng]);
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
      } else if (this.useLeaflet && this.lmap && this.lmarkersLayer) {
        this.lmarkersLayer.clearLayers();
        for (const issue of this.issues) {
          const color = severityColor(issue.severity, issue.status);
          const marker = L.circleMarker([issue.lat, issue.lng], {
            radius: 9,
            color: '#ffffff',
            weight: 2,
            fillColor: color,
            fillOpacity: 0.95,
          });
          marker.bindTooltip(
            `<strong>${escapeHtml(issue.ticket_code)}</strong><br/>${escapeHtml(issue.title)}<br/><small>${escapeHtml(issue.severity)} • ${escapeHtml(issue.status)}</small>`,
            { direction: 'top' }
          );
          marker.on('click', () => {
            if (this.options.onMarkerClick) this.options.onMarkerClick(issue);
          });
          marker.addTo(this.lmarkersLayer);
        }
        this._updateLeafletHeatmap();
      } else {
        this._renderDemoMap();
      }
    }

    setHeatmap(enabled) {
      this.heatmap = Boolean(enabled);
      if (this.useGoogle && this.gmap) {
        this._updateGoogleHeatmap();
      } else if (this.useLeaflet && this.lmap) {
        this._updateLeafletHeatmap();
      } else {
        this._renderDemoMap();
      }
    }

    _updateLeafletHeatmap() {
      if (!this.lheatLayer) return;
      this.lheatLayer.clearLayers();
      if (!this.heatmap) return;
      for (const iss of this.issues) {
        const col = severityColor(iss.severity, iss.status);
        const radius = iss.severity === 'Critical' ? 650 : iss.severity === 'High' ? 480 : 320;
        L.circle([iss.lat, iss.lng], {
          radius,
          stroke: false,
          fillColor: col,
          fillOpacity: 0.28,
        }).addTo(this.lheatLayer);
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

    async searchAddress(query) {
      const q = (query || '').trim();
      if (!q) return;
      const qLower = q.toLowerCase();

      for (const [cName, cObj] of Object.entries(CITY_BOUNDS)) {
        if (cName === 'All') continue;
        for (const lm of cObj.landmarks) {
          if (lm.name.toLowerCase().includes(qLower) || lm.ward.toLowerCase().includes(qLower)) {
            this.city = cName;
            this.setPickerCoords(lm.lat, lm.lng, cName);
            this._emitPick(lm.lat, lm.lng, `${lm.name}, ${cName}, Madhya Pradesh`);
            return;
          }
        }
      }

      const hit = await nominatimSearch(q);
      if (hit) {
        this.setPickerCoords(hit.lat, hit.lng);
        this._emitPick(hit.lat, hit.lng, hit.address);
        return;
      }

      this._emitPick(
        this.pickerCoords.lat,
        this.pickerCoords.lng,
        `${q}, ${this.city === 'All' ? 'Jabalpur' : this.city}, MP`
      );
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
            style="position:absolute;left:${pp.x}%;top:${pp.y}%;transform:translate(-50%,-100%);z-index:6;pointer-events:none;font-size:26px;filter:drop-shadow(0 4px 8px rgba(0,0,0,0.6));">
            📍
          </div>
        `;
      }

      container.innerHTML = `
        <div class="demo-map-wrap" id="${this.containerId}-surface" style="cursor:${this.options.pickerMode ? 'crosshair' : 'default'};">
          <svg width="100%" height="100%" viewBox="0 0 800 480" preserveAspectRatio="none" style="position:absolute;inset:0;opacity:0.45;">
            <rect width="800" height="480" fill="#091326"/>
          </svg>
          <div class="demo-map-hud">Offline Grid (${escapeHtml(this.city)})</div>
          ${heatHtml}
          ${landmarksHtml}
          ${pinsHtml}
          ${pickerHtml}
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
  window.CGMapManager = {
    reinitAll: async () => {
      for (const inst of activeInstances) {
        await inst.init();
      }
    },
    getEffectiveGoogleMapsKey,
  };
})();
