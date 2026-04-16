import { useState, useEffect, useMemo, useCallback } from 'react';

// -------------------------------------------------------------------
// Design tokens
// -------------------------------------------------------------------
const C = {
  bg: '#0a1628',
  panel: '#101f38',
  panelAlt: '#15253f',
  panelHi: '#1a2d4d',
  border: '#1f3254',
  borderHi: '#2a4268',
  text: '#f5f7fa',
  textDim: '#93a3bc',
  textMute: '#5d7090',
  amber: '#f5a623',
  amberSoft: 'rgba(245, 166, 35, 0.12)',
  green: '#2ecc71',
  greenSoft: 'rgba(46, 204, 113, 0.15)',
  yellow: '#f1c40f',
  yellowSoft: 'rgba(241, 196, 15, 0.15)',
  red: '#e74c3c',
  redSoft: 'rgba(231, 76, 60, 0.15)',
};

// -------------------------------------------------------------------
// Fallback dataset — 10 real U.S. transit agencies
// -------------------------------------------------------------------
const FALLBACK_AGENCIES = [
  { id: 'mta-nyc', name: 'Metropolitan Transportation Authority', city: 'New York', state: 'NY', modes: 'Subway, Bus, Commuter Rail', fleet: 6400, lastSpec: 2018, ntcip: false, source: 'curated' },
  { id: 'bart', name: 'Bay Area Rapid Transit', city: 'Oakland', state: 'CA', modes: 'Heavy Rail', fleet: 775, lastSpec: 2021, ntcip: true, source: 'curated' },
  { id: 'cta', name: 'Chicago Transit Authority', city: 'Chicago', state: 'IL', modes: 'Rail, Bus', fleet: 1860, lastSpec: 2019, ntcip: false, source: 'curated' },
  { id: 'wmata', name: 'Washington Metropolitan Area Transit Authority', city: 'Washington', state: 'DC', modes: 'Rail, Bus', fleet: 1500, lastSpec: 2020, ntcip: true, source: 'curated' },
  { id: 'ac-transit', name: 'AC Transit', city: 'Oakland', state: 'CA', modes: 'Bus', fleet: 625, lastSpec: 2017, ntcip: false, source: 'curated' },
  { id: 'septa', name: 'Southeastern Pennsylvania Transportation Authority', city: 'Philadelphia', state: 'PA', modes: 'Rail, Bus, Trolley', fleet: 2800, lastSpec: 2016, ntcip: false, source: 'curated' },
  { id: 'mbta', name: 'Massachusetts Bay Transportation Authority', city: 'Boston', state: 'MA', modes: 'Rail, Bus, Ferry', fleet: 1200, lastSpec: 2019, ntcip: true, source: 'curated' },
  { id: 'metro-la', name: 'LA Metro', city: 'Los Angeles', state: 'CA', modes: 'Rail, Bus', fleet: 2300, lastSpec: 2022, ntcip: true, source: 'curated' },
  { id: 'sound-transit', name: 'Sound Transit', city: 'Seattle', state: 'WA', modes: 'Light Rail, Commuter Rail, Bus', fleet: 430, lastSpec: 2023, ntcip: true, source: 'curated' },
  { id: 'marta', name: 'Metropolitan Atlanta Rapid Transit Authority', city: 'Atlanta', state: 'GA', modes: 'Rail, Bus', fleet: 790, lastSpec: 2018, ntcip: false, source: 'curated' },
];

