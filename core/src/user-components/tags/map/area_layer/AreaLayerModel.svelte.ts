import type { AreaLayerProps } from './AreaLayer.svelte';
import type * as maplibregl from 'maplibre-gl';
import { loadMapGL, getLabelInsertionId, getBoldFontStack } from '../map-gl';
import chroma from 'chroma-js';
import { mode } from 'mode-watcher';
import { Query } from '../../../../Query.svelte';
import { processColumnExpression } from '../../../common/sql-expression-utils';
import { componentSqlEnv, type ComponentSqlEnv } from '../../../component-sql';
import { extract } from 'runed';
import type { MetricsCatalog } from '../../../../metrics/metrics-catalog';
import { areaLayerSql } from './sql';
import type { SqlDialect } from '../../../../sql-dialect';
import { logger } from '../../../../shims/logger';
import { GEOGRAPHIES, type GeographyName } from './geographies';
import { createColorScale, getColorForValue } from '../../../common/color-scale-utils';
import { resolveDeprecatedAttribute } from '../../../common/resolve-deprecated-attribute';
import {
	createMapTooltip,
	buildTooltipHTML,
	formatFieldLabel,
	type TooltipField
} from '../tooltip-utils';
import { enrichFeaturesWithStateInfo, STATE_NAME_TO_ABBREV } from './state-fips';
import {
	isMultiSelectEvent,
	withCrossFilterProps,
	type CrossFilterBinding,
	type CrossFilterSourceColumn
} from '../../../../cross-filter/cross-filter-binding.svelte';
import { getLabelPoint } from './label-points';
import { formatValue } from '../../../formatValue';

const FILL_OPACITY = 0.7;
const SELECTED_FILL_OPACITY = 0.9;
const UNSELECTED_FILL_OPACITY = 0.2;
// Faded areas need more opacity to stay visible on the dark basemap.
const UNSELECTED_FILL_OPACITY_DARK = 0.4;

export class AreaLayerModel {
	private propsGetter: () => AreaLayerProps;
	public layerId: string;
	private sourceId: string;
	private labelLayerId: string;
	private labelSourceId: string;
	query: Query;
	private popup: maplibregl.Popup | null = null;
	private mouseMoveHandler: ((e: maplibregl.MapLayerMouseEvent) => void) | null = null;
	private mouseLeaveHandler: (() => void) | null = null;
	private clickHandler: ((e: maplibregl.MapLayerMouseEvent) => void) | null = null;
	private blankClickHandler: ((e: maplibregl.MapMouseEvent) => void) | null = null;
	private hoveredFeatureId: string | number | undefined = undefined;
	private getPointLayerIds: () => string[] = () => [];
	// Definition order index for consistent layer ordering regardless of load timing
	public definitionIndex: number;

	private dialect: SqlDialect;
	private metricsCatalog: MetricsCatalog | undefined;
	private getLanguage: () => string | null;
	readonly crossFilter: CrossFilterBinding | undefined;
	/** Feature id (matched key) → the row's raw `area_id` value, for building selection tuples. */
	private areaIdByGeoId = new Map<string, unknown>();
	private selectedGeoIds = new Set<string>();
	private fading = false;

	constructor(
		propsGetter: () => AreaLayerProps,
		options: ConstructorParameters<typeof Query>[1],
		getPointLayerIds?: () => string[],
		definitionIndex: number = 0,
		getLanguage: () => string | null = () => null,
		crossFilter?: CrossFilterBinding,
		private readonly mapLayerBindings: () => readonly (CrossFilterBinding | undefined)[] = () => []
	) {
		this.propsGetter = propsGetter;
		this.getLanguage = getLanguage;
		// Generate unique IDs for this layer
		this.layerId = `area-layer-${Math.random().toString(36).substr(2, 9)}`;
		this.sourceId = `area-source-${Math.random().toString(36).substr(2, 9)}`;
		this.labelLayerId = `${this.layerId}-labels`;
		this.labelSourceId = `${this.sourceId}-labels`;
		this.definitionIndex = definitionIndex;
		this.queryDeps = options;
		this.dialect = options.connection.dialect;
		this.metricsCatalog = options.metricsCatalog;
		this.crossFilter = crossFilter;

		// Store getPointLayerIds function for tooltip priority
		if (getPointLayerIds) {
			this.getPointLayerIds = getPointLayerIds;
		}

		// Create query for this layer
		this.query = new Query(() => this.queryConfig, options);
	}

