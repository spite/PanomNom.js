import { PanomNomError, ErrorCodes } from "./errors.js";

// Both Google services are lazily constructed and cached: they can only be
// built once google.maps has loaded, which callers can't be forced to sequence.
let GoogleStreetViewService;
let GoogleGeoCoder;

function getGoogleStreetViewService() {
  if (GoogleStreetViewService) return GoogleStreetViewService;

  GoogleStreetViewService = new google.maps.StreetViewService();
  return GoogleStreetViewService;
}

function getGoogleGeoCoder() {
  if (GoogleGeoCoder) return GoogleGeoCoder;

  GoogleGeoCoder = new google.maps.Geocoder();
  return GoogleGeoCoder;
}

async function resolveAddress(address) {
  const geocoder = getGoogleGeoCoder();
  try {
    const { results } = await geocoder.geocode({ address });
    return results[0].geometry.location;
  } catch (e) {
    throw new PanomNomError(
      ErrorCodes.ZERO_RESULTS,
      `Geocode was not successful for "${address}"`,
      { cause: e }
    );
  }
}

// https://developers.google.com/maps/documentation/javascript/reference/street-view-service

async function getPanoramaById(id) {
  const service = getGoogleStreetViewService();
  try {
    const { data } = await service.getPanorama({ pano: id });
    return data;
  } catch (e) {
    throw new PanomNomError(
      ErrorCodes.ZERO_RESULTS,
      `No panorama found for id "${id}"`,
      { cause: e }
    );
  }
}

// Official outdoor panoramas by default; "outdoor" alone adds photo spheres.
async function getIdByLocation(
  lat,
  lon,
  { radius = 50, sources = ["google", "outdoor"] } = {}
) {
  const service = getGoogleStreetViewService();
  const latLng = new google.maps.LatLng(lat, lon);
  try {
    return await service.getPanorama({
      location: latLng,
      radius,
      sources,
    });
  } catch (e) {
    throw new PanomNomError(
      ErrorCodes.ZERO_RESULTS,
      `No panorama found near ${lat},${lon}`,
      { cause: e }
    );
  }
}

// Google Maps URLs embed other URLs, so the pano id can live in a query string
// that isn't the first one. Check them all.
function getQueryVariable(url, variable) {
  for (const segment of url.split("?").slice(1)) {
    const value = new URLSearchParams(segment).get(variable);
    if (value) return value;
  }
  return null;
}

// Entity kinds used in the "!2e<kind>" token of a Maps data URL.
const ENTITY_KINDS = { 0: "street-view", 10: "photo-sphere" };

// getPanorama() can hand back an id that is not a bare panorama id but a
// base64 protobuf wrapping one, e.g.
//
//   CAoSF0NJSE0wb2dLRUlDQWdJREU4YjdNMndF
//     -> field 1 (varint) = 10        entity kind, matching !2e10
//        field 2 (string) = CIHM0o... the actual id
//
// Feeding the wrapper to a tile endpoint fails, so unwrap it to find out what
// the id actually refers to.
function decodePanoId(id) {
  // Google pads this web-safe base64 with "." instead of "=".
  if (!/^[A-Za-z0-9_-]+\.*$/.test(id)) return null;

  let bytes;
  try {
    const b64 = id.replace(/\.+$/, "").replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, "="));
    bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }

  // 08 <kind> 12 <len> <id bytes>
  if (bytes[0] !== 0x08 || bytes[2] !== 0x12) return null;
  const kind = bytes[1];
  const length = bytes[3];
  if (bytes.length < 4 + length) return null;

  const inner = String.fromCharCode(...bytes.slice(4, 4 + length));
  if (!/^[A-Za-z0-9_-]+$/.test(inner)) return null;

  return { kind: ENTITY_KINDS[kind] ?? null, id: inner };
}

