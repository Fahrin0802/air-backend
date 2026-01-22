import express from "express";
import dotenv from "dotenv";
import fetch from "node-fetch";

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;
const OPENAQ_API_KEY = process.env.OPENAQ_API_KEY;

if (!OPENAQ_API_KEY) {
  console.error("Missing OPENAQ_API_KEY in .env");
  process.exit(1);
}

async function fetchJson(url, options = {}) {
  const res = await fetch(url, options);
  const text = await res.text();

  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${res.statusText}\n${text}`);
  }

  return text ? JSON.parse(text) : null;
}

// --- 1) Health ---
app.get("/health", (req, res) => {
  res.json({ ok: true });
});

// --- 2) Geocode (address -> lat/lon) ---
async function geocodeAddress(address) {
  const url =
    "https://nominatim.openstreetmap.org/search?format=json&q=" +
    encodeURIComponent(address);

  const data = await fetchJson(url, {
    headers: {
      "User-Agent": "air-quality-learning-app/1.0"
    }
  });

  if (!Array.isArray(data) || data.length === 0) {
    throw new Error("Address not found");
  }

  return {
    lat: parseFloat(data[0].lat),
    lon: parseFloat(data[0].lon),
    displayName: data[0].display_name
  };
}

app.get("/geocode", async (req, res) => {
  try {
    const address = req.query.address;
    if (!address) {
      return res.status(400).json({ error: "Missing ?address=" });
    }
    const result = await geocodeAddress(address);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

async function getNearbyLocations(lat, lon, radiusMeters = 25000, limit = 5) {
  const url = new URL("https://api.openaq.org/v3/locations");
  url.searchParams.set("coordinates", `${lat},${lon}`);
  url.searchParams.set("radius", String(radiusMeters));
  url.searchParams.set("limit", String(limit));

  return fetchJson(url.toString(), {
    headers: { "X-API-Key": OPENAQ_API_KEY }
  });
}

// --- 5.1 Get location metadata (sensor info) ---
async function getLocationMeta(locationId) {
  const url = `https://api.openaq.org/v3/locations/${locationId}`;
  return fetchJson(url, {
    headers: { "X-API-Key": OPENAQ_API_KEY }
  });
}

function buildSensorMap(locationMetaJson) {
  const loc = locationMetaJson.results?.[0];
  const map = new Map();

  for (const s of loc?.sensors ?? []) {
    map.set(s.id, {
      parameter: s.parameter?.name,
      label: s.parameter?.displayName,
      unit: s.parameter?.units
    });
  }
  return map;
}

function mergeLatestWithMeta(locationMetaJson, latestJson) {
  const loc = locationMetaJson.results?.[0];
  const sensorMap = buildSensorMap(locationMetaJson);

  const readings = (latestJson.results ?? []).map(r => {
    const meta = sensorMap.get(r.sensorsId) || {};
    return {
      parameter: meta.parameter,
      label: meta.label,
      unit: meta.unit,
      value: r.value,
      sensorId: r.sensorsId,
      utc: r.datetime?.utc,
      local: r.datetime?.local
    };
  });

  return {
    locationId: loc?.id,
    name: loc?.name,
    provider: loc?.provider?.name,
    coordinates: loc?.coordinates,
    readings
  };
}

async function getLatestForLocation(locationId) {
  const url = `https://api.openaq.org/v3/locations/${locationId}/latest`;
  return fetchJson(url, {
    headers: { "X-API-Key": OPENAQ_API_KEY }
  });
}

app.get("/openaq/latest/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (Number.isNaN(id)) {
      return res.status(400).json({ error: "Invalid location id" });
    }

    const data = await getLatestForLocation(id);
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});


app.get("/openaq/locations", async (req, res) => {
  try {
    const lat = parseFloat(req.query.lat);
    const lon = parseFloat(req.query.lon);

    const limit = req.query.limit ? parseInt(req.query.limit, 10) : 5;
    const radius = req.query.radius ? parseInt(req.query.radius, 10) : 25000;

    if (Number.isNaN(lat) || Number.isNaN(lon)) {
      return res.status(400).json({ error: "Missing or invalid ?lat= & ?lon=" });
    }

    const data = await getNearbyLocations(lat, lon, radius, limit);
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/openaq/pretty-latest/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (Number.isNaN(id)) {
      return res.status(400).json({ error: "Invalid location id" });
    }

    const [meta, latest] = await Promise.all([
      getLocationMeta(id),
      getLatestForLocation(id)
    ]);

    res.json(mergeLatestWithMeta(meta, latest));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});


app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
