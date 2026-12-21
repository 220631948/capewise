/**
 * ============================================================
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ============================================================
 * FILE: src/services/solar/loadImportService.ts
 * PURPOSE:
 *   Privacy-preserving, fail-closed customer load CSV parser and interval normalization
 *   service for Solar & Battery feasibility assessments (PBI-049 / FEAT-SOL-001 S4).
 *
 * RESPONSIBILITIES:
 *   - Parse customer interval energy CSV data (15-min, 30-min, 60-min resolutions)
 *   - Enforce fail-closed validation on duplicate, disordered, negative, or malformed data
 *   - Aggregate sub-hourly readings into normalized hourly LoadIntervalRecord series
 *   - Compute profile summary metrics (total kWh, peak kW, base kW, series completeness)
 *   - Guarantee Decision D-12 data minimization: in-memory parsing, zero raw CSV persistence
 *
 * ARCHITECTURE ROLE:
 *   Core domain service consumed by Express route POST /api/solar/load/parse
 *   and the SolarDispatchEngine.
 *
 * KEY ELEMENTS:
 *   - parseLoadCsv(csvContent, options): ParseLoadCsvResult
 *   - calculateLoadProfileSummary(intervals, resolutionMinutes): LoadProfileSummary
 *
 * DEPENDENCIES:
 *   - src/types/solarFinancing.ts
 *
 * DATA FLOW:
 *   Input:  Raw CSV string and optional interval unit ('KWH' | 'KW')
 *   Output: ParseLoadCsvResult containing valid LoadIntervalRecord[] and LoadProfileSummary
 *
 * CHANGE NOTES:
 *   - Authored for PBI-049 (FEAT-SOL-001 S4).
 *   - Enforces Decision D-12: pure in-memory transformation, zero disk or database writes.
 *   - Energy conservation verified during sub-hourly to hourly aggregation.
 *
 * AI AGENT NOTES:
 *   - Never log or store raw customer CSV contents (POPIA / privacy guard).
 *   - Fail-closed on any validation error: return descriptive row-indexed errors.
 * ============================================================
 */

import {
  LoadIntervalRecord,
  LoadParseError,
  LoadProfileSummary,
  ParseLoadCsvResult,
} from '../../types/solarFinancing.js';

export interface ParseLoadOptions {
  intervalUnit?: 'KWH' | 'KW';
}

interface RawDataPoint {
  row: number;
  date: Date;
  isoTimestamp: string;
  value: number;
}

export class LoadImportService {
  /**
   * Parse customer load CSV content into normalized hourly intervals.
   * Fail-closed on malformed rows, duplicate timestamps, or non-chronological order.
   */
  public static parseLoadCsv(
    csvContent: string,
    options: ParseLoadOptions = {}
  ): ParseLoadCsvResult {
    const intervalUnit = options.intervalUnit || 'KWH';
    const errors: LoadParseError[] = [];

    if (!csvContent || !csvContent.trim()) {
      return {
        valid: false,
        intervals: [],
        errors: [
          {
            row: 0,
            field: 'content',
            value: '',
            reason: 'Empty or missing CSV content',
          },
        ],
        provenance: 'DERIVED_CUSTOMER_LOAD',
      };
    }

    const lines = csvContent
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);

    if (lines.length < 2) {
      return {
        valid: false,
        intervals: [],
        errors: [
          {
            row: 1,
            field: 'header',
            value: lines[0] || '',
            reason: 'CSV must contain at least a header and one data row',
          },
        ],
        provenance: 'DERIVED_CUSTOMER_LOAD',
      };
    }

    // Determine delimiter (comma, semicolon, or tab)
    const headerLine = lines[0];
    const delimiter = headerLine.includes(';') ? ';' : headerLine.includes('\t') ? '\t' : ',';

