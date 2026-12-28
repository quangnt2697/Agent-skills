/**
 * config.js — Nạp cấu hình tập trung cho Discord Support Bot (Single Source of Truth).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '..', '..');

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

function splitCsv(raw) {
  return String(raw || '')
    .split(/[,;]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function loadSupportConfig(rootDir = ROOT_DIR, env = process.env) {
  const customCfgPath = path.join(rootDir, 'config', 'discord-support.json');
  const exampleCfgPath = path.join(rootDir, 'config', 'discord-support.json.example');
  const cfgPath = fs.existsSync(customCfgPath) ? customCfgPath : exampleCfgPath;

  let fileCfg = {};
  if (fs.existsSync(cfgPath)) {
    fileCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  }

  const forumChannelId = String(env.DISCORD_FORUM_CHANNEL_ID || fileCfg.channels?.forumDiscussionId || '').trim();
  const helpChannelId = String(env.DISCORD_HELP_CHANNEL_ID || fileCfg.channels?.helpChannelId || '').trim();
  const staffRoleIds = new Set([
    ...(Array.isArray(fileCfg.staffRoleIds) ? fileCfg.staffRoleIds : []),
    ...splitCsv(env.DISCORD_STAFF_ROLE_IDS)
  ].map(String));
  const staffUserIds = new Set([
    ...(Array.isArray(fileCfg.staffUserIds) ? fileCfg.staffUserIds : []),
    ...splitCsv(env.DISCORD_STAFF_USER_IDS)
  ].map(String));

  const slackDirectory = fileCfg.slackDirectory && typeof fileCfg.slackDirectory === 'object'
    ? fileCfg.slackDirectory
    : {};
  const expandEnvRef = (raw) => {
    const s = String(raw || '').trim();
    if (!s) return '';
    const match = s.match(/^\$\{([A-Z0-9_]+)\}$/);
    return match ? String(env[match[1]] || '').trim() : s;
  };
  const resolveSlackRef = (raw) => {
    const key = String(raw || '').trim();
    if (!key) return '';
    if (Object.prototype.hasOwnProperty.call(slackDirectory, key)) {
      return expandEnvRef(slackDirectory[key]);
    }
    return expandEnvRef(key);
  };
  const resolvedRouting = (Array.isArray(fileCfg.routing) ? fileCfg.routing : []).map((rule) => {
    const explicitIds = [
      ...(Array.isArray(rule.slackUserIds) ? rule.slackUserIds : []),
      ...(rule.slackUserId ? [rule.slackUserId] : [])
    ].map(expandEnvRef).filter(Boolean);
    const fromAssignees = (Array.isArray(rule.assignees) ? rule.assignees : [])
      .map(resolveSlackRef)
      .filter(Boolean);
    const mergedIds = [...new Set(explicitIds.length > 0 ? explicitIds : fromAssignees)];
    return {
      ...rule,
      slackUserIds: mergedIds
    };
  });
  const explicitFallback = Array.isArray(fileCfg.fallbackRoundRobinSlackUserIds)
    ? fileCfg.fallbackRoundRobinSlackUserIds.map(expandEnvRef).filter(Boolean)
    : [];
  const fallbackFromAssignees = (Array.isArray(fileCfg.fallbackAssignees) ? fileCfg.fallbackAssignees : [])
    .map(resolveSlackRef)
    .filter(Boolean);
  const allRoutingSlackUserIds = [...new Set(resolvedRouting.flatMap((r) => r.slackUserIds).filter(Boolean))];
  const resolvedFallbackIds = explicitFallback.length > 0
    ? explicitFallback
    : (fallbackFromAssignees.length > 0 ? fallbackFromAssignees : allRoutingSlackUserIds);
  const allPrimarySlackUserIds = [...new Set([...resolvedFallbackIds, ...allRoutingSlackUserIds])];

  const defaultDiscordDb = path.join(rootDir, '.discord-data', 'discord-support.db');
  const legacyDiscordDb = path.join(rootDir, '.n8n-data', 'discord-support.db');
  const resolvedDbPath = String(env.DISCORD_DB_PATH || '').trim()
    || (!fs.existsSync(defaultDiscordDb) && fs.existsSync(legacyDiscordDb) ? legacyDiscordDb : defaultDiscordDb);

  const localAiBaseUrl = String(env.LOCAL_AI_BASE_URL || env.ANTHROPIC_BASE_URL || '').trim();
  const localAiApiKey = String(env.LOCAL_AI_API_KEY || env.ANTHROPIC_AUTH_TOKEN || '').trim();
  const localAiModel = String(env.LOCAL_AI_MODEL || env.ANTHROPIC_MODEL || 'deepseek-v4.1-flash-uncensored').trim();
  const localAiEnabledFlag = !/^(false|0|no|off)$/i.test(String(env.LOCAL_AI_ENABLED ?? 'true').trim());

  return {
    rootDir,
    configSource: path.relative(rootDir, cfgPath),
    dbPath: resolvedDbPath,
    localAi: {
      enabled: localAiEnabledFlag && Boolean(localAiBaseUrl && localAiApiKey && !/^your_.*_here$/i.test(localAiApiKey)),
      baseUrl: localAiBaseUrl,
      apiKey: localAiApiKey,
      model: localAiModel || 'deepseek-v4.1-flash-uncensored',
      protocol: 'anthropic'
    },
    discord: {
      botToken: String(env.DISCORD_BOT_TOKEN || '').trim(),
      guildId: String(env.DISCORD_GUILD_ID || '').trim(),
      forumChannelId,
      helpChannelId,
      staffRoleIds,
      staffUserIds,
      replyEnabled: !/^(false|0|no|off)$/i.test(String(env.DISCORD_REPLY_ENABLED ?? fileCfg.discord?.replyEnabled ?? 'true').trim())
    },
    slack: (() => {
      const webhookUrl = String(env.SLACK_SUPPORT_WEBHOOK_URL || env.SLACK_WEBHOOK_URL || '').trim();
      const botToken = String(env.SLACK_BOT_TOKEN || '').trim();
      const channelId = String(env.SLACK_SUPPORT_CHANNEL_ID || (!webhookUrl ? env.SLACK_REPORT_CHANNEL_ID : '') || '').trim();
      return { webhookUrl, botToken, channelId };
    })(),
    gemini: {
      apiKey: String(env.GEMINI_API_KEY || '').trim(),
      flashModel: String(env.GEMINI_FLASH_MODEL || 'gemini-flash-lite-latest').trim()
    },
    kb: {
      docsDir: path.join(rootDir, 'config', 'kb', 'docs'),
      timeoutMs: Number(fileCfg.kb?.timeoutMs ?? 7000),
      enabled: fileCfg.kb?.enabled !== false
    },
    scheduler: {
      timeZone: String(env.TZ || fileCfg.scheduler?.timeZone || 'Asia/Ho_Chi_Minh').trim(),
      dailyScanEnabled: !/^(false|0|no|off)$/i.test(String(env.DISCORD_AUTO_SCAN_ENABLED ?? fileCfg.scheduler?.dailyScanEnabled ?? 'true').trim()),
      dailyScanTime: String(env.DISCORD_DAILY_SCAN_TIME || fileCfg.scheduler?.dailyScanTime || '17:00').trim(),
      weeklySynthEnabled: !/^(false|0|no|off)$/i.test(String(env.DISCORD_WEEKLY_SYNTH_ENABLED ?? fileCfg.scheduler?.weeklySynthEnabled ?? 'true').trim()),
      weeklySynthDay: Number(env.DISCORD_WEEKLY_SYNTH_DAY ?? fileCfg.scheduler?.weeklySynthDay ?? 0),
      weeklySynthTime: String(env.DISCORD_WEEKLY_SYNTH_TIME || fileCfg.scheduler?.weeklySynthTime || '17:30').trim()
    },
    catchup: {
      enabled: !/^(false|0|no|off)$/i.test(String(env.DISCORD_CATCHUP_ENABLED ?? fileCfg.catchup?.enabled ?? 'true').trim()),
      lookbackHours: Math.max(1, Number(env.DISCORD_CATCHUP_HOURS ?? fileCfg.catchup?.lookbackHours ?? 72)),
      delayMs: Math.max(0, Number(env.DISCORD_CATCHUP_DELAY_MS ?? fileCfg.catchup?.delayMs ?? 1000))
    },
    dedup: {
      windowMs: Math.max(0, Number(env.DISCORD_DEDUP_WINDOW_SECONDS ?? fileCfg.dedup?.windowSeconds ?? 120)) * 1000
    },
    acknowledgement: {
      forum: fileCfg.acknowledgement?.forum ||
        'Chào {mention}, cảm ơn bạn đã đặt câu hỏi tại **DNSE Developers**! Hệ thống đã ghi nhận nội dung và sẽ phản hồi bạn trong thời gian sớm nhất.',
      help: fileCfg.acknowledgement?.help ||
        'Chào {mention}, cảm ơn bạn đã liên hệ! Câu hỏi của bạn đã được ghi nhận và đội ngũ DNSE sẽ phản hồi sớm nhất.'
    },
    filters: {
      minQuestionLength: Number(fileCfg.filters?.minQuestionLength ?? 12),
      ignorePrefixes: Array.isArray(fileCfg.filters?.ignorePrefixes) ? fileCfg.filters.ignorePrefixes : ['!', '/'],
      greetingOnlyRegex: fileCfg.filters?.greetingOnlyRegex ||
        '^(hi|hello|chào|xin chào|thanks|thank you|cảm ơn|cam on|ok|oke|okay|noted|tks|ty)[!.,\\s]*$'
    },
    routing: resolvedRouting,
    defaultSlackUserId: resolveSlackRef(fileCfg.defaultSlackUserId),
    fallbackRoundRobinSlackUserIds: resolvedFallbackIds,
    allPrimarySlackUserIds
  };
}

function isPlaceholderValue(val) {
  const s = String(val || '').trim();
  return !s || /^your_.*_here$/i.test(s) || /thay_bang_token_that/i.test(s);
}

export function validateConfig(cfg) {
  const errors = [];
  if (isPlaceholderValue(cfg.discord.botToken)) errors.push('Thiếu DISCORD_BOT_TOKEN hợp lệ trong .env');
  const hasForum = !isPlaceholderValue(cfg.discord.forumChannelId);
  const hasHelp = !isPlaceholderValue(cfg.discord.helpChannelId);
  if (!hasForum && !hasHelp) {
    errors.push('Cần cấu hình ít nhất một kênh hợp lệ: DISCORD_FORUM_CHANNEL_ID hoặc DISCORD_HELP_CHANNEL_ID');
  }
  const hasSlackWebhook = !isPlaceholderValue(cfg.slack.webhookUrl);
  const hasSlackBot = !isPlaceholderValue(cfg.slack.botToken) && !isPlaceholderValue(cfg.slack.channelId);
  if (!hasSlackWebhook && !hasSlackBot) {
    errors.push('Cần cấu hình SLACK_SUPPORT_WEBHOOK_URL (hoặc SLACK_WEBHOOK_URL) hoặc SLACK_BOT_TOKEN + SLACK_SUPPORT_CHANNEL_ID');
  }
  return { valid: errors.length === 0, errors };
}