	get props(): AreaLayerProps {
		return this.propsGetter();
	}

	private get queryConfig() {
		return areaLayerSql
			.queries(withCrossFilterProps(this.props, this.crossFilter), this.sqlEnv, undefined)
			.find((q) => q.role === 'data')?.config;
	}

	/**
	 * AreaLayer.svelte resolves variables (resolveAreaLayerSqlInputs) before props
	 * reach this model, so the query is built from them with pass-through resolvers.
	 */
	private readonly queryDeps: ConstructorParameters<typeof Query>[1];

	private get sqlEnv(): ComponentSqlEnv {
		return componentSqlEnv({
			variableProcessor: null,
			dialect: this.dialect,
			metricsCatalog: this.metricsCatalog,
			projectSettings: extract(this.queryDeps.projectSettings),
			filterContexts: this.queryDeps.filterContexts ?? [],
			inlineQueries: this.queryDeps.inlineQueries
		});
	}

	get data() {
		return this.query.result?.rows ?? [];
	}

	get loading() {
		return this.query.loading;
	}

	/** The dimension a click selects on: the layer's `area_id` column. */
	get crossFilterColumns(): CrossFilterSourceColumn[] {
		const areaId = this.props.area_id;
		if (!areaId) return [];
		const processed = processColumnExpression({ value: areaId }, this.dialect);
		return [{ alias: processed.alias, sql: processed.sqlWithoutAlias }];
	}

	private areaIdAlias(): string {
		return processColumnExpression({ value: this.props.area_id }, this.dialect).alias;
	}

	/**
	 * Reflect this layer's own cross-filter selection on the map: selected areas
	 * saturate, the rest fade. Call whenever the selection or the layer changes.
	 */
	applySelection(map: maplibregl.Map): void {
		if (!this.isAddedToMap || !map.getLayer(this.layerId)) return;
		const binding = this.crossFilter;
		const alias = this.areaIdAlias();
		const fade = binding?.hasPeerSelection === true;
		const next = new Set<string>();
		if (fade && binding) {
			for (const [geoId, areaId] of this.areaIdByGeoId) {
				if (binding.isSelected({ [alias]: areaId })) next.add(geoId);
			}
		}
		if (!fade && !this.fading) return;

		for (const geoId of this.selectedGeoIds) {
			if (!next.has(geoId)) {
				map.setFeatureState({ source: this.sourceId, id: geoId }, { selected: false });
			}
		}
		for (const geoId of next) {
			map.setFeatureState({ source: this.sourceId, id: geoId }, { selected: true });
		}
		this.selectedGeoIds = next;
		this.fading = fade;

		map.setPaintProperty(
			this.layerId,
			'fill-opacity',
			fade
				? [
						'case',
						['boolean', ['feature-state', 'selected'], false],
						SELECTED_FILL_OPACITY,
						[
							'case',
							['get', '__matched'],
							mode.current === 'dark' ? UNSELECTED_FILL_OPACITY_DARK : UNSELECTED_FILL_OPACITY,
							FILL_OPACITY
						]
					]
				: FILL_OPACITY
		);
	}

	private cachedBounds: maplibregl.LngLatBounds | null = null;
	// Draws overlap while GeoJSON loads; only the newest one may touch the map.
	private drawGeneration = 0;

	// Reactive state for legend display
	colorScale = $state<string[] | null>(null);
	valueColumn = $state<string>('value');
	isAddedToMap = $state(false);
	// Domain bounds for legend rendering — reflect any min/max overrides.
	minValue = $state<number | null>(null);
	maxValue = $state<number | null>(null);
	midpoint = $state<number | null>(null);
	colorDomain = $state<number[] | null>(null);

