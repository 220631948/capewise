/**
 * ============================================================
 * FILE: src/pages/app/map/__tests__/mapOverlayRegistry.unit.test.ts
 * PURPOSE:
 *   Unit tests for synthetic mock planning and zoning GeoJSON overlays.
 * ============================================================
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { useOverlayRegistry } from "@/store/overlayRegistryStore";
import {
  zonationOverlayGeoJson,
  landUseOverlayGeoJson,
  heritageOverlayGeoJson,
  d3ZoningIntensityGeoJson,
  getD3ZoningIntensityGeoJson,
} from "../mapOverlayRegistry";

test("zonationOverlayGeoJson has valid Cape Town features and properties", () => {
  assert.equal(zonationOverlayGeoJson.type, "FeatureCollection");
  assert.equal(zonationOverlayGeoJson.features.length, 3);

  for (const feature of zonationOverlayGeoJson.features) {
    assert.equal(feature.type, "Feature");
    assert.equal(feature.geometry.type, "Polygon");
    assert.ok(feature.properties.zone);
    assert.ok(feature.properties.color);
    assert.ok(feature.properties.label);

    // Validate EPSG:4326 Cape Town coordinates [lng, lat]
    for (const ring of feature.geometry.coordinates) {
      for (const [lng, lat] of ring) {
        assert.ok(lng >= 18.0 && lng <= 19.0, `Longitude ${lng} out of Cape Town bounds`);
        assert.ok(lat <= -33.0 && lat >= -35.0, `Latitude ${lat} out of Cape Town bounds`);
      }
    }
  }
});

test("landUseOverlayGeoJson and heritageOverlayGeoJson have valid geometry and coordinates", () => {
  assert.equal(landUseOverlayGeoJson.features.length, 2);
  assert.equal(heritageOverlayGeoJson.features.length, 1);

  const heritage = heritageOverlayGeoJson.features[0];
  assert.equal(heritage.id, "heritage-1");
  assert.ok(heritage.properties.status.includes("Table Mountain"));

  for (const [lng, lat] of heritage.geometry.coordinates[0]) {
    assert.ok(lng >= 18.0 && lng <= 19.0);
    assert.ok(lat <= -33.0 && lat >= -35.0);
  }
});

test("getD3ZoningIntensityGeoJson generates 8 buffered density hub polygons", () => {
  const intensityData = getD3ZoningIntensityGeoJson();
  assert.equal(intensityData.type, "FeatureCollection");
  assert.equal(intensityData.features.length, 8);

  for (const feature of intensityData.features) {
    assert.ok(feature.properties.name);
    assert.ok(typeof feature.properties.intensity === "number");
    assert.ok(feature.properties.color.startsWith("rgb("));
    assert.equal(feature.properties.opacity, 0.55);
    assert.ok(feature.geometry.type === "Polygon" || feature.geometry.type === "MultiPolygon");
  }

  // Precomputed instance matches
  assert.equal(d3ZoningIntensityGeoJson.features.length, 8);
});

test("overlayRegistryStore dismisses collaboration-panel on Escape and restores registered focus without closing tools", () => {
  useOverlayRegistry.setState({
    activeMajorOverlay: "none",
    overlayReturnFocus: null,
    activeOverlayTriggerElement: null,
    activePrimaryTool: "draw",
    activeContextualTool: "none",
    isModalLocked: false,
  });

  let restoredCount = 0;
  useOverlayRegistry.getState().setActiveMajorOverlay("collaboration-panel");
  assert.equal(useOverlayRegistry.getState().activeMajorOverlay, "collaboration-panel");

  useOverlayRegistry.getState().registerOverlayReturnFocus("collaboration-panel", () => {
    restoredCount += 1;
    return true;
  });

  const consumed = useOverlayRegistry.getState().handleGlobalEscape();
  assert.equal(consumed, true);
  assert.equal(restoredCount, 1);
  assert.equal(useOverlayRegistry.getState().activeMajorOverlay, "none");
  assert.equal(useOverlayRegistry.getState().overlayReturnFocus, null);
  assert.equal(
    useOverlayRegistry.getState().activePrimaryTool,
    "draw",
    "dismissing collaboration-panel must leave underlying primary map tool active",
  );
});

test("overlayRegistryStore clears previous overlay return focus without restoring on direct overlay switch", () => {
  useOverlayRegistry.setState({
    activeMajorOverlay: "none",
    overlayReturnFocus: null,
    activeOverlayTriggerElement: null,
    isModalLocked: false,
  });

  let restoredA = 0;
  useOverlayRegistry.getState().setActiveMajorOverlay("right-drawer");
  useOverlayRegistry.getState().registerOverlayReturnFocus("right-drawer", () => {
    restoredA += 1;
    return true;
  });

  // Switch directly to suitability-studio
  useOverlayRegistry.getState().setActiveMajorOverlay("suitability-studio");
  assert.equal(useOverlayRegistry.getState().activeMajorOverlay, "suitability-studio");
  assert.equal(restoredA, 0, "switching overlays must not restore focus to overlay A trigger");
  assert.equal(useOverlayRegistry.getState().overlayReturnFocus, null);

  // Clean up
  useOverlayRegistry.getState().setActiveMajorOverlay("none");
});

test("overlayRegistryStore enforces mutual exclusivity across Measure, Buffer, and Corridor", () => {
  useOverlayRegistry.setState({
    activeMajorOverlay: "none",
    activePrimaryTool: "none",
    activeContextualTool: "none",
    showBuffer: false,
    isBufferPanelOpen: false,
    isCorridorPanelOpen: false,
    isMeasuringMode: false,
    isModalLocked: false,
  });

  // 1. Activate Buffer
  useOverlayRegistry.getState().setShowBuffer(true);
  useOverlayRegistry.getState().setBufferPanelOpen(true);
  assert.equal(useOverlayRegistry.getState().activePrimaryTool, "buffer");
  assert.equal(useOverlayRegistry.getState().activeContextualTool, "buffer");
  assert.equal(useOverlayRegistry.getState().showBuffer, true);
  assert.equal(useOverlayRegistry.getState().isBufferPanelOpen, true);

  // 2. Activate Corridor while Buffer is active -> Buffer must yield
  useOverlayRegistry.getState().setCorridorPanelOpen(true);
  assert.equal(useOverlayRegistry.getState().activePrimaryTool, "corridor");
  assert.equal(useOverlayRegistry.getState().activeContextualTool, "corridor");
  assert.equal(useOverlayRegistry.getState().isCorridorPanelOpen, true);
  assert.equal(useOverlayRegistry.getState().showBuffer, false);
  assert.equal(useOverlayRegistry.getState().isBufferPanelOpen, false);

  // 3. Activate Measure while Corridor is active -> Corridor must yield
  useOverlayRegistry.getState().setIsMeasuringMode(true);
  assert.equal(useOverlayRegistry.getState().activePrimaryTool, "measure");
  assert.equal(useOverlayRegistry.getState().activeContextualTool, "measurement");
  assert.equal(useOverlayRegistry.getState().isMeasuringMode, true);
  assert.equal(useOverlayRegistry.getState().isCorridorPanelOpen, false);

  // 4. Exit Tool Mode (setActivePrimaryTool('none')) closes Measure cleanly
  useOverlayRegistry.getState().setActivePrimaryTool("none");
  assert.equal(useOverlayRegistry.getState().activePrimaryTool, "none");
  assert.equal(useOverlayRegistry.getState().activeContextualTool, "none");
  assert.equal(useOverlayRegistry.getState().isMeasuringMode, false);
});

test("overlayRegistryStore handleGlobalEscape dismisses Corridor, Measure, and Buffer deterministically", () => {
  useOverlayRegistry.setState({
    activeMajorOverlay: "none",
    activePrimaryTool: "none",
    activeContextualTool: "none",
    activeSearch: "closed",
    showSpatialBuilder: false,
    showBuffer: false,
    isBufferPanelOpen: false,
    isCorridorPanelOpen: false,
    isMeasuringMode: false,
    isModalLocked: false,
  });

  // Corridor Escape
  useOverlayRegistry.getState().setCorridorPanelOpen(true);
  assert.equal(useOverlayRegistry.getState().handleGlobalEscape(), true);
  assert.equal(useOverlayRegistry.getState().isCorridorPanelOpen, false);
  assert.equal(useOverlayRegistry.getState().activePrimaryTool, "none");
  assert.equal(useOverlayRegistry.getState().activeContextualTool, "none");

  // Measure Escape
  useOverlayRegistry.getState().setIsMeasuringMode(true);
  assert.equal(useOverlayRegistry.getState().handleGlobalEscape(), true);
  assert.equal(useOverlayRegistry.getState().isMeasuringMode, false);
  assert.equal(useOverlayRegistry.getState().activePrimaryTool, "none");
  assert.equal(useOverlayRegistry.getState().activeContextualTool, "none");

  // Buffer Escape (panel closes first, then tool layer)
  useOverlayRegistry.getState().setShowBuffer(true);
  useOverlayRegistry.getState().setBufferPanelOpen(true);
  assert.equal(useOverlayRegistry.getState().handleGlobalEscape(), true);
  assert.equal(useOverlayRegistry.getState().isBufferPanelOpen, false);
  assert.equal(useOverlayRegistry.getState().showBuffer, true);
  assert.equal(useOverlayRegistry.getState().handleGlobalEscape(), true);
  assert.equal(useOverlayRegistry.getState().showBuffer, false);
  assert.equal(useOverlayRegistry.getState().activePrimaryTool, "none");
  assert.equal(useOverlayRegistry.getState().activeContextualTool, "none");
});

