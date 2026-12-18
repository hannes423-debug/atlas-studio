#!/usr/bin/env node
/**
 * Builds the static map database in public/data from raw sources.
 *
 *   node scripts/build-data.mjs <natural-earth-geojson-dir> <historical-basemaps-dir>
 *
 * Sources (download once, not committed):
 *   Natural Earth (public domain)  https://github.com/nvkelso/natural-earth-vector  (geojson/ folder)
 *   historical-basemaps (GPL-3.0)  https://github.com/aourednik/historical-basemaps
 *
 * Output is TopoJSON (quantized, simplified) so the whole world loads in a few hundred KB.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [neDir, hbDir] = process.argv.slice(2);
if (!neDir || !hbDir) {
  console.error('usage: node scripts/build-data.mjs <natural-earth-geojson-dir> <historical-basemaps-dir>');
  process.exit(1);
}
const out = path.resolve('public/data');
const ms = path.resolve('node_modules/.bin/mapshaper');
fs.mkdirSync(path.join(out, 'admin1'), { recursive: true });
fs.mkdirSync(path.join(out, 'historical'), { recursive: true });

function mapshaper(args) {
  execFileSync(ms, ['-quiet', ...args], { stdio: 'inherit', maxBuffer: 1 << 30 });
}

// ---- Countries at three levels of detail -------------------------------------------------------
const countryFields =
  'id=ADM0_A3,name=NAME,longName=NAME_LONG,continent=CONTINENT,subregion=SUBREGION,pop=POP_EST,lx=LABEL_X,ly=LABEL_Y,minLabel=MIN_LABEL,iso=ISO_A3,kind=TYPE';
for (const [res, simplify] of [
  ['110m', null],
  ['50m', null],
  ['10m', '12%'],
]) {
  mapshaper([
    '-i', path.join(neDir, `ne_${res}_admin_0_countries.geojson`), 'name=countries',
    '-rename-fields', countryFields,
    '-filter-fields', 'id,name,longName,continent,subregion,pop,lx,ly,minLabel,iso,kind',
    ...(simplify ? ['-simplify', 'weighted', simplify, 'keep-shapes'] : []),
    '-o', path.join(out, `countries-${res}.json`), 'format=topojson', 'quantization=1e5', 'precision=0.0001',
  ]);
}

// ---- Lakes and rivers ---------------------------------------------------------------------------
mapshaper([
  '-i', path.join(neDir, 'ne_50m_lakes.geojson'), 'name=lakes',
  '-filter-fields', 'name',
  '-i', path.join(neDir, 'ne_50m_rivers_lake_centerlines.geojson'), 'name=rivers',
  '-filter', 'scalerank <= 6', 'target=rivers',
  '-filter-fields', 'name,scalerank', 'target=rivers',
  '-o', path.join(out, 'water.json'), 'format=topojson', 'target=*', 'combine-layers', 'quantization=1e5',
]);

// ---- Admin-1 (states / provinces), one file per country, loaded on demand -----------------------
const admin1Src = path.join(neDir, 'ne_10m_admin_1_states_provinces.geojson');
const tmpA1 = path.join(out, '_admin1.json');
mapshaper([
  '-i', admin1Src, 'name=admin1',
  '-each', 'id=adm1_code, country=adm0_a3, kind=type_en, lx=longitude, ly=latitude',
  '-filter-fields', 'id,name,country,kind,lx,ly',
  '-simplify', 'weighted', '15%', 'keep-shapes',
  '-o', tmpA1, 'format=geojson', 'precision=0.0001',
]);
const a1 = JSON.parse(fs.readFileSync(tmpA1, 'utf8'));
fs.unlinkSync(tmpA1);
const byCountry = new Map();
for (const f of a1.features) {
  const c = f.properties.country;
  if (!byCountry.has(c)) byCountry.set(c, []);
  byCountry.get(c).push(f);
}
const admin1Index = {};
for (const [c, features] of byCountry) {
  const tmp = path.join(out, `_a1_${c}.json`);
  fs.writeFileSync(tmp, JSON.stringify({ type: 'FeatureCollection', features }));
  mapshaper(['-i', tmp, 'name=admin1', '-o', path.join(out, 'admin1', `${c}.json`), 'format=topojson', 'quantization=1e5']);
  fs.unlinkSync(tmp);
  admin1Index[c] = features.length;
}
fs.writeFileSync(path.join(out, 'admin1', 'index.json'), JSON.stringify(admin1Index));

// ---- Populated places (compact array form) --------------------------------------------------------
const places = JSON.parse(fs.readFileSync(path.join(neDir, 'ne_10m_populated_places_simple.geojson'), 'utf8'));
const rows = places.features
  .map((f) => {
    const p = f.properties;
    const cap = p.adm0cap ? 2 : p.featurecla === 'Admin-1 capital' ? 1 : 0;
    return [p.name, +p.longitude.toFixed(3), +p.latitude.toFixed(3), p.pop_max, p.scalerank, p.adm0_a3, cap];
  })
  .sort((a, b) => a[4] - b[4] || b[3] - a[3]);
fs.writeFileSync(
  path.join(out, 'places.json'),
  JSON.stringify({ fields: ['name', 'lon', 'lat', 'pop', 'rank', 'country', 'capital'], rows }),
);

// ---- Historical borders ------------------------------------------------------------------------------
const hbIndex = JSON.parse(fs.readFileSync(path.join(hbDir, 'index.json'), 'utf8'));
const snapshots = [];
for (const { year, filename } of hbIndex.years) {
  const src = path.join(hbDir, 'geojson', filename);
  if (!fs.existsSync(src)) continue;
  const name = `${year}.json`;
  mapshaper([
    '-i', src, 'name=polities',
    '-filter', 'NAME != null && NAME !== ""',
    '-each', 'name=NAME, subjectTo=SUBJECTO, partOf=PARTOF, precision=BORDERPRECISION',
    '-filter-fields', 'name,subjectTo,partOf,precision',
    '-simplify', 'weighted', '35%', 'keep-shapes',
    '-o', path.join(out, 'historical', name), 'format=topojson', 'quantization=1e5',
  ]);
  const g = JSON.parse(fs.readFileSync(path.join(out, 'historical', name), 'utf8'));
  const names = [...new Set(g.objects.polities.geometries.map((x) => x.properties?.name).filter(Boolean))].sort();
  snapshots.push({ year, file: name, polities: names });
}
snapshots.sort((a, b) => a.year - b.year);
fs.writeFileSync(path.join(out, 'historical', 'index.json'), JSON.stringify({ snapshots }));
fs.copyFileSync(path.join(hbDir, 'LICENSE'), path.join(out, 'historical', 'LICENSE'));

console.log(`countries ok, admin1 for ${byCountry.size} countries, ${rows.length} places, ${snapshots.length} historical snapshots`);
