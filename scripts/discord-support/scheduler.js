/**
 * scheduler.js — Bộ lập lịch tự động trong Discord Support Bot:
 *  1. Daily Incremental KB Scan: 1 ngày 1 lần lúc 17:00 (Asia/Ho_Chi_Minh)
 *  2. Weekly Auto Template Synthesis: 1 tuần 1 lần (mặc định Chủ nhật 17:30, không cần duyệt Slack)
 *
 * Lưu trạng thái ngày/tuần đã chạy vào `kb_sync_state` để tránh chạy lặp khi bot restart.
 */

import { scanDiscordHistoryToKb } from './kb-scan-discord.js';
import { getSyncState, setSyncState } from './kb-store.js';
import { synthesizeWeeklyTemplates } from './kb-synthesize-templates.js';

export function parseTimeHm(raw, fallbackHour, fallbackMinute) {
  const match = String(raw || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return { hour: fallbackHour, minute: fallbackMinute };
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return { hour: fallbackHour, minute: fallbackMinute };
  }
  return { hour, minute };
}

export function getZonedParts(date, timeZone = 'Asia/Ho_Chi_Minh') {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
  const parts = Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
  const weekdayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  const hour = Number(parts.hour === '24' ? '0' : parts.hour);
  const minute = Number(parts.minute);
  const dayOfWeek = weekdayMap[parts.weekday] ?? date.getDay();
  const ymd = `${parts.year}-${parts.month}-${parts.day}`;

  // Tính ISO week key (YYYY-Www) dựa trên ngày địa phương
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  const isoDay = utcDate.getUTCDay() || 7;
  utcDate.setUTCDate(utcDate.getUTCDate() + 4 - isoDay);
  const yearStart = new Date(Date.UTC(utcDate.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((utcDate - yearStart) / 86400000) + 1) / 7);
  const weekKey = `${utcDate.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;

  return { year, month, day, dayOfWeek, hour, minute, ymd, weekKey };
}

export function createKbScheduler(cfg, deps = {}) {
  const timeZone = deps.timeZone || cfg.scheduler?.timeZone || 'Asia/Ho_Chi_Minh';
  const tickIntervalMs = Number(deps.tickIntervalMs || 60_000);
  const nowFn = deps.nowFn || (() => new Date());
  const runDailyScan = deps.runDailyScan || ((c) => scanDiscordHistoryToKb(c, { incremental: true }));
  const runWeeklySynth = deps.runWeeklySynth || ((c) => synthesizeWeeklyTemplates(c));
  const logger = deps.logger || console;

  const dailyEnabled = cfg.scheduler?.dailyScanEnabled !== false;
  const dailyTime = parseTimeHm(cfg.scheduler?.dailyScanTime, 17, 0);

  const weeklyEnabled = cfg.scheduler?.weeklySynthEnabled !== false;
  const weeklyDay = Number.isInteger(cfg.scheduler?.weeklySynthDay) ? cfg.scheduler.weeklySynthDay : 0; // 0 = Chủ nhật
  const weeklyTime = parseTimeHm(cfg.scheduler?.weeklySynthTime, 17, 30);

  let timer = null;
  let runningDaily = false;
  let runningWeekly = false;

  async function tick() {
    const now = nowFn();
    const parts = getZonedParts(now, timeZone);
    const nowMins = parts.hour * 60 + parts.minute;
    const result = { dailyTriggered: false, weeklyTriggered: false };

    // 1. Daily Incremental Scan (mặc định 17:00 mỗi ngày)
    const dailyTargetMins = dailyTime.hour * 60 + dailyTime.minute;
    if (dailyEnabled && !runningDaily && nowMins >= dailyTargetMins) {
      const lastDailyDate = getSyncState(cfg.dbPath, 'daily_scan_last_date');
      if (lastDailyDate !== parts.ymd) {
        runningDaily = true;
        result.dailyTriggered = true;
        try {
          logger.log(`[kb-scheduler] Bắt đầu auto-scan tri thức hàng ngày (${parts.ymd} ${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')})...`);
          const res = await runDailyScan(cfg);
          setSyncState(cfg.dbPath, 'daily_scan_last_date', parts.ymd);
          logger.log(`[kb-scheduler] Hoàn tất auto-scan hàng ngày: savedQa=${res?.savedQa ?? 0}, threads=${res?.scannedThreads ?? 0}, helpMsgs=${res?.scannedHelpMessages ?? 0}`);
        } catch (err) {
          logger.warn('[kb-scheduler] Lỗi auto-scan tri thức hàng ngày:', err.message);
        } finally {
          runningDaily = false;
        }
      }
    }

    // 2. Weekly Template Synthesis (mặc định Chủ nhật 17:30, tự lưu không cần duyệt Slack)
    const weeklyTargetMins = weeklyTime.hour * 60 + weeklyTime.minute;
    if (weeklyEnabled && !runningWeekly && parts.dayOfWeek === weeklyDay && nowMins >= weeklyTargetMins) {
      const lastWeeklyKey = getSyncState(cfg.dbPath, 'weekly_synth_last_week');
      if (lastWeeklyKey !== parts.weekKey) {
        runningWeekly = true;
        result.weeklyTriggered = true;
        try {
          logger.log(`[kb-scheduler] Bắt đầu tự động tổng hợp mẫu trả lời tuần ${parts.weekKey}...`);
          const res = await runWeeklySynth(cfg);
          setSyncState(cfg.dbPath, 'weekly_synth_last_week', parts.weekKey);
          logger.log(`[kb-scheduler] Hoàn tất tổng hợp mẫu trả lời tuần ${parts.weekKey}: saved=${res?.savedTemplates ?? 0}, rejected=${res?.rejectedTemplates ?? 0}, skipped=${Boolean(res?.skipped)}`);
        } catch (err) {
          logger.warn('[kb-scheduler] Lỗi tổng hợp mẫu trả lời hàng tuần:', err.message);
        } finally {
          runningWeekly = false;
        }
      }
    }

    return result;
  }

  function start() {
    if (timer) return;
    if (!dailyEnabled && !weeklyEnabled) return;
    const dayNames = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
    logger.log(
      `⏰ KB Auto-Scheduler đã bật (${timeZone}): ` +
      `Daily Scan=${dailyEnabled ? `${String(dailyTime.hour).padStart(2, '0')}:${String(dailyTime.minute).padStart(2, '0')}` : 'OFF'} | ` +
      `Weekly Templates=${weeklyEnabled ? `${dayNames[weeklyDay] || weeklyDay} ${String(weeklyTime.hour).padStart(2, '0')}:${String(weeklyTime.minute).padStart(2, '0')}` : 'OFF'}`
    );
    timer = setInterval(() => {
      tick().catch((err) => logger.warn('[kb-scheduler] Tick error:', err.message));
    }, tickIntervalMs);
    if (typeof timer.unref === 'function') timer.unref();
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  return { start, stop, tick };
}
