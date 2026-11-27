import fs from 'fs';
import path from 'path';
import YAML from 'yaml';

export class ConfigError extends Error {
  constructor(message: string) {
    super(`config.yaml: ${message}`);
    this.name = 'ConfigError';
  }
}

export type AppConfig = {
  project: { name: string; version: string };
  restaurant: { name: string; phone: string; address: string; currency: string; timezone: string; lat: number; lng: number };
  billing: { tax_percent: number; packaging_charge: number };
  orders: { desk_poll_seconds: number; new_order_alert_min: number; max_qty_per_item: number };
  kitchen: {
    kds_poll_seconds: number; kot_buffer_min: number; station_queue_limit: number;
    sync_firing: boolean; learn_prep_time_min_samples: number; learn_window: number;
    learned_vs_stated_max_diff: number; batch_tap_ratio: number;
  };
  delivery: { rider_poll_seconds: number; auto_assign_rider: boolean; stale_location_seconds: number };
  decisions: {
    min_agreeing: number; safety_stock_days: number; cover_days: number;
    require_manager_approval: boolean; skip_snooze_hours: number; history_days: number;
  };
  automation: { auto_accept_online: boolean; auto_accept_max_open_orders: number };
  ai: { model: string; api_key_env: string; timeout_seconds: number };
  validation: Record<string, number>;
};

function obj(root: any, key: string): any {
  const v = root?.[key];
  if (v == null || typeof v !== 'object' || Array.isArray(v)) throw new ConfigError(`missing section "${key}"`);
  return v;
}
function str(o: any, sec: string, key: string): string {
  const v = o[key];
  if (typeof v !== 'string' || !v.trim()) throw new ConfigError(`${sec}.${key} must be a non-empty string`);
  return v;
}
function num(o: any, sec: string, key: string, min: number, max: number): number {
  const v = o[key];
  if (typeof v !== 'number' || Number.isNaN(v)) throw new ConfigError(`${sec}.${key} must be a number`);
  if (v < min || v > max) throw new ConfigError(`${sec}.${key} = ${v} is outside the allowed range ${min}–${max}`);
  return v;
}

function numOr(o: any, sec: string, key: string, min: number, max: number, dflt: number): number {
  return o?.[key] === undefined ? dflt : num(o, sec, key, min, max);
}
function boolOr(o: any, sec: string, key: string, dflt: boolean): boolean {
  const v = o?.[key];
  if (v === undefined) return dflt;
  if (typeof v !== 'boolean') throw new ConfigError(`${sec}.${key} must be true or false`);
  return v;
}
function strOr(o: any, sec: string, key: string, dflt: string): string {
  return o?.[key] === undefined ? dflt : str(o, sec, key);
}

