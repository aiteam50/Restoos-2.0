export const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','manager','cashier','chef','rider')),
  pin TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS menu_items (
  id INTEGER PRIMARY KEY,
  category_id INTEGER NOT NULL REFERENCES categories(id),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price REAL NOT NULL CHECK (price > 0),
  is_veg INTEGER NOT NULL DEFAULT 1,
  prep_time_min INTEGER NOT NULL CHECK (prep_time_min > 0),
  station TEXT NOT NULL DEFAULT 'main',
  available INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS addon_groups (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  max_select INTEGER NOT NULL DEFAULT 1 CHECK (max_select >= 1)
);
CREATE TABLE IF NOT EXISTS addons (
  id INTEGER PRIMARY KEY,
  group_id INTEGER NOT NULL REFERENCES addon_groups(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  price REAL NOT NULL DEFAULT 0 CHECK (price >= 0),
  available INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS item_addon_groups (
  item_id INTEGER NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
  group_id INTEGER NOT NULL REFERENCES addon_groups(id) ON DELETE CASCADE,
  PRIMARY KEY (item_id, group_id)
);
CREATE TABLE IF NOT EXISTS riders (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'free' CHECK (status IN ('free','busy','off')),
  user_id INTEGER REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL CHECK (type IN ('dine_in','takeaway','delivery')),
  source TEXT NOT NULL CHECK (source IN ('online','pos','phone')),
  customer_name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  table_no TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  reject_reason TEXT NOT NULL DEFAULT '',
  subtotal REAL NOT NULL,
  discount REAL NOT NULL DEFAULT 0,
  tax REAL NOT NULL,
  packaging REAL NOT NULL,
  total REAL NOT NULL,
  payment_method TEXT,
  paid INTEGER NOT NULL DEFAULT 0,
  rider_id INTEGER REFERENCES riders(id),
  created_at TEXT NOT NULL,
  accepted_at TEXT, ready_at TEXT, picked_at TEXT, delivered_at TEXT,
  completed_at TEXT, rejected_at TEXT, paid_at TEXT
);
CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES menu_items(id),
  name TEXT NOT NULL,
  unit_price REAL NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  addons_json TEXT NOT NULL DEFAULT '[]',
  addons_total REAL NOT NULL DEFAULT 0,
  line_total REAL NOT NULL,
  station TEXT NOT NULL,
  prep_time_min INTEGER NOT NULL,
  kitchen_status TEXT NOT NULL DEFAULT 'queued' CHECK (kitchen_status IN ('queued','preparing','ready')),
  started_at TEXT, ready_at TEXT
);
CREATE TABLE IF NOT EXISTS vendors (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS ingredients (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  unit TEXT NOT NULL CHECK (unit IN ('kg','g','L','ml','pcs')),
  stock REAL NOT NULL DEFAULT 0 CHECK (stock >= 0),
  reorder_level REAL NOT NULL DEFAULT 0 CHECK (reorder_level >= 0),
  cost_per_unit REAL NOT NULL DEFAULT 0,
  vendor_id INTEGER REFERENCES vendors(id)
);
CREATE TABLE IF NOT EXISTS stock_movements (
  id INTEGER PRIMARY KEY,
  ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
  type TEXT NOT NULL CHECK (type IN ('stock_in','wastage','staff_meal','spoilage','correction','consumption')),
  qty REAL NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  order_item_id INTEGER,
  po_id INTEGER
);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at);
CREATE INDEX IF NOT EXISTS idx_items_order ON order_items(order_id);
`;

/** Level 2 tables. Created if missing on every start, so a Level 1 database upgrades in place. */
export const SCHEMA_L2 = `
CREATE TABLE IF NOT EXISTS recipes (
  item_id INTEGER NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
  ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
  qty REAL NOT NULL CHECK (qty > 0),
  PRIMARY KEY (item_id, ingredient_id)
);
CREATE TABLE IF NOT EXISTS addon_recipes (
  addon_id INTEGER NOT NULL REFERENCES addons(id) ON DELETE CASCADE,
  ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
  qty REAL NOT NULL CHECK (qty > 0),
  PRIMARY KEY (addon_id, ingredient_id)
);
CREATE TABLE IF NOT EXISTS purchase_orders (
  id INTEGER PRIMARY KEY,
  vendor_id INTEGER NOT NULL REFERENCES vendors(id),
  status TEXT NOT NULL CHECK (status IN ('draft','sent','received','skipped')),
  required_by TEXT NOT NULL,
  message TEXT NOT NULL DEFAULT '',
  message_source TEXT NOT NULL DEFAULT 'template',
  edited INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  approved_by INTEGER REFERENCES users(id),
  approved_at TEXT, received_at TEXT, skipped_at TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS po_items (
  id INTEGER PRIMARY KEY,
  po_id INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
  suggested_qty REAL NOT NULL,
  qty REAL NOT NULL,
  received_qty REAL,
  signals_json TEXT NOT NULL DEFAULT '{}'
);
`;

/** Columns added in Level 2: [table, column, definition]. */
export const L2_COLUMNS: [string, string, string][] = [
  ['order_items', 'fire_at', 'TEXT'],
  ['order_items', 'planned_prep_min', 'REAL'],
  ['orders', 'is_demo', 'INTEGER NOT NULL DEFAULT 0'],
  ['orders', 'sync_firing', 'INTEGER NOT NULL DEFAULT 0'],
  ['orders', 'sync_override', "TEXT NOT NULL DEFAULT ''"],
  ['orders', 'auto_accepted', 'INTEGER NOT NULL DEFAULT 0'],
  ['menu_items', 'auto_off', 'INTEGER NOT NULL DEFAULT 0'],
  ['riders', 'lat', 'REAL'],
  ['riders', 'lng', 'REAL'],
  ['riders', 'loc_at', 'TEXT'],
  ['vendors', 'lead_time_days', 'INTEGER NOT NULL DEFAULT 1'],
  ['stock_movements', 'order_item_id', 'INTEGER'],
  ['stock_movements', 'po_id', 'INTEGER'],
];

export const L2_INDEXES = `
CREATE INDEX IF NOT EXISTS idx_moves_ing_time ON stock_movements(ingredient_id, created_at);
CREATE INDEX IF NOT EXISTS idx_moves_item ON stock_movements(order_item_id);
CREATE INDEX IF NOT EXISTS idx_items_menu_ready ON order_items(item_id, ready_at);
CREATE INDEX IF NOT EXISTS idx_orders_ready ON orders(ready_at);
`;