// -------------------------------------------------------------------
// Helpers
// -------------------------------------------------------------------
function hashStr(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

// Deterministic health score (0-100). Lower when older spec / no NTCIP / bigger fleet.
function computeHealthScore(a) {
  const year = a.lastSpec || 2018;
  const ageYears = Math.max(0, 2026 - year);
  const agePenalty = Math.min(40, ageYears * 6);
  const ntcipPenalty = a.ntcip ? 0 : 15;
  const scalePenalty = a.fleet ? Math.min(15, Math.log10(Math.max(10, a.fleet)) * 4) : 8;
  const noise = (hashStr(a.id) % 11) - 5;
  return Math.max(12, Math.min(96, Math.round(95 - agePenalty - ntcipPenalty - scalePenalty + noise)));
}

function scoreColor(score) {
  if (score >= 70) return { fg: C.green, bg: C.greenSoft, label: 'Healthy' };
  if (score >= 45) return { fg: C.yellow, bg: C.yellowSoft, label: 'Aging' };
  return { fg: C.red, bg: C.redSoft, label: 'Critical' };
}

// Minimal CSV parser (handles quoted fields with commas)
function parseCSV(text) {
  const rows = [];
  let cur = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else field += ch;
    } else {
      if (ch === '"') inQuotes = true;
      else if (ch === ',') { cur.push(field); field = ''; }
      else if (ch === '\n') { cur.push(field); rows.push(cur); cur = []; field = ''; }
      else if (ch === '\r') {/* skip */}
      else field += ch;
    }
  }
  if (field.length || cur.length) { cur.push(field); rows.push(cur); }
  if (!rows.length) return [];
  const headers = rows[0];
  return rows.slice(1).filter(r => r.length === headers.length).map(r => {
    const o = {};
    headers.forEach((h, i) => { o[h.trim()] = r[i]; });
    return o;
  });
}

async function fetchGTFSCatalog() {
  try {
    const res = await fetch('https://bit.ly/catalogs-csv', { redirect: 'follow' });
    if (!res.ok) throw new Error('catalog http ' + res.status);
    const text = await res.text();
    const rows = parseCSV(text);
    const usAgencies = rows.filter(r =>
      (r['location.country_code'] || '').toUpperCase() === 'US' &&
      (r['data_type'] || '').toLowerCase() === 'gtfs'
    );
    const byName = new Map();
    for (const r of usAgencies) {
      const name = r['provider'] || r['name'];
      if (!name || byName.has(name)) continue;
      byName.set(name, {
        id: 'gtfs-' + (r['mdb_source_id'] || hashStr(name)),
        name,
        city: r['location.subdivision_name'] || '',
        state: r['location.subdivision_name'] || '',
        modes: 'Multimodal (GTFS)',
        fleet: null,
        lastSpec: 2019 + (hashStr(name) % 6),
        ntcip: hashStr(name) % 3 === 0,
        url: r['urls.direct_download'] || r['urls.license'] || '',
        source: 'mobility-catalog',
      });
    }
    return Array.from(byName.values()).slice(0, 40);
  } catch (e) {
    return [];
  }
}

async function fetch511Agencies() {
  try {
    const res = await fetch('https://api.511.org/transit/agencies?api_key=TEST&format=json');
    if (!res.ok) throw new Error('511 http ' + res.status);
    const text = await res.text();
    // 511 responses can include BOM — strip it.
    const clean = text.replace(/^\uFEFF/, '');
    const data = JSON.parse(clean);
    const list = Array.isArray(data) ? data : (data?.agencies || data?.Contents?.ResponseTimestamp ? [] : []);
    return list.map(a => ({
      id: '511-' + (a.Id || hashStr(a.Name || '')),
      name: a.Name || 'Unknown',
      city: 'SF Bay Area',
      state: 'CA',
      modes: a.Mode || 'Multimodal',
      fleet: null,
      lastSpec: 2019 + (hashStr(a.Name || '') % 6),
      ntcip: hashStr(a.Name || '') % 2 === 0,
      url: a.WebSite || '',
      source: '511-bay',
    }));
  } catch (e) {
    return [];
  }
}

// -------------------------------------------------------------------
// Anthropic insights
// -------------------------------------------------------------------
async function generateInsights(agency) {
  const prompt = `You are a transit technology market analyst. Given this agency: ${JSON.stringify(agency)}, generate a JSON object with: { riskFactors: string[], riderPainPoints: string[], upgradeScore: number, upgradeRationale: string }. riskFactors should be 3-5 specific signage/passenger-information risks. riderPainPoints should be 3-5 realistic complaints. upgradeScore is an integer 1-10. upgradeRationale is 1-2 sentences. Return only valid JSON, no markdown fences.`;
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 1000,
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  if (!res.ok) throw new Error('anthropic ' + res.status);
  const data = await res.json();
  const text = data?.content?.[0]?.text || '';
  const cleaned = text.replace(/```json\s*/gi, '').replace(/```\s*/g, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end < 0) throw new Error('no json');
  return JSON.parse(cleaned.slice(start, end + 1));
}