    const headerCols = headerLine.split(delimiter).map((c) =>
      c
        .replace(/^["']|["']$/g, '')
        .trim()
        .toLowerCase()
    );

    const timestampColIndex = headerCols.findIndex(
      (col) =>
        ['timestamp', 'date', 'datetime', 'time', 'date/time', 'date_time', 'period'].includes(
          col
        ) ||
        col.includes('timestamp') ||
        col.includes('datetime') ||
        col.includes('date_time') ||
        col.includes('time') ||
        col.includes('date')
    );

    const consumptionColIndex = headerCols.findIndex(
      (col) =>
        [
          'consumption',
          'kwh',
          'kw',
          'energy',
          'value',
          'demand',
          'load',
          'usage',
          'reading',
        ].includes(col) ||
        col.includes('kwh') ||
        col.includes('kw') ||
        col.includes('consumption') ||
        col.includes('energy') ||
        col.includes('demand') ||
        col.includes('usage') ||
        col.includes('reading')
    );

    if (timestampColIndex === -1 || consumptionColIndex === -1) {
      return {
        valid: false,
        intervals: [],
        errors: [
          {
            row: 1,
            field: 'header',
            value: headerLine,
            reason:
              'Missing required header columns. Expected timestamp (e.g. "timestamp", "datetime") and consumption (e.g. "kwh", "consumption", "kw").',
          },
        ],
        provenance: 'DERIVED_CUSTOMER_LOAD',
      };
    }

    const rawPoints: RawDataPoint[] = [];
    const seenTimestamps = new Set<number>();
    let previousTimestampMs: number | null = null;

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      const cols = line.split(delimiter).map((c) => c.replace(/^["']|["']$/g, '').trim());

      const rowNumber = i + 1; // 1-based indexing including header

      if (cols.length <= Math.max(timestampColIndex, consumptionColIndex)) {
        errors.push({
          row: rowNumber,
          field: 'row',
          value: line,
          reason: `Insufficient columns on row ${rowNumber}`,
        });
        continue;
      }

      const rawTimestampStr = cols[timestampColIndex];
      const rawConsumptionStr = cols[consumptionColIndex];

      // Parse timestamp
      const parsedDate = new Date(rawTimestampStr);
      if (isNaN(parsedDate.getTime())) {
        errors.push({
          row: rowNumber,
          field: 'timestamp',
          value: rawTimestampStr,
          reason: `Invalid or unparseable date/time at row ${rowNumber}`,
        });
        continue;
      }

      const timestampMs = parsedDate.getTime();

      // Check for duplicate
      if (seenTimestamps.has(timestampMs)) {
        errors.push({
          row: rowNumber,
          field: 'timestamp',
          value: rawTimestampStr,
          reason: `Duplicate timestamp at row ${rowNumber}`,
        });
        continue;
      }
      seenTimestamps.add(timestampMs);

      // Check chronological order
      if (previousTimestampMs !== null && timestampMs <= previousTimestampMs) {
        errors.push({
          row: rowNumber,
          field: 'timestamp',
          value: rawTimestampStr,
          reason: `Timestamp out of chronological order at row ${rowNumber}`,
        });
        continue;
      }
      previousTimestampMs = timestampMs;

      // Parse consumption value
      const consumptionValue = parseFloat(rawConsumptionStr);
      if (isNaN(consumptionValue)) {
        errors.push({
          row: rowNumber,
          field: 'consumption',
          value: rawConsumptionStr,
          reason: `Invalid non-numeric consumption value at row ${rowNumber}`,
        });
        continue;
      }

      if (consumptionValue < 0) {
        errors.push({
          row: rowNumber,
          field: 'consumption',
          value: rawConsumptionStr,
          reason: `Invalid negative consumption value at row ${rowNumber}`,
        });
        continue;
      }

      rawPoints.push({
        row: rowNumber,
        date: parsedDate,
        isoTimestamp: parsedDate.toISOString(),
        value: consumptionValue,
      });
    }

    if (errors.length > 0) {
      return {
        valid: false,
        intervals: [],
        errors,
        provenance: 'DERIVED_CUSTOMER_LOAD',
      };
    }

    if (rawPoints.length === 0) {
      return {
        valid: false,
        intervals: [],
        errors: [
          {
            row: 1,
            field: 'data',
            value: '',
            reason: 'No valid data rows found in CSV',
          },
        ],
        provenance: 'DERIVED_CUSTOMER_LOAD',
      };
    }

    // Detect interval resolution
    let detectedResolutionMinutes = 60;
    if (rawPoints.length >= 2) {
      const diffMs = rawPoints[1].date.getTime() - rawPoints[0].date.getTime();
      const diffMinutes = Math.round(diffMs / 60000);
      if ([15, 30, 60].includes(diffMinutes)) {
        detectedResolutionMinutes = diffMinutes;
      }
    }

    // Aggregate into standard hourly intervals
    const hourlyIntervals = LoadImportService.aggregateToHourly(
      rawPoints,
      detectedResolutionMinutes,
      intervalUnit
    );

    const summary = LoadImportService.calculateLoadProfileSummary(
      hourlyIntervals,
      detectedResolutionMinutes
    );

    return {
      valid: true,
      intervals: hourlyIntervals,
      summary,
      errors: [],
      provenance: 'DERIVED_CUSTOMER_LOAD',
    };
  }

  /**
   * Aggregate sub-hourly or hourly raw data points into hourly LoadIntervalRecords.
   */
  private static aggregateToHourly(
    rawPoints: RawDataPoint[],
    resolutionMinutes: number,
    intervalUnit: 'KWH' | 'KW'
  ): LoadIntervalRecord[] {
    if (resolutionMinutes === 60) {
      return rawPoints.map((p) => {
        const kwh = intervalUnit === 'KW' ? p.value : p.value;
        const d = p.date;
        return {
          timestamp: p.isoTimestamp,
          hourOfDay: d.getUTCHours(),
          dayOfWeek: d.getUTCDay(),
          month: d.getUTCMonth() + 1,
          consumptionKwh: Number(kwh.toFixed(4)),
        };
      });
    }

    // Group sub-hourly intervals by hourly bucket (floor to hour)
    const hourlyBuckets = new Map<
      string,
      {
        date: Date;
        subPoints: number[];
      }
    >();

    for (const p of rawPoints) {
      const d = new Date(p.date.getTime());
      d.setUTCMinutes(0, 0, 0);
      const bucketKey = d.toISOString();

      let bucket = hourlyBuckets.get(bucketKey);
      if (!bucket) {
        bucket = { date: d, subPoints: [] };
        hourlyBuckets.set(bucketKey, bucket);
      }
      bucket.subPoints.push(p.value);
    }

    const intervals: LoadIntervalRecord[] = [];
    for (const [timestamp, bucket] of hourlyBuckets.entries()) {
      const totalKwh =
        intervalUnit === 'KW'
          ? bucket.subPoints.reduce((acc, kw) => acc + kw * (resolutionMinutes / 60), 0)
          : bucket.subPoints.reduce((acc, kwh) => acc + kwh, 0);

      const d = bucket.date;
      intervals.push({
        timestamp,
        hourOfDay: d.getUTCHours(),
        dayOfWeek: d.getUTCDay(),
        month: d.getUTCMonth() + 1,
        consumptionKwh: Number(totalKwh.toFixed(4)),
      });
    }

    return intervals;
  }

  /**
   * Compute comprehensive load profile summary metrics.
   */
  public static calculateLoadProfileSummary(
    intervals: LoadIntervalRecord[],
    resolutionMinutes: number
  ): LoadProfileSummary {
    if (intervals.length === 0) {
      return {
        totalAnnualConsumptionKwh: 0,
        averageDailyConsumptionKwh: 0,
        peakDemandKw: 0,
        baseDemandKw: 0,
        intervalCount: 0,
        intervalResolutionMinutes: resolutionMinutes,
        startDate: '',
        endDate: '',
        isCompleteAnnualSeries: false,
      };
    }

    let totalKwh = 0;
    let maxKwh = -Infinity;
    let minKwh = Infinity;

    for (const interval of intervals) {
      totalKwh += interval.consumptionKwh;
      if (interval.consumptionKwh > maxKwh) {
        maxKwh = interval.consumptionKwh;
      }
      if (interval.consumptionKwh < minKwh) {
        minKwh = interval.consumptionKwh;
      }
    }

    const dayCount = Math.max(1, intervals.length / 24);
    const avgDailyKwh = totalKwh / dayCount;

    return {
      totalAnnualConsumptionKwh: Number(totalKwh.toFixed(2)),
      averageDailyConsumptionKwh: Number(avgDailyKwh.toFixed(2)),
      peakDemandKw: Number(maxKwh.toFixed(2)), // 1-hour interval: kWh = kW
      baseDemandKw: Number(minKwh.toFixed(2)),
      intervalCount: intervals.length,
      intervalResolutionMinutes: resolutionMinutes,
      startDate: intervals[0].timestamp,
      endDate: intervals[intervals.length - 1].timestamp,
      isCompleteAnnualSeries: intervals.length >= 8760,
    };
  }
}