	getCachedBounds(): maplibregl.LngLatBounds | null {
		return this.cachedBounds;
	}

	async addToMap(
		map: maplibregl.Map,
		defaultColorScale: string[],
		theme: 'light' | 'dark',
		beforeId?: string
	): Promise<void> {
		const generation = ++this.drawGeneration;
		const props = this.props;
		const data = this.data;

		// Get processed column aliases
		const areaIdProcessed = processColumnExpression({ value: props.area_id }, this.dialect);
		const valueProcessed = processColumnExpression({ value: props.value }, this.dialect);
		const areaIdColumn = areaIdProcessed.alias;
		const valueColumn = valueProcessed.alias;

		// Determine GeoJSON URL and ID configuration
		let geojsonUrl: string;
		let geojsonIdConfig: string | string[]; // string = single property, array = composite

		if (props.geography) {
			// Use preset geography with match_by
			const geography = GEOGRAPHIES[props.geography as GeographyName];
			geojsonUrl = geography.url;

			// match_by is required for preset geographies
			if (!props.match_by) {
				throw new Error('match_by is required when using geography');
			}

			if (props.geography === 'us_states') {
				if (props.match_by === 'name') {
					geojsonIdConfig = 'NAME';
				} else if (props.match_by === 'abbr') {
					geojsonIdConfig = 'STATE_ABBREV'; // computed at runtime
				} else if (props.match_by === 'fips') {
					geojsonIdConfig = 'STATE';
				} else {
					throw new Error(`Invalid match_by "${props.match_by}" for us_states`);
				}
			} else if (props.geography === 'us_counties') {
				if (props.match_by === 'state-county') {
					geojsonIdConfig = ['STATE_NAME', 'NAME']; // e.g., "Texas-Dallas"
				} else if (props.match_by === 'fips') {
					geojsonIdConfig = ['STATE', 'COUNTY']; // e.g., "48113"
				} else {
					throw new Error(
						`Invalid match_by "${props.match_by}" for us_counties. Use "state-county" or "fips".`
					);
				}
			} else {
				throw new Error(`Unknown geography: ${props.geography}`);
			}
		} else {
			// Use custom GeoJSON with geojson_id
			if (!props.geojson_url) {
				throw new Error('Either geography OR geojson_url must be provided');
			}
			if (!props.geojson_id) {
				throw new Error('geojson_id is required when using geojson_url');
			}
			geojsonUrl = props.geojson_url;
			geojsonIdConfig = props.geojson_id; // can be string or array
		}

		// Check if we're using state-county matching (need to support abbreviations)
		const isStateCountyMatch =
			props.geography === 'us_counties' && props.match_by === 'state-county';
		const isCountyFipsMatch = props.geography === 'us_counties' && props.match_by === 'fips';

		// Helper to get all possible feature IDs (for flexible matching)
		// Returns array of possible keys to check against user data
		const getFeatureIds = (properties: Record<string, unknown> | null): string[] => {
			if (!properties) return [];

			if (Array.isArray(geojsonIdConfig)) {
				// Composite key
				const primaryKey = geojsonIdConfig.map((prop) => String(properties[prop] ?? '')).join('-');

				// For state-county, also generate abbreviation variant
				if (isStateCountyMatch && properties.STATE_NAME && properties.NAME) {
					const stateName = String(properties.STATE_NAME);
					const countyName = String(properties.NAME);
					const stateAbbrev = STATE_NAME_TO_ABBREV[stateName] ?? stateName;

					return [
						`${stateName}-${countyName}`.toLowerCase(), // "texas-dallas"
						`${stateAbbrev}-${countyName}`.toLowerCase() // "tx-dallas"
					];
				}

				// County fips only: accept the documented undashed form ("48113" alongside "48-113").
				// Not for custom composites, where concatenation could collide ("north"+"A2" vs "northA"+"2")
				if (isCountyFipsMatch) {
					const concatenated = geojsonIdConfig
						.map((prop) => String(properties[prop] ?? ''))
						.join('');
					return [primaryKey.toLowerCase(), concatenated.toLowerCase()];
				}

				return [primaryKey.toLowerCase()];
			}

			// Single property
			return [String(properties[geojsonIdConfig] ?? '').toLowerCase()];
		};

		// Fetch the GeoJSON
		const response = await fetch(geojsonUrl);
		const geojson = (await response.json()) as GeoJSON.FeatureCollection;
		if (generation !== this.drawGeneration) return;

		// Enrich features with computed state name/abbreviation from FIPS codes
		// This allows users to use STATE_NAME or STATE_ABBREV in composite IDs
		enrichFeaturesWithStateInfo(geojson.features);

		// Create a map of area_id -> value from query data (case-insensitive)
		const dataMap = new Map<string, number>();
		this.areaIdByGeoId = new Map();
		data.forEach((row) => {
			const areaId = String(row[areaIdColumn]).toLowerCase(); // Case-insensitive
			const value = Number(row[valueColumn]) || 0;
			dataMap.set(areaId, value);
			this.areaIdByGeoId.set(areaId, row[areaIdColumn]);
		});

		logger.debug({ dataMap: Object.fromEntries(dataMap) }, '[AreaLayer] Data map');
		logger.debug({ data, areaIdColumn, valueColumn }, '[AreaLayer] Query data and columns');

		// Create color scale using shared utility. `color_palette` is the
		// deprecated alias for `color_scale`; resolver prefers the new name and
		// dev-warns when the old one is used.
		const colorScale = resolveDeprecatedAttribute({
			preferred: props.color_scale,
			deprecated: props.color_palette,
			preferredName: 'color_scale',
			deprecatedName: 'color_palette',
			componentName: 'area_layer'
		});
		const values = Array.from(dataMap.values());
		const colorScaleResult = createColorScale(values, {
			colorPalette: colorScale,
			colorStops: props.color_stops,
			defaultColorScale,
			context: 'AreaLayer',
			min: props.min,
			max: props.max,
			midpoint: props.midpoint
		});

		if (!colorScaleResult) {
			logger.error('[AreaLayer] Failed to create color scale');
			return;
		}

		// Store for legend
		this.colorScale = colorScaleResult.colorPalette;
		this.valueColumn = valueColumn;
		this.minValue = colorScaleResult.minValue;
		this.maxValue = colorScaleResult.maxValue;
		this.midpoint = colorScaleResult.midpoint;
		this.colorDomain = colorScaleResult.domain;

		// Add value data to GeoJSON features
		let matchedCount = 0;
		const unmatchedColor = theme === 'dark' ? '#1a1a1a' : '#f5f5f5';
		const unmatchedBorderColor = theme === 'dark' ? '#4a4a4a' : '#c0c0c0';

		// Helper to find matching value from any of the possible keys
		const findMatchingValue = (
			properties: Record<string, unknown> | null
		): { value: number; matchedKey: string } | null => {
			const possibleKeys = getFeatureIds(properties);
			for (const key of possibleKeys) {
				if (dataMap.has(key)) {
					return { value: dataMap.get(key)!, matchedKey: key };
				}
			}
			return null;
		};

		// Filter features if show_unmatched is false
		const show_unmatched = props.show_unmatched ?? true;
		const featuresToRender = show_unmatched
			? geojson.features
			: geojson.features.filter((f) => {
					return findMatchingValue(f.properties as Record<string, unknown>) !== null;
				});

		featuresToRender.forEach((feature) => {
			const match = findMatchingValue(feature.properties as Record<string, unknown>);
			const value = match?.value;
			const geoId =
				match?.matchedKey ?? getFeatureIds(feature.properties as Record<string, unknown>)[0] ?? '';

			if (value !== undefined) {
				matchedCount++;
				const fillColor = getColorForValue(value, colorScaleResult);
				// Create border color by darkening the fill color
				const borderColor = chroma(fillColor).darken(1).hex();

				feature.properties = {
					...feature.properties,
					__geoId: geoId, // Store matched key for feature state
					__value: value,
					__color: fillColor,
					__borderColor: borderColor,
					__matched: true
				};
				// Add custom tooltip fields from the matching data row
				if (props.tooltip_fields) {
					// geoId is the lowercased match key — compare case-insensitively like the value lookup
					const dataRow = data.find((row) => String(row[areaIdColumn]).toLowerCase() === geoId);
					if (dataRow) {
						for (const field of props.tooltip_fields) {
							const fieldColumn = processColumnExpression({ value: field }, this.dialect).alias;
							if (dataRow[fieldColumn] !== undefined) {
								feature.properties[fieldColumn] = dataRow[fieldColumn];
							}
						}
					}
				}
			} else {
				// Set a subtle color for unmatched features
				feature.properties = {
					...feature.properties,
					__geoId: geoId, // Store computed ID for feature state
					__value: null,
					__color: unmatchedColor,
					__borderColor: unmatchedBorderColor,
					__matched: false
				};
			}
		});

		// Update geojson to only include features we want to render
		geojson.features = featuresToRender;

		logger.debug(
			{ matchedCount, totalFeatures: geojson.features.length },
			'[AreaLayer] Matched features'
		);
		const sampleFeature = geojson.features.find((f) => f.properties?.__value !== null)?.properties;
		if (sampleFeature) {
			logger.debug({ sampleFeature }, '[AreaLayer] Sample matched feature');
		}

		// Calculate bounds from matched features only
		const matchedFeatures = geojson.features.filter((f) => f.properties?.__matched === true);
		if (matchedFeatures.length > 0) {
			const bounds = new (await loadMapGL()).LngLatBounds();
			matchedFeatures.forEach((feature) => {
				if (feature.geometry.type === 'Polygon') {
					feature.geometry.coordinates[0].forEach((coord) => {
						bounds.extend(coord as [number, number]);
					});
				} else if (feature.geometry.type === 'MultiPolygon') {
					feature.geometry.coordinates.forEach((polygon) => {
						polygon[0].forEach((coord) => {
							bounds.extend(coord as [number, number]);
						});
					});
				}
			});
			this.cachedBounds = bounds;
			logger.debug({ bounds: bounds.toArray() }, '[AreaLayer] Calculated bounds');
		}

		if (generation !== this.drawGeneration) return;

		// Add source with promoteId for feature-state (only if not already added)
		if (!map.getSource(this.sourceId)) {
			map.addSource(this.sourceId, {
				type: 'geojson',
				data: geojson,
				promoteId: '__geoId' // Use computed ID (single or composite) for hover state
			});
		}

		// Add fill layer with zoom thresholds
		const layerConfig: maplibregl.LayerSpecification = {
			id: this.layerId,
			type: 'fill',
			source: this.sourceId,
			paint: {
				'fill-color': ['coalesce', ['get', '__color'], '#cccccc'],
				'fill-opacity': 0.7
			}
		};

		// Apply zoom thresholds if provided
		if (props.zoom_threshold) {
			layerConfig.minzoom = props.zoom_threshold[0];
			layerConfig.maxzoom = props.zoom_threshold[1];
		}

		const insertBeforeId = beforeId ?? getLabelInsertionId(map);

		// Only add if not already present
		if (!map.getLayer(this.layerId)) {
			map.addLayer(layerConfig, insertBeforeId);
		}

		// Add border layer with conditional styling and hover state
		const borderLayerConfig: maplibregl.LayerSpecification = {
			id: `${this.layerId}-border`,
			type: 'line',
			source: this.sourceId,
			paint: {
				'line-color': [
					'case',
					[
						'any',
						['boolean', ['feature-state', 'hover'], false],
						['boolean', ['feature-state', 'selected'], false]
					],
					// Hover/selected state colors - use border color but brighter
					theme === 'dark' ? '#ffffff' : '#000000',
					// Default: use calculated border color (darkened version of fill)
					['coalesce', ['get', '__borderColor'], unmatchedBorderColor]
				],
				'line-opacity': [
					'case',
					['boolean', ['feature-state', 'selected'], false],
					0.9,
					['boolean', ['feature-state', 'hover'], false],
					0.8,
					['case', ['get', '__matched'], 0.6, 0.1]
				],
				'line-width': [
					'case',
					['boolean', ['feature-state', 'selected'], false],
					2,
					['boolean', ['feature-state', 'hover'], false],
					1.5, // Thicker on hover
					1
				]
			}
		};

		// Apply same zoom thresholds to border
		if (props.zoom_threshold) {
			borderLayerConfig.minzoom = props.zoom_threshold[0];
			borderLayerConfig.maxzoom = props.zoom_threshold[1];
		}

		// Only add if not already present (also insert at same position as fill layer)
		if (!map.getLayer(`${this.layerId}-border`)) {
			map.addLayer(borderLayerConfig, insertBeforeId);
		}

		if (props.data_labels) {
			// Auto formats scale by the data's range, not the (overridable) color domain
			const minMax = values.length
				? { min: Math.min(...values), max: Math.max(...values) }
				: { min: null, max: null };
			this.addDataLabels(map, geojson.features, minMax, theme);
		}

		// Add tooltips if enabled
		if (props.tooltip !== false) {
			this.addTooltips(map, valueColumn, geojsonIdConfig);
		}

		if (this.crossFilter?.canSelect) {
			this.addClickSelection(map, areaIdColumn);
		}

		// Mark as added for legend visibility
		this.isAddedToMap = true;
		// A selection restored from the URL must show on a freshly (re)added layer.
		this.selectedGeoIds = new Set();
		this.fading = false;
		this.applySelection(map);
	}