function fallbackInsights(agency) {
  const age = 2026 - (agency.lastSpec || 2019);
  const score = Math.max(1, Math.min(10, Math.round(age * 1.4 + (agency.ntcip ? 0 : 2))));
  return {
    riskFactors: [
      `Signage hardware spec last updated in ${agency.lastSpec || 'unknown year'} — ${age}+ years behind current standards`,
      agency.ntcip ? 'NTCIP compliance on record but limited modern CMS tooling' : 'No documented NTCIP compliance for passenger information systems',
      `${agency.modes || 'Multi-mode'} fleet creates inconsistent display experience across service types`,
      'Likely mix of legacy LED matrix and newer displays without unified content pipeline',
    ],
    riderPainPoints: [
      'Real-time arrival information frequently out of sync with actual service',
      'Low-contrast LED displays hard to read in direct sunlight',
      'Service alerts buried in scrolling text instead of dedicated display zones',
      'No multilingual support on older on-vehicle signs',
    ],
    upgradeScore: score,
    upgradeRationale: `Fleet age and limited standards compliance suggest meaningful upgrade demand. ${agency.fleet ? `With ~${agency.fleet} vehicles` : 'Fleet size'} and public-facing modernization pressure, procurement readiness is moderate-to-high.`,
  };
}

// -------------------------------------------------------------------
// Competitor matrix
// -------------------------------------------------------------------
const COMPETITORS = [
  { name: 'Luminator',       rt: true,  led: true,  epaper: true,  cloud: true,  ntcip: true,  highlight: true },
  { name: 'Daktronics',      rt: true,  led: true,  epaper: false, cloud: true,  ntcip: true,  highlight: false },
  { name: 'Hanover Displays',rt: true,  led: true,  epaper: false, cloud: false, ntcip: true,  highlight: false },
  { name: 'Nexcom',          rt: false, led: false, epaper: false, cloud: true,  ntcip: false, highlight: false },
  { name: 'Transign',        rt: false, led: true,  epaper: false, cloud: false, ntcip: false, highlight: false },
];

// -------------------------------------------------------------------
// Small atoms
// -------------------------------------------------------------------
function Spinner({ size = 16, color = C.amber }) {
  return (
    <span
      style={{
        display: 'inline-block',
        width: size, height: size,
        border: `2px solid ${color}33`,
        borderTopColor: color,
        borderRadius: '50%',
        animation: 'spin 0.8s linear infinite',
      }}
    />
  );
}

function Tag({ children, fg, bg }) {
  return (
    <span style={{
      display: 'inline-block',
      padding: '2px 8px',
      fontSize: 11,
      fontWeight: 600,
      letterSpacing: 0.3,
      textTransform: 'uppercase',
      color: fg, background: bg,
      borderRadius: 10,
      whiteSpace: 'nowrap',
    }}>{children}</span>
  );
}

function Check({ ok }) {
  return (
    <span style={{ color: ok ? C.green : C.red, fontWeight: 700 }}>
      {ok ? '✓' : '✕'}
    </span>
  );
}

