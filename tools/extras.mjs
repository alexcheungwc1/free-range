// Tags chosen by hand for the built-in hikes, plus fixes to the sights found in map data.
import { TAGS } from '../core.js';
const D = 'Dogs allowed', N = 'No dogs', V = 'Views', S = 'No shade', R = 'Rocky', P = 'Permit needed', X = 'Scramble', F = 'Forest', W = 'Wildflowers', C = 'Camping', L = 'Lake', A = 'Waterfall', T = 'Stairs', H = 'Historic', B = 'Beach', Z = 'Wildlife';
const tags = {
  'mission-peak': [D, V, S, R, W], diablo: [N, V, S, W], 'wildcat-peak': [D, V, 'Paved', 'Bikes'], strawberry: [D, V], dipsea: [N, T, F, B, V], 'steep-ravine': [N, F, V, T, B], 'tam-east': [N, V], 'lands-end': [D, V, T, H], 'tennessee-valley': [N, B, Z], alamere: [N, B, L, C, V],
  tomales: [N, Z, V, S, W], 'angel-island': [N, V, H, C], 'st-helena': [N, V, S], pinnacles: [N, R, V, S, Z, T], 'vernal-nevada': [N, A, T, V], 'half-dome': [N, V, A, X, P, T], 'yosemite-falls': [N, A, V], 'four-mile': [N, V], 'clouds-rest': [N, V, R, F], 'cathedral-lakes': [N, L, F],
  tallac: [D, L, V, R, P], lassen: [N, V, S, R], whitney: [P, L, V, R, C], baldy: [D, V, R], 'angels-landing': [N, P, V, X], bryce: [N, V], 'delicate-arch': [N, S, V], 'bright-angel': [N, V, S, C], 'kaibab-bright': [N, V, S, C], camelback: [N, X, R, S, V], 'longs-peak': [N, X, R, V], 'emerald-lake': [N, L, F, V],
  highline: [N, V, Z, W], grinnell: [N, L, V, Z], 'rainier-skyline': [N, W, V, A], enchantments: [N, L, V, R, P], 'old-rag': [N, X, R, V, P], franconia: [D, A, V, R], washington: [D, R, V], kalalau: [B, V, P], 'diamond-head': [N, V, T, H], tmb: [V, W], 'w-trek': [N, L, V, C], 'fitz-roy': [N, L, V, C],
  inca: [P, H, T, C, V], ebc: [V, P], kilimanjaro: [P, V], 'table-mountain': [T, R, V], laugavegur: [V, S, C], preikestolen: [D, R, V], kumano: [F, H, T], fuji: [V, S, R, P], 'dragons-back': [V], 'lion-rock': [V, T], tongariro: [N, L, R, V, S], routeburn: [N, L, A, F, V], milford: [N, A, F, V, P],
};
// Names to leave out: duplicates, tiny features, group campsites and rocks for climbers.
export const DROP = /Boulder$|stock pond|Group|Tower$|Aiguille Junior|du Paquoir|mile mark|Nice view|elevation$|Hoodoo|Skáli|Slyppugil|Skuggi|Bivouac|Asian Trekking|Nro20|Camp № |Campamento №|Hiker.s|Hikers nests|Wasserfall|Entre las rocas|Arête|Tête|CA 94121|Capulichayoc|Tarayoc|^Lake (Olrun|Sigrun|Reginleif)|Mills Glacier|The Dove|Kayak|Lookout, |Bar - Rist|^Spiral|^Mirador$|Roca Fun|Boat Beach|Pipe Creek Beach|North Lincoln|ESL |^The Tipoff|Bare Knoll|The Gate|Na Pali Coast State/;
// Well-known places the map data misses or files under another type: [name, kind, lat, lon], or no position for the far end of the route.
const more = {
  'lands-end': [['Sutro Baths ruins', 'Landmark', 37.7804, -122.5137]], dipsea: [['Stinson Beach', 'Beach']], inca: [['Machu Picchu', 'Landmark', -13.1631, -72.5450]], fuji: [['Mount Fuji, Yoshida summit', 'Peak']],
  grinnell: [['Grinnell Glacier', 'Glacier']], 'fitz-roy': [['Laguna de los Tres', 'Lake']], kalalau: [['Kalalau Beach', 'Beach']], kumano: [['Kumano Hongu Taisha', 'Landmark']], enchantments: [['Colchuck Lake', 'Lake', 47.4960, -120.8335]],
};
export const extra = id => { const t = tags[id] || []; const bad = t.filter(x => !TAGS.includes(x)); if (bad.length || !t.length) throw new Error('tags for ' + id); return { tags: TAGS.filter(x => t.includes(x)), more: more[id] || [] }; };
