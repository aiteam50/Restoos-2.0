import type { DB } from './sqlite';

export type MenuAddon = { id: number; name: string; price: number };
export type MenuGroup = { id: number; name: string; max_select: number; addons: MenuAddon[] };
export type MenuItem = { id: number; name: string; description: string; price: number; is_veg: number; prep_time_min: number; available: number; groups: MenuGroup[] };
export type MenuCategory = { id: number; name: string; items: MenuItem[] };

/** The live menu as customers and the POS see it: active items, available add-ons only. */
export function getMenu(d: DB): MenuCategory[] {
  const cats = d.prepare('SELECT id, name FROM categories ORDER BY sort, id').all() as any[];
  const items = d.prepare('SELECT * FROM menu_items WHERE active = 1 ORDER BY id').all() as any[];
  const links = d.prepare('SELECT * FROM item_addon_groups').all() as any[];
  const groups = d.prepare('SELECT * FROM addon_groups').all() as any[];
  const addons = d.prepare('SELECT id, group_id, name, price FROM addons WHERE available = 1 ORDER BY id').all() as any[];
  const groupMap = new Map<number, MenuGroup>(groups.map((g) => [g.id, { id: g.id, name: g.name, max_select: g.max_select, addons: addons.filter((a) => a.group_id === g.id).map(({ id, name, price }) => ({ id, name, price })) }]));
  return cats.map((c) => ({
    id: c.id,
    name: c.name,
    items: items.filter((i) => i.category_id === c.id).map((i) => ({
      id: i.id, name: i.name, description: i.description, price: i.price, is_veg: i.is_veg, prep_time_min: i.prep_time_min, available: i.available,
      groups: links.filter((l) => l.item_id === i.id).map((l) => groupMap.get(l.group_id)!).filter((g) => g && g.addons.length > 0),
    })),
  })).filter((c) => c.items.length > 0);
}