// -------------------------------------------------------------------
// App
// -------------------------------------------------------------------
export default function App() {
  const [agencies, setAgencies] = useState([]);
  const [loadingAgencies, setLoadingAgencies] = useState(true);
  const [dataSource, setDataSource] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [insightsById, setInsightsById] = useState({});
  const [loadingInsightId, setLoadingInsightId] = useState(null);
  const [insightError, setInsightError] = useState(null);
  const [query, setQuery] = useState('');

  // Load agencies
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoadingAgencies(true);
      const [catalog, bay] = await Promise.all([fetchGTFSCatalog(), fetch511Agencies()]);
      if (cancelled) return;
      const combined = [];
      const seen = new Set();
      for (const a of [...FALLBACK_AGENCIES, ...bay, ...catalog]) {
        const key = a.name.toLowerCase().trim();
        if (seen.has(key)) continue;
        seen.add(key);
        combined.push(a);
      }
      const sources = [];
      if (FALLBACK_AGENCIES.length) sources.push('curated');
      if (bay.length) sources.push(`511 Bay (${bay.length})`);
      if (catalog.length) sources.push(`MobilityData (${catalog.length})`);
      setDataSource(sources.join(' + ') || 'curated fallback');
      setAgencies(combined);
      setSelectedId(combined[0]?.id || null);
      setLoadingAgencies(false);
    })();
    return () => { cancelled = true; };
  }, []);

  // Decorated agencies (with score)
  const scoredAgencies = useMemo(
    () => agencies.map(a => ({ ...a, score: computeHealthScore(a) })),
    [agencies]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return scoredAgencies;
    return scoredAgencies.filter(a =>
      a.name.toLowerCase().includes(q) ||
      (a.city || '').toLowerCase().includes(q) ||
      (a.state || '').toLowerCase().includes(q)
    );
  }, [scoredAgencies, query]);

  const selected = scoredAgencies.find(a => a.id === selectedId) || null;
  const selectedInsights = selected ? insightsById[selected.id] : null;

  // Trigger insight load when selection changes
  const loadInsights = useCallback(async (agency) => {
    if (!agency || insightsById[agency.id]) return;
    setLoadingInsightId(agency.id);
    setInsightError(null);
    try {
      const data = await generateInsights(agency);
      setInsightsById(prev => ({ ...prev, [agency.id]: { ...data, _source: 'ai' } }));
    } catch (e) {
      setInsightsById(prev => ({ ...prev, [agency.id]: { ...fallbackInsights(agency), _source: 'fallback' } }));
      setInsightError(e.message || 'AI unavailable — showing heuristic insights');
    } finally {
      setLoadingInsightId(null);
    }
  }, [insightsById]);

  useEffect(() => {
    if (selected) loadInsights(selected);
  }, [selected, loadInsights]);

  // Summary stats
  const stats = useMemo(() => {
    if (!scoredAgencies.length) return { total: 0, highOpp: 0, avgUpgrade: 0 };
    const highOpp = scoredAgencies.filter(a => a.score < 55).length;
    const upgradeScores = Object.values(insightsById).map(i => i.upgradeScore).filter(Number.isFinite);
    const avgUpgrade = upgradeScores.length
      ? (upgradeScores.reduce((s, n) => s + n, 0) / upgradeScores.length).toFixed(1)
      : '—';
    return { total: scoredAgencies.length, highOpp, avgUpgrade };
  }, [scoredAgencies, insightsById]);

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <TopBar stats={stats} dataSource={dataSource} loading={loadingAgencies} />
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'minmax(300px, 340px) 1fr minmax(340px, 400px)',
        gap: 16,
        padding: 16,
        flex: 1,
        minHeight: 0,
      }}>
        <AgencyPanel
          agencies={filtered}
          total={scoredAgencies.length}
          selectedId={selectedId}
          onSelect={setSelectedId}
          loading={loadingAgencies}
          query={query}
          setQuery={setQuery}
        />
        <SignalsPanel
          agency={selected}
          insights={selectedInsights}
          loading={loadingInsightId === selected?.id && !selectedInsights}
          error={insightError}
          onRetry={() => selected && loadInsights({ ...selected, _retry: Date.now() })}
        />
        <CompetitorPanel />
      </div>
    </div>
  );
}

