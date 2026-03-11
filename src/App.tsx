import React from "react";
import { useState, useEffect, useRef, useCallback } from "react";

// ─── Helpers ────────────────────────────────────────────────────────────────

const formatDateLocal = (date) => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
};
const formatTimeLocal = (date) => {
  const h = String(date.getHours()).padStart(2, "0");
  const m = String(date.getMinutes()).padStart(2, "0");
  return `${h}:${m}`;
};
const formatDisplayTime = (timeStr) => {
  if (!timeStr) return "";
  const [h, m] = timeStr.split(":").map(Number);
  const ampm = h >= 12 ? "PM" : "AM";
  const hour = h % 12 || 12;
  return `${hour}:${String(m).padStart(2, "0")} ${ampm}`;
};
const formatDisplayDate = (dateStr) => {
  if (!dateStr) return "";
  const [y, m, d] = dateStr.split("-").map(Number);
  const months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const days = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
  return `${days[new Date(y, m-1, d).getDay()]}, ${months[m-1]} ${d}, ${y}`;
};

// Haversine distance in meters
const distMeters = (lat1, lon1, lat2, lon2) => {
  const R = 6371000;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat/2)**2 + Math.cos(lat1*Math.PI/180) * Math.cos(lat2*Math.PI/180) * Math.sin(dLon/2)**2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
};

const GEOFENCE_RADIUS = 150; // meters

// ─── Main Component ──────────────────────────────────────────────────────────