	private addClickSelection(map: maplibregl.Map, areaIdColumn: string): void {
		this.clickHandler = (e: maplibregl.MapLayerMouseEvent) => {
			const feature = e.features?.[0];
			const geoId = feature?.properties?.__geoId;
			if (!feature?.properties?.__matched || typeof geoId !== 'string') return;
			if (!this.areaIdByGeoId.has(geoId)) return;
			// A point layer stacked on top owns the click.
			const pointLayerIds = this.getPointLayerIds();
			if (
				pointLayerIds.length > 0 &&
				map.queryRenderedFeatures(e.point, { layers: pointLayerIds }).length > 0
			)
				return;
			this.crossFilter?.toggle(
				{ [areaIdColumn]: this.areaIdByGeoId.get(geoId) },
				{ multi: isMultiSelectEvent(e.originalEvent), siblings: this.mapLayerBindings }
			);
		};
		map.on('click', this.layerId, this.clickHandler);
		// Clicking water or an area with no data clears this layer's selection (Power BI / Tableau).
		this.blankClickHandler = (e: maplibregl.MapMouseEvent) => {
			if (!this.crossFilter?.hasPeerSelection || !map.getLayer(this.layerId)) return;
			const layers = [this.layerId, ...this.getPointLayerIds().filter((id) => map.getLayer(id))];
			const hit = map
				.queryRenderedFeatures(e.point, { layers })
				.some((f) => f.layer.id !== this.layerId || f.properties?.__matched);
			if (!hit) this.crossFilter.clear();
		};
		map.on('click', this.blankClickHandler);
	}