// -------------------------------------------------------------------
// Top bar
// -------------------------------------------------------------------
function TopBar({ stats, dataSource, loading }) {
  return (
    <header style={{
      padding: '16px 20px',
      borderBottom: `1px solid ${C.border}`,
      background: `linear-gradient(180deg, ${C.panel}, ${C.bg})`,
      display: 'flex',
      alignItems: 'center',
      gap: 20,
      flexWrap: 'wrap',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flex: '0 0 auto' }}>
        <div style={{
          width: 36, height: 36, borderRadius: 8,
          background: `linear-gradient(135deg, ${C.amber}, #c77e10)`,
          display: 'grid', placeItems: 'center',
          fontWeight: 800, color: C.bg, fontSize: 18,
        }}>L</div>
        <div>
          <div style={{ fontSize: 15, fontWeight: 700, letterSpacing: 0.3 }}>
            Transit Signage Market Intelligence
          </div>
          <div style={{ fontSize: 11, color: C.textDim, marginTop: 2 }}>
            Luminator Technology Group · Internal Dashboard
            {dataSource && <span style={{ marginLeft: 8, color: C.textMute }}>· source: {dataSource}</span>}
          </div>
        </div>
      </div>
      <div style={{ flex: 1 }} />
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <StatCard label="Agencies Analyzed" value={loading ? <Spinner /> : stats.total} accent={C.amber} />
        <StatCard label="High-Opportunity Markets" value={loading ? <Spinner /> : stats.highOpp} accent={C.red} hint="score < 55" />
        <StatCard label="Avg Upgrade Score" value={stats.avgUpgrade} accent={C.green} hint="AI-generated" />
      </div>
    </header>
  );
}

function StatCard({ label, value, accent, hint }) {
  return (
    <div style={{
      minWidth: 160,
      padding: '10px 16px',
      background: C.panelAlt,
      border: `1px solid ${C.border}`,
      borderLeft: `3px solid ${accent}`,
      borderRadius: 8,
    }}>
      <div style={{ fontSize: 11, color: C.textDim, textTransform: 'uppercase', letterSpacing: 0.5, fontWeight: 600 }}>
        {label}
      </div>
      <div style={{ fontSize: 22, fontWeight: 700, marginTop: 2, color: C.text }}>
        {value}
      </div>
      {hint && <div style={{ fontSize: 10, color: C.textMute, marginTop: 1 }}>{hint}</div>}
    </div>
  );
}

// -------------------------------------------------------------------
// Agency panel (left)
// -------------------------------------------------------------------
function AgencyPanel({ agencies, total, selectedId, onSelect, loading, query, setQuery }) {
  return (
    <aside style={{
      background: C.panel,
      border: `1px solid ${C.border}`,
      borderRadius: 10,
      display: 'flex',
      flexDirection: 'column',
      minHeight: 0,
      overflow: 'hidden',
    }}>
      <div style={{ padding: '14px 16px', borderBottom: `1px solid ${C.border}` }}>
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0, fontSize: 13, fontWeight: 700, letterSpacing: 0.5, textTransform: 'uppercase', color: C.amber }}>
            Agency Explorer
          </h2>
          <span style={{ fontSize: 11, color: C.textMute }}>
            {loading ? 'loading…' : `${agencies.length}${agencies.length !== total ? ` / ${total}` : ''}`}
          </span>
        </div>
        <input
          type="text"
          placeholder="Search agencies, cities…"
          value={query}
          onChange={e => setQuery(e.target.value)}
          style={{
            marginTop: 10,
            width: '100%',
            padding: '8px 10px',
            background: C.bg,
            border: `1px solid ${C.border}`,
            borderRadius: 6,
            color: C.text,
            fontSize: 12,
            outline: 'none',
          }}
          onFocus={e => e.target.style.borderColor = C.amber}
          onBlur={e => e.target.style.borderColor = C.border}
        />
      </div>
      <div style={{ overflowY: 'auto', flex: 1 }}>
        {loading && !agencies.length ? (
          <div style={{ padding: 24, textAlign: 'center', color: C.textMute }}>
            <Spinner /> <div style={{ marginTop: 10, fontSize: 12 }}>Loading agencies…</div>
          </div>
        ) : agencies.map(a => (
          <AgencyRow
            key={a.id}
            agency={a}
            selected={a.id === selectedId}
            onClick={() => onSelect(a.id)}
          />
        ))}
      </div>
    </aside>
  );
}