/** Parses and validates config text. Throws ConfigError naming the bad setting. */
export function parseConfig(text: string): AppConfig {
  let raw: any;
  try {
    raw = YAML.parse(text);
  } catch (e) {
    throw new ConfigError(`invalid YAML (${(e as Error).message})`);
  }
  const project = obj(raw, 'project');
  const restaurant = obj(raw, 'restaurant');
  const billing = obj(raw, 'billing');
  const orders = obj(raw, 'orders');
  const kitchen = obj(raw, 'kitchen');
  const delivery = obj(raw, 'delivery');
  const decisions = obj(raw, 'decisions');
  const validation = obj(raw, 'validation');
  const automation = raw.automation ?? {};
  const ai = raw.ai ?? {};
  for (const [k, v] of Object.entries(validation)) {
    if (typeof v !== 'number') throw new ConfigError(`validation.${k} must be a number`);
  }
  return {
    project: { name: str(project, 'project', 'name'), version: String(project.version ?? '1.0') },
    restaurant: {
      name: str(restaurant, 'restaurant', 'name'),
      phone: str(restaurant, 'restaurant', 'phone'),
      address: str(restaurant, 'restaurant', 'address'),
      currency: str(restaurant, 'restaurant', 'currency'),
      timezone: str(restaurant, 'restaurant', 'timezone'),
      lat: numOr(restaurant, 'restaurant', 'lat', -90, 90, 12.9756),
      lng: numOr(restaurant, 'restaurant', 'lng', -180, 180, 77.605),
    },
    billing: {
      tax_percent: num(billing, 'billing', 'tax_percent', 0, 50),
      packaging_charge: num(billing, 'billing', 'packaging_charge', 0, 1000),
    },
    orders: {
      desk_poll_seconds: num(orders, 'orders', 'desk_poll_seconds', 2, 300),
      new_order_alert_min: num(orders, 'orders', 'new_order_alert_min', 1, 120),
      max_qty_per_item: num(orders, 'orders', 'max_qty_per_item', 1, 500),
    },
    kitchen: {
      kds_poll_seconds: num(kitchen, 'kitchen', 'kds_poll_seconds', 2, 300),
      kot_buffer_min: num(kitchen, 'kitchen', 'kot_buffer_min', 0, 30),
      station_queue_limit: num(kitchen, 'kitchen', 'station_queue_limit', 1, 100),
      sync_firing: boolOr(kitchen, 'kitchen', 'sync_firing', true),
      learn_prep_time_min_samples: numOr(kitchen, 'kitchen', 'learn_prep_time_min_samples', 1, 1000, 10),
      learn_window: numOr(kitchen, 'kitchen', 'learn_window', 5, 1000, 20),
      learned_vs_stated_max_diff: numOr(kitchen, 'kitchen', 'learned_vs_stated_max_diff', 0, 5, 0.5),
      batch_tap_ratio: numOr(kitchen, 'kitchen', 'batch_tap_ratio', 0, 1, 0.3),
    },
    delivery: {
      rider_poll_seconds: num(delivery, 'delivery', 'rider_poll_seconds', 2, 300),
      auto_assign_rider: boolOr(delivery, 'delivery', 'auto_assign_rider', true),
      stale_location_seconds: numOr(delivery, 'delivery', 'stale_location_seconds', 10, 3600, 60),
    },
    decisions: {
      min_agreeing: numOr(decisions, 'decisions', 'min_agreeing', 1, 3, 2),
      safety_stock_days: numOr(decisions, 'decisions', 'safety_stock_days', 0, 30, 1),
      cover_days: numOr(decisions, 'decisions', 'cover_days', 1, 60, 3),
      require_manager_approval: boolOr(decisions, 'decisions', 'require_manager_approval', true),
      skip_snooze_hours: numOr(decisions, 'decisions', 'skip_snooze_hours', 1, 720, 24),
      history_days: numOr(decisions, 'decisions', 'history_days', 7, 90, 28),
    },
    automation: {
      auto_accept_online: boolOr(automation, 'automation', 'auto_accept_online', false),
      auto_accept_max_open_orders: numOr(automation, 'automation', 'auto_accept_max_open_orders', 1, 200, 6),
    },
    ai: {
      model: strOr(ai, 'ai', 'model', 'claude-haiku-5-5'),
      api_key_env: strOr(ai, 'ai', 'api_key_env', 'ANTHROPIC_API_KEY'),
      timeout_seconds: numOr(ai, 'ai', 'timeout_seconds', 2, 120, 20),
    },
    validation: validation as Record<string, number>,
  };
}

/** Config for code paths that must also run in tests or scripts without a config file. */
export function safeConfig(): AppConfig {
  try {
    return getConfig();
  } catch {
    return parseConfig(DEFAULT_CONFIG_TEXT);
  }
}

const DEFAULT_CONFIG_TEXT = `
project: {name: RestroOS, version: "2.0"}
restaurant: {name: Demo Restaurant, phone: "0", address: "-", currency: "₹", timezone: Asia/Kolkata}
billing: {tax_percent: 5, packaging_charge: 20}
orders: {desk_poll_seconds: 10, new_order_alert_min: 5, max_qty_per_item: 50}
kitchen: {kds_poll_seconds: 10, kot_buffer_min: 2, station_queue_limit: 8}
delivery: {rider_poll_seconds: 15}
decisions: {min_agreeing: 2}
validation: {}
`;

let cached: AppConfig | null = null;
export function getConfig(): AppConfig {
  if (!cached) {
    const file = process.env.CONFIG_PATH || path.join(process.cwd(), 'config.yaml');
    cached = parseConfig(fs.readFileSync(file, 'utf8'));
  }
  return cached;
}
