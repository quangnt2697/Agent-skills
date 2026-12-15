#!/usr/bin/env node
/**
 * Snowplow / Iglu Tracking Plan Validator (`validate-tracking-plan.js`)
 *
 * Kiểm định file `workspace/issues/{issueKey}/spec/tracking-plan.json`:
 *   1. Cấu trúc JSON và metadata Snowplow (`tracker: "snowplow"`, `vendor: "io.encapital"`)
 *   2. Chuẩn đặt tên Event: `io_encapital_<module>_<action>` (`io_encapital_abc_xyz`)
 *   3. Chuẩn Iglu URI: `iglu:io.encapital/<module>_<action>/jsonschema/<M-R-A>`
 *   4. Đầy đủ khai báo JSON Schema type/required để phòng chống Snowplow Bad Rows
 *   5. Chặn rò rỉ PII plaintext trong payload tracking
 *
 * Sử dụng:
 *   node validate-tracking-plan.js <path/to/tracking-plan.json>
 */

import fs from 'node:fs';

const targetPath = process.argv[2];
if (!targetPath) {
  console.error('Usage: node validate-tracking-plan.js <path/to/tracking-plan.json>');
  process.exit(1);
}

const report = {
  status: 'pass',
  file: targetPath,
  eventCount: 0,
  failures: [],
  warnings: []
};

if (!fs.existsSync(targetPath)) {
  report.status = 'fail';
  report.failures.push({ rule: 'file-exists', message: `File not found: ${targetPath}` });
  console.log(JSON.stringify(report, null, 2));
  process.exit(1);
}

let plan;
try {
  plan = JSON.parse(fs.readFileSync(targetPath, 'utf8'));
} catch (err) {
  report.status = 'fail';
  report.failures.push({ rule: 'json-parse', message: `Invalid JSON: ${err.message}` });
  console.log(JSON.stringify(report, null, 2));
  process.exit(1);
}

const VALID_TRIGGER_TYPES = new Set(['screen_view', 'click', 'form_submit', 'api_result', 'impression']);
const VALID_JSON_TYPES = new Set(['string', 'integer', 'number', 'boolean', 'array', 'object']);
const VALID_PLATFORMS = new Set(['WEB', 'IOS', 'ANDROID']);
const EVENT_NAME_REGEX = /^io_encapital_[a-z0-9]+(_[a-z0-9]+)+$/;
const IGLU_URI_REGEX = /^iglu:io\.encapital\/[a-z0-9]+(_[a-z0-9]+)+\/jsonschema\/\d+-\d+-\d+$/;
const TRK_ID_REGEX = /^TRK-\d{2,}$/;
const DEFAULT_PII_FIELDS = new Set([
  'pin',
  'otp',
  'smart_otp',
  'password',
  'passcode',
  'cccd',
  'cmnd',
  'id_card',
  'passport_number',
  'access_token',
  'refresh_token',
  'jwt',
  'secret_key',
  'api_key',
  'cvv'
]);

if (plan.tracker !== 'snowplow') {
  report.failures.push({ rule: 'tracker', message: `Expected tracker "snowplow", got "${plan.tracker || ''}"` });
}

if (plan.vendor !== 'io.encapital') {
  report.failures.push({ rule: 'vendor', message: `Expected vendor "io.encapital", got "${plan.vendor || ''}"` });
}

const forbiddenPii = new Set(
  [...DEFAULT_PII_FIELDS, ...(Array.isArray(plan.piiForbiddenFields) ? plan.piiForbiddenFields : [])].map((f) =>
    String(f).toLowerCase()
  )
);

if (Array.isArray(plan.commonContexts)) {
  for (const ctx of plan.commonContexts) {
    const ctxName = ctx?.entityName || 'unknown-context';
    if (Array.isArray(ctx?.fields)) {
      for (const field of ctx.fields) {
        const fName = String(field || '').trim();
        if (forbiddenPii.has(fName.toLowerCase())) {
          report.failures.push({
            rule: 'pii-leak-context',
            context: ctxName,
            message: `Forbidden plaintext PII field "${fName}" detected in commonContext "${ctxName}"`
          });
        }
      }
    }
  }
}