	// Own point source, so MultiPolygons (islands, peninsulas) get one label, not one per part
	private addDataLabels(
		map: maplibregl.Map,
		features: GeoJSON.Feature[],
		minMax: { min: number | null; max: number | null },
		theme: 'light' | 'dark'
	): void {
		const props = this.props;
		const dataLabels = props.data_labels;
		if (!dataLabels) return;
		const fmt = dataLabels.fmt ?? props.value_fmt ?? 'num';
		const language = this.getLanguage();

		const labelFeatures: GeoJSON.Feature<GeoJSON.Point>[] = [];
		for (const feature of features) {
			if (feature.properties?.__matched !== true) continue;
			const point = getLabelPoint(feature.geometry);
			if (!point) continue;
			const value = feature.properties.__value;
			labelFeatures.push({
				type: 'Feature',
				properties: {
					__label: formatValue(
						value,
						fmt,
						String(value),
						minMax,
						undefined,
						undefined,
						undefined,
						language
					)
				},
				geometry: { type: 'Point', coordinates: point }
			});
		}

		if (!map.getSource(this.labelSourceId)) {
			map.addSource(this.labelSourceId, {
				type: 'geojson',
				data: { type: 'FeatureCollection', features: labelFeatures }
			});
		}

		const labelLayerConfig: maplibregl.LayerSpecification = {
			id: this.labelLayerId,
			type: 'symbol',
			source: this.labelSourceId,
			layout: {
				'text-field': ['get', '__label'],
				'text-font': getBoldFontStack(),
				'text-size': dataLabels.size,
				'text-rotate': dataLabels.rotate,
				'text-anchor': 'center',
				'text-allow-overlap': dataLabels.show_overlap,
				'text-ignore-placement': dataLabels.show_overlap
			},
			paint: {
				'text-color': dataLabels.color ?? (theme === 'dark' ? '#f5f5f5' : '#1f2937'),
				'text-halo-color': dataLabels.border_color ?? (theme === 'dark' ? '#000000' : '#ffffff'),
				'text-halo-width': 1.5
			}
		};

		if (props.zoom_threshold) {
			labelLayerConfig.minzoom = props.zoom_threshold[0];
			labelLayerConfig.maxzoom = props.zoom_threshold[1];
		}

		// Above the basemap labels: below them, state and city names win most collisions
		if (!map.getLayer(this.labelLayerId)) {
			map.addLayer(labelLayerConfig);
		}
	}