// A /maps/place/ URL carries two !1s tokens: the panorama id, and the place's
// feature id (e.g. "0x12a49816718e30e5:0x44b0fb3d4f47660a"). Only the panorama
// is immediately followed by !2e<kind>, so prefer that pairing rather than
// trusting whichever token happens to come first.
function findPanoToken(decoded) {
  const withKind = [...decoded.matchAll(/!1s([^!]+)!2e(\d+)/g)].find((m) =>
    isPanoId(m[1])
  );
  if (withKind) return { id: withKind[1], kind: withKind[2] };

  // Older URLs omit !2e entirely. A place's feature id ("0x…:0x…") is not a panorama.
  const bare = [...decoded.matchAll(/!1s([^!]+)/g)].find((m) => isPanoId(m[1]));
  return bare ? { id: bare[1], kind: null } : null;
}

// Panorama ids are web-safe base64, sometimes with "." padding.
function isPanoId(id) {
  return typeof id === "string" && /^[A-Za-z0-9_-]+\.*$/.test(id);
}

// A malformed %-escape makes decodeURIComponent throw a URIError.
function decodeURL(url) {
  try {
    return decodeURIComponent(url);
  } catch (e) {
    throw new PanomNomError(
      ErrorCodes.NO_PANO_ID,
      `Can't read the URL: it has a malformed %-escape`,
      { cause: e }
    );
  }
}

// Street View URLs carry a thumbnail in !6s instead, which serves no tiles, so
// only a googleusercontent media URL counts.
function findTileBase(decoded) {
  const candidate = decoded.match(/!6s(https?:\/\/[^!]+)/)?.[1];
  if (!candidate) return null;
  let host;
  try {
    host = new URL(candidate).hostname;
  } catch {
    return null;
  }
  if (!/(^|\.)googleusercontent\.com$/.test(host)) return null;
  // Everything after "=" is the sizing suffix, which we replace per tile.
  return candidate.split("=")[0];
}

// Maps data URLs are a flat list of "!<index><type><value>" tokens:
//
//   !1s<panoId>  the panorama id
//   !2e<kind>    0 for Street View, 10 for a photo sphere
//   !6s<url>     a thumbnail whose base doubles as the tile endpoint
//
// Newer photo spheres are served from an opaque googleusercontent media id. Maps
// puts it in !6s once the photo sphere has loaded; photometa reports it too.
//
// Older links put the id in a query string instead:
//
//   https://maps.google.com/?ll=40.741352,-73.986096&cbll=40.741825,-73.986315&panoid=NOMYgwQ4YfVqMJogsbMcrg&cbp=12,208.53,,0,6.03
function parsePanoURL(url) {
  const decoded = decodeURL(url);

  // A !1s…!2e… pair is the panorama itself; a panoid= can belong to the
  // thumbnail embedded in !6s, and runs on into the next "!" token.
  const token = findPanoToken(decoded);
  let fromQuery = getQueryVariable(decoded, "panoid")?.split("!")[0];
  if (!isPanoId(fromQuery)) fromQuery = null;
  const id = (token?.kind != null && token.id) || fromQuery || token?.id;
  if (!id) {
    throw new PanomNomError(
      ErrorCodes.NO_PANO_ID,
      `Can't find panorama id in specified URL`
    );
  }

  return {
    id,
    kind: token?.id === id ? (ENTITY_KINDS[token.kind] ?? null) : null,
    tileBase: findTileBase(decoded),
  };
}

// https://www.google.com/maps/@51.5316182,-0.125108,3a,75y/data=!3m6!1e1!3m4!1skCisB_W6mNaYBgdxg0AX8A!2e0!7i16384!8i8192
function getIdFromURL(url) {
  return parsePanoURL(url).id;
}

// The service getters stay module-private: they are plumbing, and exporting
// them only invited callers to hold a handle they can't do anything useful with.
export {
  getPanoramaById,
  resolveAddress,
  getIdByLocation,
  getIdFromURL,
  parsePanoURL,
  decodePanoId,
};