export default function App() {
  const now = new Date();
  const [date, setDate] = useState(formatDateLocal(now));
  const [time, setTime] = useState(formatTimeLocal(now));
  const [location, setLocation] = useState("hospital");
  const [entries, setEntries] = useState(() => {
    try { return JSON.parse(localStorage.getItem("docEntries") || "[]"); } catch { return []; }
  });
  const [sheetUrl, setSheetUrl] = useState(() => localStorage.getItem("sheetUrl") || "");
  const [sheetUrlInput, setSheetUrlInput] = useState(() => localStorage.getItem("sheetUrl") || "");
  const [syncStatus, setSyncStatus] = useState(null);
  const [pendingQueue, setPendingQueue] = useState(() => {
    try { return JSON.parse(localStorage.getItem("pendingQueue") || "[]"); } catch { return []; }
  });

  // ── Hospital locations ──
  const [hospitals, setHospitals] = useState(() => {
    try { return JSON.parse(localStorage.getItem("hospitals") || "[]"); } catch { return []; }
  });

  // ── Modal state ──
  const [activeModal, setActiveModal] = useState(null); // null | "sheet" | "hospitals" | "addHospital"
  const [newHospName, setNewHospName] = useState("");
  const [newHospAddr, setNewHospAddr] = useState("");
  const [geocoding, setGeocoding] = useState(false);
  const [geocodeError, setGeocodeError] = useState("");
  const [editingHospIdx, setEditingHospIdx] = useState(null);

  // ── Geofencing state ──
  const [geoEnabled, setGeoEnabled] = useState(() => localStorage.getItem("geoEnabled") === "true");
  const [geoStatus, setGeoStatus] = useState("idle"); // idle | watching | error
  const [currentPos, setCurrentPos] = useState(null);
  const [nearbyHospital, setNearbyHospital] = useState(null);
  const watchIdRef = useRef(null);
  const lastAutoActionRef = useRef(null); // prevent rapid re-triggers

  const lastEntry = entries[0] || null;
  const isClockedIn = lastEntry?.type === "Clock In";

  // Sync location toggle when clocked in
  useEffect(() => {
    if (isClockedIn && lastEntry?.location) setLocation(lastEntry.location);
  }, [isClockedIn, lastEntry?.location]);

  // Clock tick
  useEffect(() => {
    const tick = setInterval(() => {
      const n = new Date();
      setTime(formatTimeLocal(n));
      setDate(formatDateLocal(n));
    }, 30000);
    return () => clearInterval(tick);
  }, []);

  // ── Core log function ──
  const saveQueue = (q) => {
    setPendingQueue(q);
    try { localStorage.setItem("pendingQueue", JSON.stringify(q)); } catch {}
  };

  const logEntry = useCallback(async (type, locOverride) => {
    const loc = locOverride || location;
    const now = new Date();
    const entryDate = formatDateLocal(now);
    const entryTime = formatTimeLocal(now);
    const entry = {
      id: Date.now(), date: entryDate, time: entryTime, type, location: loc,
      displayTime: formatDisplayTime(entryTime),
      displayDate: formatDisplayDate(entryDate),
    };
    setEntries(prev => {
      const updated = [entry, ...prev];
      try { localStorage.setItem("docEntries", JSON.stringify(updated)); } catch {}
      return updated;
    });

    if (sheetUrl) {
      setSyncStatus("syncing");
      try {
        const allToSend = [...pendingQueue, entry];
        for (const e of allToSend) {
          await fetch(sheetUrl, {
            method: "POST", mode: "no-cors",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ date: e.date, time: e.time, type: e.type, location: e.location }),
          });
        }
        saveQueue([]);
        setSyncStatus("ok");
      } catch {
        saveQueue([...pendingQueue, entry]);
        setSyncStatus("error");
      }
      setTimeout(() => setSyncStatus(null), 3000);
    }
  }, [location, sheetUrl, pendingQueue]);

  // Manual log (uses form date/time, not current time)
  const logEntryManual = useCallback(async (type) => {
    const loc = location;
    const entry = {
      id: Date.now(), date, time, type, location: loc,
      displayTime: formatDisplayTime(time),
      displayDate: formatDisplayDate(date),
    };
    setEntries(prev => {
      const updated = [entry, ...prev];
      try { localStorage.setItem("docEntries", JSON.stringify(updated)); } catch {}
      return updated;
    });
    if (sheetUrl) {
      setSyncStatus("syncing");
      try {
        const allToSend = [...pendingQueue, entry];
        for (const e of allToSend) {
          await fetch(sheetUrl, {
            method: "POST", mode: "no-cors",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ date: e.date, time: e.time, type: e.type, location: e.location }),
          });
        }
        saveQueue([]);
        setSyncStatus("ok");
      } catch {
        saveQueue([...pendingQueue, entry]);
        setSyncStatus("error");
      }
      setTimeout(() => setSyncStatus(null), 3000);
    }
  }, [date, time, location, sheetUrl, pendingQueue]);

  // ── Geofencing logic ──
  const checkGeofences = useCallback((pos) => {
    if (hospitals.length === 0) return;
    const { latitude, longitude } = pos.coords;
    setCurrentPos({ lat: latitude, lon: longitude });

    const matched = hospitals.find(h =>
      h.lat && h.lon && distMeters(latitude, longitude, h.lat, h.lon) <= GEOFENCE_RADIUS
    );
    setNearbyHospital(matched || null);

    const key = matched ? `in-${matched.name}` : "out";
    if (lastAutoActionRef.current === key) return; // already acted

    if (matched && !isClockedIn) {
      lastAutoActionRef.current = key;
      logEntry("Clock In", matched.name);
    } else if (!matched && isClockedIn && lastEntry?.location !== "charts") {
      lastAutoActionRef.current = key;
      logEntry("Clock Out", lastEntry?.location || "hospital");
    }
  }, [hospitals, isClockedIn, lastEntry, logEntry]);

  // Start/stop geofence watching
  useEffect(() => {
    if (geoEnabled && hospitals.length > 0) {
      if (!navigator.geolocation) { setGeoStatus("error"); return; }
      setGeoStatus("watching");
      watchIdRef.current = navigator.geolocation.watchPosition(
        (pos) => { setGeoStatus("watching"); checkGeofences(pos); },
        () => setGeoStatus("error"),
        { enableHighAccuracy: true, maximumAge: 15000, timeout: 20000 }
      );
    } else {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      if (!geoEnabled) setGeoStatus("idle");
    }
    return () => {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, [geoEnabled, hospitals, checkGeofences]);

  const toggleGeo = () => {
    const next = !geoEnabled;
    setGeoEnabled(next);
    localStorage.setItem("geoEnabled", String(next));
    if (!next) { setCurrentPos(null); setNearbyHospital(null); lastAutoActionRef.current = null; }
  };

  // ── Hospital management ──
  const saveHospitals = (h) => {
    setHospitals(h);
    try { localStorage.setItem("hospitals", JSON.stringify(h)); } catch {}
  };

  const geocodeAddress = async () => {
    if (!newHospAddr.trim()) { setGeocodeError("Please enter an address."); return; }
    setGeocoding(true); setGeocodeError("");
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(newHospAddr)}`,
        { headers: { "Accept-Language": "en" } }
      );
      const data = await res.json();
      if (!data.length) { setGeocodeError("Address not found. Try being more specific."); setGeocoding(false); return; }
      const { lat, lon, display_name } = data[0];
      const hosp = { name: newHospName.trim() || "Hospital", address: newHospAddr.trim(), displayAddress: display_name, lat: parseFloat(lat), lon: parseFloat(lon) };
      if (editingHospIdx !== null) {
        const updated = [...hospitals];
        updated[editingHospIdx] = hosp;
        saveHospitals(updated);
        setEditingHospIdx(null);
      } else {
        saveHospitals([...hospitals, hosp]);
      }
      setNewHospName(""); setNewHospAddr(""); setActiveModal("hospitals");
    } catch { setGeocodeError("Network error. Check connection."); }
    setGeocoding(false);
  };

  const removeHospital = (idx) => saveHospitals(hospitals.filter((_, i) => i !== idx));

  // ── Other helpers ──
  const exportCSV = () => {
    const header = "Date,Time,In/Out,Location\n";
    const rows = [...entries].reverse().map(e => `${e.date},${e.time},${e.type},${e.location}`).join("\n");
    const blob = new Blob([header + rows], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = "doctor_time_log.csv"; a.click();
    URL.revokeObjectURL(url);
  };
  const deleteEntry = (id) => {
    const updated = entries.filter(e => e.id !== id);
    setEntries(updated);
    try { localStorage.setItem("docEntries", JSON.stringify(updated)); } catch {}
  };
  const saveSheetUrl = () => { const t = sheetUrlInput.trim(); setSheetUrl(t); localStorage.setItem("sheetUrl", t); setActiveModal(null); };

  const calcMonthlyHours = () => {
    const now = new Date();
    const monthStr = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}`;
    const me = [...entries].filter(e => e.date.startsWith(monthStr)).reverse();
    let mins = 0, openIn = null;
    for (const e of me) {
      if (e.type === "Clock In") { openIn = e; }
      else if (e.type === "Clock Out" && openIn) {
        const diff = (new Date(`${e.date}T${e.time}`) - new Date(`${openIn.date}T${openIn.time}`)) / 60000;
        if (diff > 0) mins += diff;
        openIn = null;
      }
    }
    return { hours: Math.floor(mins/60), mins: Math.round(mins%60) };
  };

  const monthNames = ["January","February","March","April","May","June","July","August","September","October","November","December"];
  const currentMonthName = monthNames[new Date().getMonth()];
  const { hours: monthHours, mins: monthMins } = calcMonthlyHours();

  const syncDot = syncStatus === "syncing" ? "#ffd600" : syncStatus === "ok" ? "#00e676" : syncStatus === "error" ? "#ff5252" : sheetUrl ? "#00e676" : "#666";
  const syncLabel = syncStatus === "syncing" ? "Syncing…" : syncStatus === "ok" ? "Synced ✓" : syncStatus === "error" ? "Sync failed" : sheetUrl ? "Sheet connected" : "Connect Sheet";

  const geoDot = geoStatus === "watching" ? "#00e676" : geoStatus === "error" ? "#ff5252" : "#666";
  const geoLabel = geoStatus === "watching" ? (nearbyHospital ? `📍 ${nearbyHospital.name}` : "Monitoring location") : geoStatus === "error" ? "Location error" : "Location off";

  // Location display name for entries
  const locationDisplayName = (loc) => {
    if (loc === "charts") return "Charts";
    const h = hospitals.find(h => h.name === loc);
    return h ? h.name : loc === "hospital" ? "Hospital" : loc;
  };

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div style={{ minHeight: "100vh", background: "linear-gradient(160deg, #0f2027, #203a43, #2c5364)", fontFamily: "'SF Pro Display', -apple-system, BlinkMacSystemFont, sans-serif", display: "flex", flexDirection: "column", alignItems: "center", padding: "0 0 60px 0" }}>

      {/* ── Sheet Setup Modal ── */}
      {activeModal === "sheet" && (
        <div style={{ position: "fixed", inset: 0, zIndex: 100, background: "rgba(0,0,0,0.75)", backdropFilter: "blur(8px)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
          <div style={{ background: "#1a2a35", borderRadius: 24, border: "1px solid rgba(255,255,255,0.15)", padding: 28, width: "100%", maxWidth: 380, boxShadow: "0 30px 80px rgba(0,0,0,0.6)" }}>
            <div style={{ color: "#fff", fontSize: 18, fontWeight: 700, marginBottom: 8 }}>🔗 Connect Google Sheets</div>
            <div style={{ color: "rgba(255,255,255,0.5)", fontSize: 13, lineHeight: 1.7, marginBottom: 20 }}>Paste your Google Apps Script Web App URL below.</div>
            <label style={{ color: "rgba(255,255,255,0.45)", fontSize: 11, fontWeight: 600, letterSpacing: 1, textTransform: "uppercase", display: "block", marginBottom: 6 }}>Web App URL</label>
            <input type="url" value={sheetUrlInput} onChange={e => setSheetUrlInput(e.target.value)} placeholder="https://script.google.com/macros/s/…"
              style={{ width: "100%", boxSizing: "border-box", background: "rgba(255,255,255,0.08)", border: "1px solid rgba(255,255,255,0.2)", borderRadius: 12, padding: "12px 14px", color: "#fff", fontSize: 13, outline: "none", marginBottom: 16, colorScheme: "dark" }} />
            <div style={{ display: "flex", gap: 10 }}>
              <button onClick={() => setActiveModal(null)} style={{ flex: 1, padding: "12px 0", borderRadius: 12, border: "1px solid rgba(255,255,255,0.15)", background: "transparent", color: "rgba(255,255,255,0.5)", fontWeight: 600, fontSize: 14, cursor: "pointer" }}>Cancel</button>
              <button onClick={saveSheetUrl} style={{ flex: 2, padding: "12px 0", borderRadius: 12, border: "none", background: "linear-gradient(135deg, #00c9ff, #92fe9d)", color: "#0f2027", fontWeight: 700, fontSize: 14, cursor: "pointer" }}>Save & Connect</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Hospitals List Modal ── */}
      {activeModal === "hospitals" && (
        <div style={{ position: "fixed", inset: 0, zIndex: 100, background: "rgba(0,0,0,0.75)", backdropFilter: "blur(8px)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
          <div style={{ background: "#1a2a35", borderRadius: 24, border: "1px solid rgba(255,255,255,0.15)", padding: 28, width: "100%", maxWidth: 400, boxShadow: "0 30px 80px rgba(0,0,0,0.6)", maxHeight: "80vh", overflowY: "auto" }}>
            <div style={{ color: "#fff", fontSize: 18, fontWeight: 700, marginBottom: 6 }}>🏥 Hospital Locations</div>
            <div style={{ color: "rgba(255,255,255,0.45)", fontSize: 13, marginBottom: 20 }}>Up to 3 hospitals. The app auto clocks in/out within {GEOFENCE_RADIUS}m.</div>
            {hospitals.length === 0 && (
              <div style={{ color: "rgba(255,255,255,0.3)", fontSize: 14, textAlign: "center", padding: "20px 0" }}>No hospitals added yet.</div>
            )}
            {hospitals.map((h, i) => (
              <div key={i} style={{ background: "rgba(255,255,255,0.06)", borderRadius: 14, padding: "14px 16px", marginBottom: 10, display: "flex", alignItems: "flex-start", gap: 12 }}>
                <div style={{ flex: 1 }}>
                  <div style={{ color: "#fff", fontSize: 14, fontWeight: 700 }}>{h.name}</div>
                  <div style={{ color: "rgba(255,255,255,0.4)", fontSize: 12, marginTop: 3, lineHeight: 1.4 }}>{h.address}</div>
                  {h.lat && <div style={{ color: "rgba(0,201,255,0.7)", fontSize: 11, marginTop: 4 }}>📍 {h.lat.toFixed(5)}, {h.lon.toFixed(5)}</div>}
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <button onClick={() => { setNewHospName(h.name); setNewHospAddr(h.address); setEditingHospIdx(i); setActiveModal("addHospital"); }}
                    style={{ background: "rgba(0,201,255,0.15)", border: "1px solid rgba(0,201,255,0.3)", borderRadius: 8, padding: "4px 10px", color: "#00c9ff", fontSize: 12, cursor: "pointer" }}>Edit</button>
                  <button onClick={() => removeHospital(i)}
                    style={{ background: "rgba(255,82,82,0.12)", border: "1px solid rgba(255,82,82,0.3)", borderRadius: 8, padding: "4px 10px", color: "#ff5252", fontSize: 12, cursor: "pointer" }}>Remove</button>
                </div>
              </div>
            ))}
            <div style={{ display: "flex", gap: 10, marginTop: 8 }}>
              <button onClick={() => setActiveModal(null)} style={{ flex: 1, padding: "12px 0", borderRadius: 12, border: "1px solid rgba(255,255,255,0.15)", background: "transparent", color: "rgba(255,255,255,0.5)", fontWeight: 600, fontSize: 14, cursor: "pointer" }}>Close</button>
              {hospitals.length < 3 && (
                <button onClick={() => { setNewHospName(""); setNewHospAddr(""); setGeocodeError(""); setEditingHospIdx(null); setActiveModal("addHospital"); }}
                  style={{ flex: 2, padding: "12px 0", borderRadius: 12, border: "none", background: "linear-gradient(135deg, #00c9ff, #92fe9d)", color: "#0f2027", fontWeight: 700, fontSize: 14, cursor: "pointer" }}>+ Add Hospital</button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Add/Edit Hospital Modal ── */}
      {activeModal === "addHospital" && (
        <div style={{ position: "fixed", inset: 0, zIndex: 110, background: "rgba(0,0,0,0.75)", backdropFilter: "blur(8px)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
          <div style={{ background: "#1a2a35", borderRadius: 24, border: "1px solid rgba(255,255,255,0.15)", padding: 28, width: "100%", maxWidth: 380, boxShadow: "0 30px 80px rgba(0,0,0,0.6)" }}>
            <div style={{ color: "#fff", fontSize: 18, fontWeight: 700, marginBottom: 20 }}>{editingHospIdx !== null ? "Edit Hospital" : "Add Hospital"}</div>
            <label style={{ color: "rgba(255,255,255,0.45)", fontSize: 11, fontWeight: 600, letterSpacing: 1, textTransform: "uppercase", display: "block", marginBottom: 6 }}>Hospital Name</label>
            <input value={newHospName} onChange={e => setNewHospName(e.target.value)} placeholder="e.g. St. Mary's Medical Center"
              style={{ width: "100%", boxSizing: "border-box", background: "rgba(255,255,255,0.08)", border: "1px solid rgba(255,255,255,0.2)", borderRadius: 12, padding: "12px 14px", color: "#fff", fontSize: 13, outline: "none", marginBottom: 14, colorScheme: "dark" }} />
            <label style={{ color: "rgba(255,255,255,0.45)", fontSize: 11, fontWeight: 600, letterSpacing: 1, textTransform: "uppercase", display: "block", marginBottom: 6 }}>Address</label>
            <input value={newHospAddr} onChange={e => setNewHospAddr(e.target.value)} placeholder="123 Main St, City, State"
              style={{ width: "100%", boxSizing: "border-box", background: "rgba(255,255,255,0.08)", border: "1px solid rgba(255,255,255,0.2)", borderRadius: 12, padding: "12px 14px", color: "#fff", fontSize: 13, outline: "none", marginBottom: geocodeError ? 8 : 16, colorScheme: "dark" }} />
            {geocodeError && <div style={{ color: "#ff5252", fontSize: 12, marginBottom: 12 }}>⚠ {geocodeError}</div>}
            <div style={{ display: "flex", gap: 10 }}>
              <button onClick={() => { setActiveModal("hospitals"); setGeocodeError(""); }} style={{ flex: 1, padding: "12px 0", borderRadius: 12, border: "1px solid rgba(255,255,255,0.15)", background: "transparent", color: "rgba(255,255,255,0.5)", fontWeight: 600, fontSize: 14, cursor: "pointer" }}>Cancel</button>
              <button onClick={geocodeAddress} disabled={geocoding}
                style={{ flex: 2, padding: "12px 0", borderRadius: 12, border: "none", background: geocoding ? "rgba(255,255,255,0.1)" : "linear-gradient(135deg, #00c9ff, #92fe9d)", color: geocoding ? "rgba(255,255,255,0.3)" : "#0f2027", fontWeight: 700, fontSize: 14, cursor: geocoding ? "not-allowed" : "pointer" }}>
                {geocoding ? "Looking up…" : "Save Location"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Header ── */}
      <div style={{ width: "100%", maxWidth: 430, padding: "52px 20px 0", boxSizing: "border-box" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div style={{ width: 38, height: 38, borderRadius: 10, background: "linear-gradient(135deg, #00c9ff, #92fe9d)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20, boxShadow: "0 4px 15px rgba(0,201,255,0.35)" }}>🏥</div>
            <div>
              <div style={{ color: "#fff", fontSize: 22, fontWeight: 700, letterSpacing: -0.5 }}>Time Tracker</div>
              <div style={{ color: "rgba(255,255,255,0.45)", fontSize: 12, fontWeight: 500, letterSpacing: 0.5 }}>PHYSICIAN LOG</div>
            </div>
          </div>
          <button onClick={() => { setSheetUrlInput(sheetUrl); setActiveModal("sheet"); }} style={{ background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 20, padding: "7px 13px", cursor: "pointer", display: "flex", alignItems: "center", gap: 7 }}>
            <div style={{ width: 7, height: 7, borderRadius: "50%", background: syncDot, boxShadow: `0 0 6px ${syncDot}`, animation: syncStatus === "syncing" ? "blink 0.7s infinite" : "none" }} />
            <span style={{ color: "rgba(255,255,255,0.55)", fontSize: 11, fontWeight: 600 }}>{syncLabel}</span>
          </button>
        </div>

        {/* Status badges row */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 4 }}>
          {lastEntry && (
            <div style={{ background: isClockedIn ? "rgba(0,230,118,0.15)" : "rgba(255,82,82,0.15)", border: `1px solid ${isClockedIn ? "rgba(0,230,118,0.4)" : "rgba(255,82,82,0.4)"}`, borderRadius: 20, padding: "6px 14px", display: "inline-flex", alignItems: "center", gap: 6 }}>
              <div style={{ width: 7, height: 7, borderRadius: "50%", background: isClockedIn ? "#00e676" : "#ff5252", boxShadow: `0 0 6px ${isClockedIn ? "#00e676" : "#ff5252"}`, animation: isClockedIn ? "blink 2s infinite" : "none" }} />
              <span style={{ color: isClockedIn ? "#00e676" : "#ff5252", fontSize: 12, fontWeight: 600 }}>
                {isClockedIn ? "Clocked In" : "Clocked Out"} · {locationDisplayName(lastEntry.location)}
              </span>
            </div>
          )}
          {pendingQueue.length > 0 && (
            <div style={{ background: "rgba(255,214,0,0.1)", border: "1px solid rgba(255,214,0,0.3)", borderRadius: 20, padding: "6px 14px", display: "inline-flex", alignItems: "center", gap: 6 }}>
              <span style={{ color: "#ffd600", fontSize: 12, fontWeight: 600 }}>⚠ {pendingQueue.length} unsynced</span>
            </div>
          )}
        </div>
      </div>

      {/* ── Main Card ── */}
      <div style={{ width: "100%", maxWidth: 430, margin: "16px 0 0", padding: "0 16px", boxSizing: "border-box" }}>
        <div style={{ background: "rgba(255,255,255,0.07)", backdropFilter: "blur(20px)", borderRadius: 24, border: "1px solid rgba(255,255,255,0.12)", padding: "22px 20px", boxShadow: "0 20px 60px rgba(0,0,0,0.4)" }}>

          {/* Date & Time */}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 18 }}>
            <div>
              <label style={{ color: "rgba(255,255,255,0.5)", fontSize: 11, fontWeight: 600, letterSpacing: 1, textTransform: "uppercase", display: "block", marginBottom: 6 }}>Date</label>
              <input type="date" value={date} onChange={e => setDate(e.target.value)} style={{ width: "100%", boxSizing: "border-box", background: "rgba(255,255,255,0.08)", border: "1px solid rgba(255,255,255,0.15)", borderRadius: 12, padding: "11px 12px", color: "#fff", fontSize: 14, fontWeight: 500, outline: "none", cursor: "pointer", colorScheme: "dark" }} />
            </div>
            <div>
              <label style={{ color: "rgba(255,255,255,0.5)", fontSize: 11, fontWeight: 600, letterSpacing: 1, textTransform: "uppercase", display: "block", marginBottom: 6 }}>Time</label>
              <input type="time" value={time} onChange={e => setTime(e.target.value)} style={{ width: "100%", boxSizing: "border-box", background: "rgba(255,255,255,0.08)", border: "1px solid rgba(255,255,255,0.15)", borderRadius: 12, padding: "11px 12px", color: "#fff", fontSize: 14, fontWeight: 500, outline: "none", cursor: "pointer", colorScheme: "dark" }} />
            </div>
          </div>

          {/* Location toggle */}
          <div style={{ marginBottom: 18 }}>
            <label style={{ color: "rgba(255,255,255,0.5)", fontSize: 11, fontWeight: 600, letterSpacing: 1, textTransform: "uppercase", display: "block", marginBottom: 8 }}>
              Location {isClockedIn && <span style={{ color: "rgba(255,255,255,0.25)", fontWeight: 500, fontSize: 10 }}>· LOCKED</span>}
            </label>
            <div style={{ display: "grid", gridTemplateColumns: `repeat(${Math.min(hospitals.length + 1, 3)}, 1fr)`, gap: 8 }}>
              {/* Charts always available */}
              {(() => {
                const allLocs = [...hospitals.map(h => ({ key: h.name, label: h.name, icon: "🏥" })), { key: "charts", label: "Charts", icon: "📋" }];
                return allLocs.map(loc => {
                  const isSelected = location === loc.key;
                  const isLocked = isClockedIn && loc.key !== lastEntry?.location;
                  return (
                    <button key={loc.key} onClick={() => { if (!isClockedIn) setLocation(loc.key); }} disabled={isLocked}
                      style={{ padding: "11px 6px", borderRadius: 14, border: isSelected ? "1.5px solid rgba(0,201,255,0.6)" : "1.5px solid rgba(255,255,255,0.1)", background: isSelected ? "linear-gradient(135deg, rgba(0,201,255,0.2), rgba(146,254,157,0.15))" : isLocked ? "rgba(255,255,255,0.02)" : "rgba(255,255,255,0.05)", color: isLocked ? "rgba(255,255,255,0.15)" : isSelected ? "#fff" : "rgba(255,255,255,0.45)", fontWeight: 600, fontSize: 12, cursor: isClockedIn ? "not-allowed" : "pointer", transition: "all 0.2s", opacity: isLocked ? 0.4 : 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
                      <span style={{ fontSize: 18 }}>{loc.icon}</span>
                      <span style={{ fontSize: 11, lineHeight: 1.2, textAlign: "center" }}>{loc.label}{isClockedIn && isSelected ? " 🔒" : ""}</span>
                    </button>
                  );
                });
              })()}
            </div>
            {hospitals.length === 0 && (
              <div style={{ marginTop: 8, color: "rgba(255,255,255,0.3)", fontSize: 12 }}>
                No hospitals set up yet. <button onClick={() => setActiveModal("hospitals")} style={{ background: "none", border: "none", color: "#00c9ff", fontSize: 12, cursor: "pointer", padding: 0, textDecoration: "underline" }}>Add hospitals →</button>
              </div>
            )}
          </div>

          {/* Clock Buttons */}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <button onClick={() => !isClockedIn && logEntryManual("Clock In")} disabled={isClockedIn}
              style={{ padding: "16px 0", borderRadius: 16, border: "none", background: isClockedIn ? "rgba(255,255,255,0.08)" : "linear-gradient(135deg, #00c9ff, #92fe9d)", color: isClockedIn ? "rgba(255,255,255,0.25)" : "#0f2027", fontWeight: 700, fontSize: 16, cursor: isClockedIn ? "not-allowed" : "pointer", boxShadow: isClockedIn ? "none" : "0 6px 25px rgba(0,201,255,0.4)", transition: "all 0.2s", letterSpacing: -0.3 }}
              onMouseDown={e => { if (!isClockedIn) e.currentTarget.style.transform = "scale(0.96)"; }}
              onMouseUp={e => e.currentTarget.style.transform = "scale(1)"}>
              Clock In
            </button>
            <button onClick={() => isClockedIn && logEntryManual("Clock Out")} disabled={!isClockedIn}
              style={{ padding: "16px 0", borderRadius: 16, border: "none", background: !isClockedIn ? "rgba(255,255,255,0.08)" : "linear-gradient(135deg, #ff6b6b, #ffa07a)", color: !isClockedIn ? "rgba(255,255,255,0.25)" : "#fff", fontWeight: 700, fontSize: 16, cursor: !isClockedIn ? "not-allowed" : "pointer", boxShadow: !isClockedIn ? "none" : "0 6px 25px rgba(255,107,107,0.4)", transition: "all 0.2s", letterSpacing: -0.3 }}
              onMouseDown={e => { if (isClockedIn) e.currentTarget.style.transform = "scale(0.96)"; }}
              onMouseUp={e => e.currentTarget.style.transform = "scale(1)"}>
              Clock Out
            </button>
          </div>
        </div>

        {/* ── Geofencing Card ── */}
        <div style={{ marginTop: 12, background: "rgba(255,255,255,0.05)", backdropFilter: "blur(20px)", borderRadius: 20, border: `1px solid ${geoEnabled ? "rgba(0,201,255,0.2)" : "rgba(255,255,255,0.08)"}`, padding: "16px 18px" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <div style={{ width: 8, height: 8, borderRadius: "50%", background: geoDot, boxShadow: `0 0 8px ${geoDot}`, animation: geoStatus === "watching" ? "blink 2s infinite" : "none" }} />
              <div>
                <div style={{ color: geoEnabled ? "#fff" : "rgba(255,255,255,0.4)", fontSize: 13, fontWeight: 600 }}>{geoLabel}</div>
                {nearbyHospital && <div style={{ color: "rgba(0,230,118,0.8)", fontSize: 11, marginTop: 2 }}>Auto clock-in active</div>}
                {geoEnabled && !nearbyHospital && geoStatus === "watching" && (
                  <div style={{ color: "rgba(255,255,255,0.3)", fontSize: 11, marginTop: 2 }}>Not near any hospital</div>
                )}
                {geoStatus === "error" && <div style={{ color: "#ff5252", fontSize: 11, marginTop: 2 }}>Check location permissions</div>}
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <button onClick={() => setActiveModal("hospitals")} style={{ background: "rgba(255,255,255,0.08)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 10, padding: "6px 12px", color: "rgba(255,255,255,0.6)", fontSize: 12, fontWeight: 600, cursor: "pointer" }}>
                🏥 {hospitals.length}/3
              </button>
              {/* Toggle switch */}
              <div onClick={toggleGeo} style={{ width: 46, height: 26, borderRadius: 13, background: geoEnabled ? "linear-gradient(135deg, #00c9ff, #92fe9d)" : "rgba(255,255,255,0.12)", cursor: "pointer", position: "relative", transition: "all 0.25s", flexShrink: 0 }}>
                <div style={{ position: "absolute", top: 3, left: geoEnabled ? 23 : 3, width: 20, height: 20, borderRadius: "50%", background: "#fff", boxShadow: "0 2px 6px rgba(0,0,0,0.3)", transition: "left 0.25s" }} />
              </div>
            </div>
          </div>
          {currentPos && geoEnabled && (
            <div style={{ marginTop: 10, color: "rgba(255,255,255,0.25)", fontSize: 11 }}>
              GPS: {currentPos.lat.toFixed(5)}, {currentPos.lon.toFixed(5)}
              {hospitals.length > 0 && " · " + hospitals.map(h => `${h.name} ${Math.round(distMeters(currentPos.lat, currentPos.lon, h.lat, h.lon))}m`).join(" · ")}
            </div>
          )}
        </div>

        {/* Monthly Tally */}
        <div style={{ marginTop: 12, background: "rgba(255,255,255,0.05)", backdropFilter: "blur(20px)", borderRadius: 20, border: "1px solid rgba(255,255,255,0.1)", padding: "18px 20px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div>
            <div style={{ color: "rgba(255,255,255,0.45)", fontSize: 11, fontWeight: 600, letterSpacing: 1, textTransform: "uppercase", marginBottom: 4 }}>{currentMonthName} Total</div>
            <div style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
              <span style={{ color: "#fff", fontSize: 36, fontWeight: 700, letterSpacing: -1, lineHeight: 1 }}>{monthHours}</span>
              <span style={{ color: "rgba(255,255,255,0.5)", fontSize: 14 }}>hr</span>
              <span style={{ color: "#fff", fontSize: 28, fontWeight: 600, letterSpacing: -0.5, lineHeight: 1 }}>{String(monthMins).padStart(2, "0")}</span>
              <span style={{ color: "rgba(255,255,255,0.5)", fontSize: 14 }}>min</span>
            </div>
          </div>
          <div style={{ width: 52, height: 52, borderRadius: "50%", background: "linear-gradient(135deg, rgba(0,201,255,0.2), rgba(146,254,157,0.15))", border: "1.5px solid rgba(0,201,255,0.3)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 22 }}>⏱</div>
        </div>

        {/* Log */}
        {entries.length > 0 && (
          <div style={{ marginTop: 24 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14, paddingLeft: 4 }}>
              <span style={{ color: "rgba(255,255,255,0.6)", fontSize: 13, fontWeight: 600, letterSpacing: 0.5 }}>ALL ENTRIES ({entries.length})</span>
              <button onClick={exportCSV} style={{ background: "rgba(0,201,255,0.15)", border: "1px solid rgba(0,201,255,0.3)", borderRadius: 10, padding: "6px 14px", color: "#00c9ff", fontSize: 12, fontWeight: 600, cursor: "pointer", display: "flex", alignItems: "center", gap: 5 }}>⬇ Export CSV</button>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {entries.map(entry => (
                <div key={entry.id} style={{ background: "rgba(255,255,255,0.06)", backdropFilter: "blur(10px)", borderRadius: 16, border: "1px solid rgba(255,255,255,0.09)", padding: "14px 16px", display: "flex", alignItems: "center", gap: 14 }}>
                  <div style={{ width: 40, height: 40, borderRadius: 12, flexShrink: 0, background: entry.type === "Clock In" ? "rgba(0,230,118,0.15)" : "rgba(255,82,82,0.15)", border: `1px solid ${entry.type === "Clock In" ? "rgba(0,230,118,0.3)" : "rgba(255,82,82,0.3)"}`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 18 }}>
                    {entry.location === "charts" ? "📋" : "🏥"}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span style={{ color: entry.type === "Clock In" ? "#00e676" : "#ff5252", fontSize: 13, fontWeight: 700 }}>{entry.type}</span>
                      <span style={{ color: "rgba(255,255,255,0.4)", fontSize: 11, fontWeight: 500, background: "rgba(255,255,255,0.07)", borderRadius: 6, padding: "1px 7px" }}>{locationDisplayName(entry.location)}</span>
                    </div>
                    <div style={{ color: "rgba(255,255,255,0.5)", fontSize: 12, marginTop: 2 }}>{entry.displayDate} · {entry.displayTime}</div>
                  </div>
                  <button onClick={() => deleteEntry(entry.id)} style={{ background: "none", border: "none", color: "rgba(255,255,255,0.2)", fontSize: 18, cursor: "pointer", padding: "4px 6px", borderRadius: 8, flexShrink: 0 }}>×</button>
                </div>
              ))}
            </div>
          </div>
        )}
        {entries.length === 0 && (
          <div style={{ textAlign: "center", marginTop: 40, color: "rgba(255,255,255,0.2)", fontSize: 14 }}>No entries yet. Clock in to get started.</div>
        )}
      </div>

      <style>{`
        @keyframes blink { 0%, 100% { opacity: 1; } 50% { opacity: 0.3; } }
        input[type="date"]::-webkit-calendar-picker-indicator,
        input[type="time"]::-webkit-calendar-picker-indicator { filter: invert(1) opacity(0.4); cursor: pointer; }
        input::placeholder { color: rgba(255,255,255,0.2); }
      `}</style>
    </div>
  );
}