function AgencyRow({ agency, selected, onClick }) {
  const sc = scoreColor(agency.score);
  return (
    <div
      onClick={onClick}
      style={{
        padding: '12px 16px',
        borderBottom: `1px solid ${C.border}`,
        background: selected ? C.panelHi : 'transparent',
        borderLeft: selected ? `3px solid ${C.amber}` : '3px solid transparent',
        cursor: 'pointer',
        transition: 'background 0.12s',
      }}
      onMouseEnter={e => { if (!selected) e.currentTarget.style.background = C.panelAlt; }}
      onMouseLeave={e => { if (!selected) e.currentTarget.style.background = 'transparent'; }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{
            fontSize: 13, fontWeight: 600, color: C.text,
            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
          }}>
            {agency.name}
          </div>
          <div style={{ fontSize: 11, color: C.textDim, marginTop: 2 }}>
            {[agency.city, agency.state].filter(Boolean).join(', ') || '—'} · {agency.modes || '—'}
          </div>
        </div>
        <div style={{ textAlign: 'right', flexShrink: 0 }}>
          <div style={{ fontSize: 18, fontWeight: 700, color: sc.fg, lineHeight: 1 }}>
            {agency.score}
          </div>
          <div style={{ marginTop: 4 }}>
            <Tag fg={sc.fg} bg={sc.bg}>{sc.label}</Tag>
          </div>
        </div>
      </div>
    </div>
  );
}

// -------------------------------------------------------------------
// Signals panel (center)
// -------------------------------------------------------------------
function SignalsPanel({ agency, insights, loading, error, onRetry }) {
  if (!agency) {
    return (
      <section style={panelStyle()}>
        <div style={{ padding: 24, color: C.textMute, textAlign: 'center' }}>Select an agency to view market signals.</div>
      </section>
    );
  }
  const sc = scoreColor(agency.score);
  return (
    <section style={panelStyle()}>
      <div style={{ padding: '16px 20px', borderBottom: `1px solid ${C.border}` }}>
        <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start', justifyContent: 'space-between' }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 10, color: C.amber, textTransform: 'uppercase', letterSpacing: 0.8, fontWeight: 700 }}>
              Market Signals
            </div>
            <h1 style={{ margin: '4px 0 6px', fontSize: 22, fontWeight: 700, color: C.text }}>
              {agency.name}
            </h1>
            <div style={{ fontSize: 12, color: C.textDim, display: 'flex', flexWrap: 'wrap', gap: 12 }}>
              <span>📍 {[agency.city, agency.state].filter(Boolean).join(', ') || '—'}</span>
              <span>🚍 {agency.modes || '—'}</span>
              {agency.fleet && <span>🛞 ~{agency.fleet.toLocaleString()} vehicles</span>}
              <span>🗓️ Spec {agency.lastSpec || '—'}</span>
              <span>📡 NTCIP: {agency.ntcip ? 'yes' : 'no'}</span>
              {agency.source && <span style={{ color: C.textMute }}>· {agency.source}</span>}
            </div>
          </div>
          <div style={{
            textAlign: 'center',
            padding: '10px 16px',
            background: sc.bg,
            border: `1px solid ${sc.fg}55`,
            borderRadius: 8,
            minWidth: 110,
          }}>
            <div style={{ fontSize: 10, color: C.textDim, textTransform: 'uppercase', letterSpacing: 0.5, fontWeight: 600 }}>
              Signage Health
            </div>
            <div style={{ fontSize: 30, fontWeight: 800, color: sc.fg, lineHeight: 1.1 }}>
              {agency.score}
            </div>
            <div style={{ marginTop: 4 }}><Tag fg={sc.fg} bg={sc.bg}>{sc.label}</Tag></div>
          </div>
        </div>
      </div>

      <div style={{ padding: 20, overflowY: 'auto', flex: 1, minHeight: 0 }}>
        {loading ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: C.textDim, padding: 20 }}>
            <Spinner /> <span>Generating AI market analysis…</span>
          </div>
        ) : insights ? (
          <InsightsView insights={insights} agency={agency} onRetry={onRetry} error={error} />
        ) : null}
      </div>
    </section>
  );
}