if (!Array.isArray(plan.events) || plan.events.length === 0) {
  report.failures.push({ rule: 'events-non-empty', message: 'events must be a non-empty array' });
} else {
  report.eventCount = plan.events.length;
  const seenIds = new Set();
  const seenEventTriggers = new Set();

  for (const ev of plan.events) {
    const label = ev?.id || ev?.eventName || 'unknown-event';

    if (!ev?.id || !TRK_ID_REGEX.test(ev.id)) {
      report.failures.push({ rule: 'event-id', event: label, message: `Invalid event id "${ev?.id || ''}" (expected TRK-01, TRK-02...)` });
    } else if (seenIds.has(ev.id)) {
      report.failures.push({ rule: 'event-id-unique', event: label, message: `Duplicate event id "${ev.id}"` });
    } else {
      seenIds.add(ev.id);
    }

    if (!ev?.eventName || !EVENT_NAME_REGEX.test(ev.eventName)) {
      report.failures.push({
        rule: 'snowplow-naming',
        event: label,
        message: `Invalid eventName "${ev?.eventName || ''}" (must match io_encapital_<module>_<action>, snake_case)`
      });
    }

    if (!ev?.igluUri || !IGLU_URI_REGEX.test(ev.igluUri)) {
      report.failures.push({
        rule: 'iglu-uri',
        event: label,
        message: `Invalid igluUri "${ev?.igluUri || ''}" (must match iglu:io.encapital/<module>_<action>/jsonschema/<M-R-A>)`
      });
    } else if (ev?.eventName && EVENT_NAME_REGEX.test(ev.eventName)) {
      const suffix = ev.eventName.replace(/^io_encapital_/, '');
      const uriSchema = ev.igluUri.split('/')[1];
      if (uriSchema !== suffix) {
        report.failures.push({
          rule: 'iglu-name-parity',
          event: label,
          message: `eventName "${ev.eventName}" does not match igluUri schema "${uriSchema}"`
        });
      }
    }

    if (!VALID_TRIGGER_TYPES.has(ev?.triggerType)) {
      report.failures.push({
        rule: 'trigger-type',
        event: label,
        message: `Invalid triggerType "${ev?.triggerType || ''}" (allowed: ${[...VALID_TRIGGER_TYPES].join(', ')})`
      });
    } else if (ev?.eventName) {
      const pairKey = `${ev.eventName}::${ev.triggerType}`;
      if (seenEventTriggers.has(pairKey)) {
        report.warnings.push({
          rule: 'duplicate-event-trigger',
          event: label,
          message: `Duplicate eventName + triggerType combination "${ev.eventName}" (${ev.triggerType})`
        });
      } else {
        seenEventTriggers.add(pairKey);
      }
    }

    if (!ev?.triggerCondition || String(ev.triggerCondition).trim().length < 5) {
      report.failures.push({ rule: 'trigger-condition', event: label, message: 'Missing or too short triggerCondition' });
    }

    if (!Array.isArray(ev?.platforms) || ev.platforms.length === 0) {
      report.failures.push({ rule: 'platforms', event: label, message: 'platforms must be a non-empty array' });
    } else {
      for (const p of ev.platforms) {
        if (!VALID_PLATFORMS.has(String(p).toUpperCase())) {
          report.failures.push({ rule: 'platforms', event: label, message: `Invalid platform "${p}" (allowed: WEB, IOS, ANDROID)` });
        }
      }
    }

    if (!Array.isArray(ev?.params)) {
      report.failures.push({ rule: 'params', event: label, message: 'params must be an array' });
    } else {
      for (const param of ev.params) {
        const pName = String(param?.name || '').trim();
        if (!pName) {
          report.failures.push({ rule: 'param-name', event: label, message: 'Parameter missing name' });
          continue;
        }
        if (!VALID_JSON_TYPES.has(param?.type)) {
          report.failures.push({
            rule: 'param-type',
            event: label,
            message: `Parameter "${pName}" has invalid JSON Schema type "${param?.type || ''}"`
          });
        }
        if (typeof param?.required !== 'boolean') {
          report.failures.push({
            rule: 'param-required',
            event: label,
            message: `Parameter "${pName}" must declare boolean "required"`
          });
        }
        if (forbiddenPii.has(pName.toLowerCase()) && param?.piiMasked !== true) {
          report.failures.push({
            rule: 'pii-leak',
            event: label,
            message: `Forbidden plaintext PII field "${pName}" detected in tracking params (remove or hash with piiMasked: true)`
          });
        }
      }
    }

    if (!Array.isArray(ev?.linkedAC) || ev.linkedAC.length === 0) {
      report.warnings.push({ rule: 'linked-ac', event: label, message: 'Event has no linkedAC mapping' });
    }
  }
}

if (report.failures.length > 0) {
  report.status = 'fail';
}

console.log(JSON.stringify(report, null, 2));
if (report.status === 'fail') {
  process.exit(1);
}