	private async addTooltips(
		map: maplibregl.Map,
		valueColumn: string,
		geojsonIdConfig: string | string[]
	): Promise<void> {
		const props = this.props;

		// Determine which GeoJSON property to use for display name:
		// 1. If name_property is explicitly set, use it
		// 2. If geojson_id is a simple string (custom GeoJSON), use that
		// 3. Otherwise default to 'NAME' (preset geographies)
		let nameProperty: string;
		if (props.name_property) {
			nameProperty = props.name_property;
		} else if (typeof geojsonIdConfig === 'string') {
			// Custom GeoJSON with simple key - use that as display name
			nameProperty = geojsonIdConfig;
		} else {
			// Composite key (preset geography) - use NAME
			nameProperty = 'NAME';
		}

		// Create a popup instance with echarts-like styling
		this.popup = await createMapTooltip();

		// Show popup and hover effect (only for matched areas)
		this.mouseMoveHandler = (e: maplibregl.MapLayerMouseEvent) => {
			if (!e.features?.[0]) return;

			const feature = e.features[0];
			const properties = feature.properties;
			if (!properties) return;

			// Check if there are point layer features at this location (they take priority)
			const pointLayerIds = this.getPointLayerIds();
			if (pointLayerIds.length > 0) {
				const pointFeatures = map.queryRenderedFeatures(e.point, {
					layers: pointLayerIds
				});
				if (pointFeatures.length > 0) {
					// Point layer has priority, don't show area tooltip
					this.popup?.remove();
					map.getCanvas().style.cursor = '';
					return;
				}
			}

			// Only apply hover effects and tooltip for matched areas
			if (!properties.__matched) {
				// Clear any previous hover state
				if (this.hoveredFeatureId !== undefined) {
					map.setFeatureState(
						{ source: this.sourceId, id: this.hoveredFeatureId },
						{ hover: false }
					);
					this.hoveredFeatureId = undefined;
				}
				this.popup?.remove();
				map.getCanvas().style.cursor = '';
				return;
			}

			// Update hover state on the feature
			if (e.features.length > 0) {
				// Remove hover from previous feature
				if (this.hoveredFeatureId !== undefined && this.hoveredFeatureId !== feature.id) {
					map.setFeatureState(
						{ source: this.sourceId, id: this.hoveredFeatureId },
						{ hover: false }
					);
				}

				this.hoveredFeatureId = feature.id;

				// Set hover on current feature
				if (this.hoveredFeatureId !== undefined) {
					map.setFeatureState(
						{ source: this.sourceId, id: this.hoveredFeatureId },
						{ hover: true }
					);
				}
			}

			// Get area name from GeoJSON property (not the matching key)
			const areaName = String(properties[nameProperty] ?? 'Unknown');

			// Build value fields array
			const valueFields: TooltipField[] = [];

			// Add main value field
			const value = properties.__value;
			valueFields.push({
				label: formatFieldLabel(valueColumn),
				value: value,
				format: props.value_fmt ?? 'num'
			});

			// Add custom tooltip fields
			if (props.tooltip_fields) {
				for (const field of props.tooltip_fields) {
					const fieldColumn = processColumnExpression({ value: field }, this.dialect).alias;
					const fieldValue = properties[fieldColumn];
					if (fieldValue !== undefined && fieldValue !== null) {
						valueFields.push({
							label: formatFieldLabel(fieldColumn),
							value: fieldValue,
							format: 'num'
						});
					}
				}
			}

			// Build tooltip content
			const content = buildTooltipHTML({
				title: areaName,
				valueFields,
				language: this.getLanguage()
			});

			// Update popup position and content
			this.popup!.setLngLat(e.lngLat).setHTML(content).addTo(map);

			// Change cursor to pointer
			map.getCanvas().style.cursor = 'pointer';
		};

		// Hide popup on mouse leave
		this.mouseLeaveHandler = () => {
			// Remove hover state
			if (this.hoveredFeatureId !== undefined) {
				map.setFeatureState({ source: this.sourceId, id: this.hoveredFeatureId }, { hover: false });
				this.hoveredFeatureId = undefined;
			}

			map.getCanvas().style.cursor = '';
			this.popup?.remove();
		};

		map.on('mousemove', this.layerId, this.mouseMoveHandler);
		map.on('mouseleave', this.layerId, this.mouseLeaveHandler);

		// Also hide tooltip on any zoom/pan to prevent cursor getting stuck
		const hideOnInteraction = () => {
			this.popup?.remove();
			if (this.hoveredFeatureId !== undefined) {
				map.setFeatureState({ source: this.sourceId, id: this.hoveredFeatureId }, { hover: false });
				this.hoveredFeatureId = undefined;
			}
		};
		map.on('zoomstart', hideOnInteraction);
		map.on('movestart', hideOnInteraction);
	}