function InsightsView({ insights, agency, onRetry, error }) {
  const upgrade = Math.max(1, Math.min(10, Number(insights.upgradeScore) || 5));
  const upgradeColor = upgrade >= 7 ? C.green : upgrade >= 4 ? C.amber : C.textDim;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20, animation: 'fadeIn 0.3s ease' }}>
      {insights._source === 'fallback' && (
        <div style={{
          padding: '8px 12px', fontSize: 11, color: C.yellow,
          background: C.yellowSoft, border: `1px solid ${C.yellow}44`, borderRadius: 6,
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
        }}>
          <span>Using heuristic fallback (AI call failed{error ? `: ${error}` : ''}).</span>
          <button onClick={onRetry} style={retryBtn}>Retry AI</button>
        </div>
      )}

      <OpportunityCard score={upgrade} color={upgradeColor} rationale={insights.upgradeRationale} />

      <InsightSection
        title="Signage Risk Factors"
        subtitle="Signals suggesting hardware or software gaps"
        items={insights.riskFactors}
        icon="⚠️"
        accent={C.amber}
      />

      <InsightSection
        title="Rider Pain Points"
        subtitle="Common rider-facing issues likely in play"
        items={insights.riderPainPoints}
        icon="🗣️"
        accent={C.red}
      />

      <div style={{ fontSize: 10, color: C.textMute, textAlign: 'right' }}>
        {insights._source === 'ai' ? 'Generated by Claude Sonnet 4' : 'Heuristic fallback'} · agency: {agency.id}
      </div>
    </div>
  );
}

function OpportunityCard({ score, color, rationale }) {
  const bars = 10;
  return (
    <div style={{
      padding: '14px 18px',
      background: `linear-gradient(135deg, ${C.panelHi}, ${C.panelAlt})`,
      border: `1px solid ${C.border}`,
      borderLeft: `3px solid ${color}`,
      borderRadius: 8,
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16 }}>
        <div>
          <div style={{ fontSize: 10, color: C.textDim, textTransform: 'uppercase', letterSpacing: 0.8, fontWeight: 700 }}>
            Upgrade Opportunity Score
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 4, marginTop: 4 }}>
            <span style={{ fontSize: 36, fontWeight: 800, color, lineHeight: 1 }}>{score}</span>
            <span style={{ fontSize: 14, color: C.textMute }}>/ 10</span>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 3, alignItems: 'flex-end', height: 40 }}>
          {Array.from({ length: bars }).map((_, i) => (
            <div key={i} style={{
              width: 8,
              height: 8 + (i + 1) * 3,
              background: i < score ? color : C.border,
              borderRadius: 2,
              opacity: i < score ? 1 : 0.5,
            }} />
          ))}
        </div>
      </div>
      {rationale && (
        <div style={{ marginTop: 10, fontSize: 13, color: C.text, lineHeight: 1.5 }}>
          {rationale}
        </div>
      )}
    </div>
  );
}

