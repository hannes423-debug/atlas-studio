/**
 * The project format. A project is one JSON document that describes everything shown on the map:
 * the time span, territories, markers, routes, timeline events, scenes and style.
 * It is designed to be written by hand or by an AI. See docs/PROJECT-FORMAT.md.
 */
import type { Geometry } from 'geojson';

export type LonLat = [number, number];

/** Years are integers; negative numbers are BC (-27 = 27 BC). */
export type Year = number;

export interface Camera {
  lon: number;
  lat: number;
  /** 1 = whole world fits the screen. 2 = twice as close, and so on. */
  zoom: number;
}

export type ViewMode = 'globe' | 'flat';
export type BorderMode = 'auto' | 'historical' | 'modern' | 'none';

/** A point on the map. Shown between `from` and `to` (inclusive) when set. */
export interface Marker {
  id: string;
  name: string;
  lon: number;
  lat: number;
  from?: Year;
  to?: Year;
  color?: string;
  /** dot (default), ring, square, diamond, star, pin */
  shape?: 'dot' | 'ring' | 'square' | 'diamond' | 'star' | 'pin';
  size?: number;
  description?: string;
  /** Hide the label but keep the marker. */
  hideLabel?: boolean;
  /** Draws an animated pulse around the marker. */
  pulse?: boolean;
}

/** A line or route: migrations, trade routes, campaigns, links between places. */
export interface Route {
  id: string;
  name?: string;
  /** Points along the route, [lon, lat]. Two points is enough for an arrow from A to B. */
  points: LonLat[];
  /** Year the route starts being drawn. */
  from?: Year;
  /** Year the route is fully drawn. Between from and to the line grows along its path. */
  to?: Year;
  /** Year after which the route disappears. */
  until?: Year;
  color?: string;
  width?: number;
  style?: 'solid' | 'dashed' | 'dotted';
  arrow?: boolean;
  /** great-circle (default, follows the earth's curvature) or straight on the screen */
  path?: 'geodesic' | 'straight';
  description?: string;
}

/**
 * A territory drawn on the map. Its shape can come from three places:
 *  - `historical`: names of polities in the built-in historical borders (resolved for the current year)
 *  - `regions`: modern country codes (ISO 3166-1 alpha-3 / Natural Earth ADM0_A3), unioned
 *  - `geometry`: your own GeoJSON Polygon / MultiPolygon
 * Use `states` to change the shape over time; each state applies from its `year` onward.
 */
export interface TerritoryShape {
  historical?: string[];
  regions?: string[];
  geometry?: Geometry;
}

export interface TerritoryState extends TerritoryShape {
  year: Year;
}

export interface Territory extends TerritoryShape {
  id: string;
  name: string;
  from?: Year;
  to?: Year;
  states?: TerritoryState[];
  color?: string;
  /** Fill opacity, 0–1. */
  opacity?: number;
  description?: string;
  hideLabel?: boolean;
}

/** A dated event on the timeline. Shown as a tick on the timeline and as a caption when reached. */
export interface TimelineEvent {
  id: string;
  year: Year;
  title: string;
  description?: string;
  /** Optional place: shows a marker while the caption is shown. */
  lon?: number;
  lat?: number;
}

/** Where a scene points the camera. Give a camera, or let it fit a region / territory / bounding box. */
export interface SceneTarget {
  camera?: Partial<Camera>;
  /** Fit a modern country (ADM0_A3), a territory id, a marker id, or a historical polity name. */
  fit?: string;
  /** Fit a box: [west, south, east, north]. */
  bbox?: [number, number, number, number];
  /** Padding around a fitted target, 0–0.5 of the screen. Default 0.12. */
  padding?: number;
}

/** A presentation step: camera, year and caption. Step through scenes with the arrow keys. */
export interface Scene extends SceneTarget {
  id: string;
  title?: string;
  caption?: string;
  year?: Year;
  mode?: ViewMode;
  /** Ids or names to highlight (territories, countries, polities, markers). */
  highlight?: string[];
  /** Camera flight duration in ms. Default 2200. */
  duration?: number;
  /** How long to hold the scene when playing automatically or recording, in ms. Default 3000. */
  hold?: number;
}

export interface LayerSettings {
  borders: BorderMode;
  provinces: boolean;
  cities: boolean;
  rivers: boolean;
  graticule: boolean;
  labels: boolean;
  /** Draw the year in the corner of the map (and in exports). */
  yearBadge: boolean;
  /** Draw scene captions and event captions on the map (and in exports). */
  captions: boolean;
}

export interface Behaviour {
  /** Fly to a region when it is clicked. */
  zoomOnSelect: boolean;
  /** Dim everything except the selection. */
  dimOthers: boolean;
  /** Show region information on hover. */
  hoverInfo: boolean;
  /** Years per second while the timeline plays. */
  playSpeed: number;
  /** Rotate the globe slowly while idle. */
  autoRotate: boolean;
}

export interface Project {
  /** Format version. */
  version: 1;
  title: string;
  description?: string;
  author?: string;
  timeline: { start: Year; end: Year; year: Year };
  view: { mode: ViewMode; camera: Camera; projection?: FlatProjection };
  layers: LayerSettings;
  behaviour: Behaviour;
  /** Name of a built-in theme, plus optional overrides of individual tokens. */
  theme: { preset: string; overrides?: Partial<ThemeTokens> };
  territories: Territory[];
  markers: Marker[];
  routes: Route[];
  events: TimelineEvent[];
  scenes: Scene[];
}

export type FlatProjection = 'naturalEarth' | 'equalEarth' | 'equirectangular' | 'mercator' | 'robinson' | 'winkel3';

export interface ThemeTokens {
  name: string;
  dark: boolean;
  /** Page / space behind the globe. */
  background: string;
  ocean: string;
  oceanEdge: string;
  land: string;
  landHover: string;
  border: string;
  borderWidth: number;
  coast: string;
  coastWidth: number;
  province: string;
  graticule: string;
  water: string;
  river: string;
  text: string;
  textMuted: string;
  halo: string;
  accent: string;
  highlight: string;
  highlightWidth: number;
  glow: number;
  veil: string;
  marker: string;
  route: string;
  font: string;
  headingFont: string;
  labelCase: 'upper' | 'normal';
  /** Colors for territories and historical polities. */
  palette: string[];
  /** 0–1, how strongly historical polities are tinted. */
  polityTint: number;
  shadow: boolean;
}