	removeFromMap(map: maplibregl.Map): void {
		this.drawGeneration++;

		// Remove event listeners
		if (this.mouseMoveHandler) {
			map.off('mousemove', this.layerId, this.mouseMoveHandler);
			this.mouseMoveHandler = null;
		}
		if (this.mouseLeaveHandler) {
			map.off('mouseleave', this.layerId, this.mouseLeaveHandler);
			this.mouseLeaveHandler = null;
		}
		if (this.clickHandler) {
			map.off('click', this.layerId, this.clickHandler);
			this.clickHandler = null;
		}
		if (this.blankClickHandler) {
			map.off('click', this.blankClickHandler);
			this.blankClickHandler = null;
		}
		this.selectedGeoIds = new Set();
		this.fading = false;

		// Remove popup
		this.popup?.remove();
		this.popup = null;

		// Remove layers
		if (map.getLayer(this.labelLayerId)) {
			map.removeLayer(this.labelLayerId);
		}
		if (map.getSource(this.labelSourceId)) {
			map.removeSource(this.labelSourceId);
		}
		if (map.getLayer(`${this.layerId}-border`)) {
			map.removeLayer(`${this.layerId}-border`);
		}
		if (map.getLayer(this.layerId)) {
			map.removeLayer(this.layerId);
		}
		if (map.getSource(this.sourceId)) {
			map.removeSource(this.sourceId);
		}

		// Reset reactive state for legend
		this.isAddedToMap = false;
		this.colorScale = null;
		this.valueColumn = 'value';
		this.minValue = null;
		this.maxValue = null;
		this.midpoint = null;
		this.colorDomain = null;
	}
}