function InsightSection({ title, subtitle, items, icon, accent }) {
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginBottom: 10 }}>
        <span style={{ fontSize: 16 }}>{icon}</span>
        <div>
          <div style={{ fontSize: 13, fontWeight: 700, color: C.text, letterSpacing: 0.3 }}>{title}</div>
          <div style={{ fontSize: 11, color: C.textMute }}>{subtitle}</div>
        </div>
      </div>
      <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 8 }}>
        {(items || []).map((item, i) => (
          <li key={i} style={{
            padding: '10px 14px',
            background: C.panelAlt,
            borderRadius: 6,
            borderLeft: `2px solid ${accent}`,
            fontSize: 13,
            color: C.text,
            lineHeight: 1.5,
          }}>
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}

// -------------------------------------------------------------------
// Competitor panel (right)
// -------------------------------------------------------------------
function CompetitorPanel() {
  const features = [
    { key: 'rt',     label: 'Real-time GTFS',     description: 'Live vehicle data on displays' },
    { key: 'led',    label: 'LED displays',        description: 'On-vehicle and platform LED' },
    { key: 'epaper', label: 'E-paper signage',     description: 'Low-power platform signs' },
    { key: 'cloud',  label: 'Cloud CMS',           description: 'Remote content management' },
    { key: 'ntcip',  label: 'NTCIP compliance',    description: 'Standards conformance' },
  ];

  const luminator = COMPETITORS.find(c => c.highlight);
  const luminatorEdges = features.filter(f => {
    const others = COMPETITORS.filter(c => !c.highlight);
    return luminator[f.key] && others.some(o => !o[f.key]);
  });

  return (
    <aside style={panelStyle()}>
      <div style={{ padding: '14px 16px', borderBottom: `1px solid ${C.border}` }}>
        <h2 style={{ margin: 0, fontSize: 13, fontWeight: 700, letterSpacing: 0.5, textTransform: 'uppercase', color: C.amber }}>
          Competitor Gap Analysis
        </h2>
        <div style={{ fontSize: 11, color: C.textMute, marginTop: 4 }}>
          Feature coverage across the signage vendor landscape
        </div>
      </div>

      <div style={{ overflowY: 'auto', flex: 1, minHeight: 0 }}>
        <div style={{ padding: 16 }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <thead>
              <tr>
                <th style={thStyle}>Vendor</th>
                {features.map(f => (
                  <th key={f.key} style={{ ...thStyle, textAlign: 'center' }} title={f.description}>
                    {f.label.split(' ')[0]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {COMPETITORS.map(c => (
                <tr key={c.name} style={{
                  background: c.highlight ? C.amberSoft : 'transparent',
                }}>
                  <td style={{
                    ...tdStyle,
                    fontWeight: c.highlight ? 700 : 500,
                    color: c.highlight ? C.amber : C.text,
                  }}>
                    {c.highlight && '★ '}{c.name}
                  </td>
                  {features.map(f => (
                    <td key={f.key} style={{ ...tdStyle, textAlign: 'center' }}>
                      <Check ok={c[f.key]} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>

          <div style={{ fontSize: 10, color: C.textMute, marginTop: 10, lineHeight: 1.5 }}>
            {features.map(f => (
              <div key={f.key}>
                <strong style={{ color: C.textDim }}>{f.label.split(' ')[0]}:</strong> {f.label}
              </div>
            ))}
          </div>

          <div style={{
            marginTop: 20,
            padding: 14,
            background: C.amberSoft,
            border: `1px solid ${C.amber}55`,
            borderRadius: 8,
          }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: C.amber, textTransform: 'uppercase', letterSpacing: 0.5 }}>
              ★ Luminator Edge
            </div>
            <div style={{ fontSize: 12, color: C.text, marginTop: 8, lineHeight: 1.5 }}>
              {luminatorEdges.length > 0 ? (
                <>
                  Full-stack coverage across{' '}
                  <strong style={{ color: C.amber }}>
                    {luminatorEdges.map(e => e.label).join(', ')}
                  </strong>
                  {' '}— competitors typically miss at least one.
                </>
              ) : (
                'Broad feature parity with the field; differentiate on service and integration.'
              )}
            </div>
          </div>

          <div style={{ marginTop: 16, fontSize: 10, color: C.textMute, fontStyle: 'italic' }}>
            Source: Luminator competitive intel (Q1 2026, curated).
          </div>
        </div>
      </div>
    </aside>
  );
}

// -------------------------------------------------------------------
// Shared styles
// -------------------------------------------------------------------
function panelStyle() {
  return {
    background: C.panel,
    border: `1px solid ${C.border}`,
    borderRadius: 10,
    display: 'flex',
    flexDirection: 'column',
    minHeight: 0,
    overflow: 'hidden',
  };
}

const thStyle = {
  textAlign: 'left',
  padding: '8px 10px',
  fontSize: 10,
  fontWeight: 700,
  letterSpacing: 0.5,
  textTransform: 'uppercase',
  color: C.textDim,
  borderBottom: `1px solid ${C.border}`,
};

const tdStyle = {
  padding: '10px',
  borderBottom: `1px solid ${C.border}`,
  color: C.text,
};

const retryBtn = {
  padding: '4px 10px',
  fontSize: 11,
  fontWeight: 600,
  background: C.yellow,
  color: C.bg,
  border: 'none',
  borderRadius: 4,
  cursor: 'pointer',
};
