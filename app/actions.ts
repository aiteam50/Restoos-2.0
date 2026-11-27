'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { db } from '@/lib/db';
import { transaction } from '@/lib/sqlite';
import { getConfig } from '@/lib/config';
import { currentUser, endSession, homeFor, login, requireAccess, startSession } from '@/lib/auth';
import {
  applyAction, applyDiscount, assignRider, createOrder, getOrder, markPaid, setItemStatus,
  OrderError, type OrderAction, type OrderInput, type Settings,
} from '@/lib/orders';
import { InventoryError, recordMovement } from '@/lib/inventory';
import { fireNow } from '@/lib/kitchen';
import { emit } from '@/lib/events';
import { addManually, aiRewriteDrafts, approvePO, receivePO, skipPO, PurchaseError } from '@/lib/purchasing';
import { refreshAutoAvailability } from '@/lib/stock';
import { autoAccept } from '@/lib/orders';

class FormError extends Error {}

function settings(): Settings {
  const c = getConfig();
  return { taxPercent: c.billing.tax_percent, packagingCharge: c.billing.packaging_charge, maxQty: c.orders.max_qty_per_item };
}
const str = (fd: FormData, k: string) => String(fd.get(k) ?? '').trim();
const int = (fd: FormData, k: string) => {
  const n = Number(fd.get(k));
  if (!Number.isInteger(n)) throw new FormError(`Missing or invalid ${k}.`);
  return n;
};
const num = (fd: FormData, k: string, label = k) => {
  const raw = str(fd, k);
  const n = Number(raw);
  if (raw === '' || !Number.isFinite(n)) throw new FormError(`${label} must be a number.`);
  return n;
};
const safeBack = (fd: FormData, fallback: string) => {
  const b = str(fd, 'back');
  return b.startsWith('/') && !b.startsWith('//') ? b : fallback;
};
const known = (e: unknown) => e instanceof OrderError || e instanceof InventoryError || e instanceof FormError || e instanceof PurchaseError
  || (e instanceof Error && /constraint failed/i.test(e.message));

/** Runs a mutation, then redirects back with ?ok= or ?error= so the page can show a message. */
async function run(back: string, fn: () => void | Promise<void>, ok?: string): Promise<never> {
  let err: string | null = null;
  try {
    await fn();
  } catch (e) {
    if (!known(e)) throw e;
    err = /UNIQUE constraint/i.test((e as Error).message) ? 'That name already exists.' : (e as Error).message;
  }
  revalidatePath('/', 'layout');
  const [beforeHash, hash] = back.split('#');
  const [path, q] = beforeHash.split('?');
  const params = new URLSearchParams(q);
  params.delete('error'); params.delete('ok');
  if (err) params.set('error', err); else if (ok) params.set('ok', ok);
  const qs = params.toString();
  redirect(`${path}${qs ? `?${qs}` : ''}${hash ? `#${hash}` : ''}`);
}

/* ---------- auth ---------- */
export async function loginAction(fd: FormData) {
  const u = login(Number(fd.get('user_id')), str(fd, 'pin'));
  if (!u) redirect('/login?error=' + encodeURIComponent('Wrong PIN. Try again.'));
  await startSession(u.id);
  redirect(homeFor(u.role));
}
export async function logoutAction() {
  await endSession();
  redirect('/login');
}

/* ---------- orders ---------- */
export async function placeOnlineOrder(input: OrderInput): Promise<{ code?: string; error?: string }> {
  try {
    const { id, code } = createOrder(db(), { ...input, source: 'online' }, settings());
    autoAccept(db(), id, getConfig());
    kickAi();
    revalidatePath('/', 'layout');
    return { code };
  } catch (e) {
    if (e instanceof OrderError) return { error: e.message };
    throw e;
  }
}

export async function placeStaffOrder(input: OrderInput): Promise<{ id?: number; error?: string }> {
  await requireAccess('orders');
  try {
    const { id } = createOrder(db(), { ...input, source: input.source === 'phone' ? 'phone' : 'pos' }, settings());
    revalidatePath('/', 'layout');
    return { id };
  } catch (e) {
    if (e instanceof OrderError) return { error: e.message };
    throw e;
  }
}

const ACTION_OK: Record<OrderAction, string> = {
  accept: 'Order accepted and sent to the kitchen.', reject: 'Order rejected.', cancel: 'Order cancelled.',
  complete: 'Order completed.', pickup: 'Marked as picked up.', deliver: 'Marked as delivered.',
};

export async function orderAction(fd: FormData) {
  const action = str(fd, 'action') as OrderAction;
  const id = int(fd, 'id');
  const back = safeBack(fd, '/orders');
  if (action === 'pickup' || action === 'deliver') {
    const u = await currentUser();
    if (!u) redirect('/login');
    if (u.role === 'rider') {
      const own = db().prepare('SELECT 1 FROM orders o JOIN riders r ON r.id = o.rider_id WHERE o.id = ? AND r.user_id = ?').get(id, u.id);
      if (!own) return run(back, () => { throw new FormError('This delivery is not assigned to you.'); });
    } else await requireAccess('delivery');
  } else await requireAccess('orders');
  return run(back, () => { applyAction(db(), id, action, { reason: str(fd, 'reason') }); }, ACTION_OK[action]);
}

export async function kitchenItemAction(fd: FormData) {
  await requireAccess('kitchen');
  const status = str(fd, 'status') === 'ready' ? 'ready' : 'preparing';
  return run(safeBack(fd, '/kitchen'), () => { setItemStatus(db(), int(fd, 'item_id'), status, getConfig()); if (status === 'ready') kickAi(); });
}

export async function fireNowAction(fd: FormData) {
  await requireAccess('kitchen');
  return run(safeBack(fd, '/kitchen'), () => { fireNow(db(), int(fd, 'item_id')); emit(['kitchen']); }, 'Sent to the kitchen now.');
}

/** Let Claude reword new draft vendor messages in the background (no-op without an API key). */
function kickAi() {
  const c = getConfig();
  if (!process.env[c.ai.api_key_env]) return;
  void aiRewriteDrafts(db(), c).catch((e) => console.warn('[ai]', e));
}

export async function discountAction(fd: FormData) {
  await requireAccess('orders');
  const id = int(fd, 'id');
  return run(`/orders/${id}`, () => { applyDiscount(db(), id, num(fd, 'discount', 'Discount'), settings()); }, 'Bill updated.');
}

export async function payAction(fd: FormData) {
  await requireAccess('orders');
  const id = int(fd, 'id');
  return run(`/orders/${id}`, () => markPaid(db(), id, str(fd, 'method')), 'Payment recorded.');
}

/* ---------- delivery ---------- */
export async function assignRiderAction(fd: FormData) {
  await requireAccess('delivery');
  return run(safeBack(fd, '/delivery'), () => assignRider(db(), int(fd, 'order_id'), int(fd, 'rider_id')), 'Rider assigned.');
}
export async function riderStatusAction(fd: FormData) {
  await requireAccess('delivery');
  return run('/delivery', () => {
    const status = str(fd, 'status');
    if (!['free', 'off'].includes(status)) throw new FormError('Invalid rider status.');
    const id = int(fd, 'rider_id');
    const busy = db().prepare(`SELECT COUNT(*) c FROM orders WHERE rider_id = ? AND status IN ('accepted','preparing','ready','out_for_delivery')`).get(id) as any;
    if (busy.c > 0) throw new FormError('This rider has an active delivery.');
    db().prepare('UPDATE riders SET status = ? WHERE id = ?').run(status, id);
  });
}
export async function addRiderAction(fd: FormData) {
  await requireAccess('delivery');
  return run('/delivery', () => {
    const name = str(fd, 'name');
    if (!name) throw new FormError('Rider name is required.');
    db().prepare('INSERT INTO riders (name, phone) VALUES (?, ?)').run(name, str(fd, 'phone'));
  }, 'Rider added.');
}

/* ---------- menu ---------- */
export async function saveCategoryAction(fd: FormData) {
  await requireAccess('menu');
  return run('/menu', () => {
    const name = str(fd, 'name');
    if (!name) throw new FormError('Category name is required.');
    const id = str(fd, 'id');
    if (id) db().prepare('UPDATE categories SET name = ?, sort = ? WHERE id = ?').run(name, Number(str(fd, 'sort') || 0), Number(id));
    else db().prepare('INSERT INTO categories (name, sort) VALUES (?, (SELECT COALESCE(MAX(sort),0)+1 FROM categories))').run(name);
  }, 'Category saved.');
}
export async function deleteCategoryAction(fd: FormData) {
  await requireAccess('menu');
  return run('/menu', () => {
    const id = int(fd, 'id');
    const n = db().prepare('SELECT COUNT(*) c FROM menu_items WHERE category_id = ? AND active = 1').get(id) as any;
    if (n.c > 0) throw new FormError('Move or remove the items in this category first.');
    const hasHistory = db().prepare('SELECT COUNT(*) c FROM menu_items WHERE category_id = ?').get(id) as any;
    if (hasHistory.c > 0) throw new FormError('This category has removed items with order history; rename it instead.');
    db().prepare('DELETE FROM categories WHERE id = ?').run(id);
  }, 'Category deleted.');
}

export async function saveItemAction(fd: FormData) {
  await requireAccess('menu');
  const idRaw = str(fd, 'id');
  let newId: number | null = null;
  let err: string | null = null;
  try {
    const name = str(fd, 'name');
    if (!name) throw new FormError('Item name is required.');
    const price = num(fd, 'price', 'Price');
    if (price <= 0) throw new FormError('Price must be more than zero.');
    const prep = num(fd, 'prep_time_min', 'Prep time');
    if (!Number.isInteger(prep) || prep < 1 || prep > 180) throw new FormError('Prep time must be a whole number of minutes (1–180).');
    const vals = [int(fd, 'category_id'), name, str(fd, 'description'), price, fd.get('is_veg') ? 1 : 0, prep, str(fd, 'station') || 'main', fd.get('available') ? 1 : 0];
    const groups = fd.getAll('groups').map(Number).filter(Number.isInteger);
    const tx = transaction(db(), () => {
      let id: number;
      if (idRaw && idRaw !== 'new') {
        id = Number(idRaw);
        db().prepare('UPDATE menu_items SET category_id=?, name=?, description=?, price=?, is_veg=?, prep_time_min=?, station=?, available=? WHERE id=?').run(...vals, id);
      } else {
        id = Number(db().prepare('INSERT INTO menu_items (category_id,name,description,price,is_veg,prep_time_min,station,available) VALUES (?,?,?,?,?,?,?,?)').run(...vals).lastInsertRowid);
      }
      db().prepare('DELETE FROM item_addon_groups WHERE item_id = ?').run(id);
      const ins = db().prepare('INSERT INTO item_addon_groups (item_id, group_id) VALUES (?,?)');
      for (const g of groups) ins.run(id, g);
      return id;
    });
    newId = tx();
  } catch (e) {
    if (!known(e)) throw e;
    err = (e as Error).message;
  }
  revalidatePath('/', 'layout');
  if (err) redirect(`/menu/item/${idRaw || 'new'}?error=${encodeURIComponent(err)}`);
  if (!idRaw || idRaw === 'new') redirect(`/menu/item/${newId}?ok=${encodeURIComponent('Item created. Now add its recipe so stock is deducted automatically.')}#recipe`);
  redirect(`/menu?ok=${encodeURIComponent('Item saved.')}#item-${newId}`);
}

export async function toggleItemAction(fd: FormData) {
  await requireAccess('menu');
  return run(safeBack(fd, '/menu'), () => { db().prepare('UPDATE menu_items SET available = 1 - available, auto_off = 0 WHERE id = ?').run(int(fd, 'id')); });
}
export async function removeItemAction(fd: FormData) {
  await requireAccess('menu');
  return run('/menu', () => { db().prepare('UPDATE menu_items SET active = 0, available = 0 WHERE id = ?').run(int(fd, 'id')); }, 'Item removed from the menu.');
}

export async function saveAddonGroupAction(fd: FormData) {
  await requireAccess('menu');
  return run('/menu#addons', () => {
    const name = str(fd, 'name');
    if (!name) throw new FormError('Group name is required.');
    const max = num(fd, 'max_select', 'Max choices');
    if (!Number.isInteger(max) || max < 1) throw new FormError('Max choices must be 1 or more.');
    db().prepare('INSERT INTO addon_groups (name, max_select) VALUES (?, ?)').run(name, max);
  }, 'Add-on group created.');
}
export async function deleteAddonGroupAction(fd: FormData) {
  await requireAccess('menu');
  return run('/menu#addons', () => { db().prepare('DELETE FROM addon_groups WHERE id = ?').run(int(fd, 'id')); }, 'Add-on group deleted.');
}
export async function addAddonAction(fd: FormData) {
  await requireAccess('menu');
  return run('/menu#addons', () => {
    const name = str(fd, 'name');
    if (!name) throw new FormError('Add-on name is required.');
    const price = num(fd, 'price', 'Add-on price');
    if (price < 0) throw new FormError('Add-on price cannot be negative.');
    db().prepare('INSERT INTO addons (group_id, name, price) VALUES (?,?,?)').run(int(fd, 'group_id'), name, price);
  }, 'Add-on added.');
}
export async function toggleAddonAction(fd: FormData) {
  await requireAccess('menu');
  return run('/menu#addons', () => { db().prepare('UPDATE addons SET available = 1 - available WHERE id = ?').run(int(fd, 'id')); });
}
export async function deleteAddonAction(fd: FormData) {
  await requireAccess('menu');
  return run('/menu#addons', () => { db().prepare('DELETE FROM addons WHERE id = ?').run(int(fd, 'id')); });
}

/* ---------- inventory ---------- */
export async function saveIngredientAction(fd: FormData) {
  await requireAccess('inventory');
  const u = await currentUser();
  if (u?.role === 'chef') return run('/inventory', () => { throw new FormError('Only the owner or manager can add ingredients.'); });
  return run('/inventory', () => {
    const name = str(fd, 'name');
    if (!name) throw new FormError('Ingredient name is required.');
    const unit = str(fd, 'unit');
    const reorder = num(fd, 'reorder_level', 'Reorder level');
    const cost = num(fd, 'cost_per_unit', 'Cost per unit');
    const vendor = str(fd, 'vendor_id') ? Number(str(fd, 'vendor_id')) : null;
    const id = str(fd, 'id');
    if (id) {
      db().prepare('UPDATE ingredients SET name=?, unit=?, reorder_level=?, cost_per_unit=?, vendor_id=? WHERE id=?').run(name, unit, reorder, cost, vendor, Number(id));
    } else {
      const opening = num(fd, 'stock', 'Opening stock');
      if (opening < 0) throw new FormError('Opening stock cannot be negative.');
      const newId = Number(db().prepare('INSERT INTO ingredients (name, unit, stock, reorder_level, cost_per_unit, vendor_id) VALUES (?,?,0,?,?,?)').run(name, unit, reorder, cost, vendor).lastInsertRowid);
      if (opening > 0) recordMovement(db(), { ingredientId: newId, type: 'stock_in', qty: opening, reason: 'Opening stock', userId: u?.id });
    }
  }, 'Ingredient saved.');
}

export async function stockMovementAction(fd: FormData) {
  const u = await requireAccess('inventory');
  return run(safeBack(fd, '/inventory'), () => {
    recordMovement(db(), { ingredientId: int(fd, 'ingredient_id'), type: str(fd, 'type'), qty: num(fd, 'qty', 'Quantity'), reason: str(fd, 'reason'), userId: u.id });
  }, 'Stock updated.');
}

export async function saveVendorAction(fd: FormData) {
  await requireAccess('inventory');
  return run('/inventory#vendors', () => {
    const name = str(fd, 'name');
    if (!name) throw new FormError('Vendor name is required.');
    const lead = Number(str(fd, 'lead_time_days') || 1);
    if (!Number.isInteger(lead) || lead < 0 || lead > 30) throw new FormError('Lead time must be 0–30 days.');
    db().prepare('INSERT INTO vendors (name, phone, email, lead_time_days) VALUES (?,?,?,?)').run(name, str(fd, 'phone'), str(fd, 'email'), lead);
  }, 'Vendor added.');
}

/* ---------- staff ---------- */
export async function saveUserAction(fd: FormData) {
  await requireAccess('staff');
  return run('/staff', () => {
    const name = str(fd, 'name');
    const role = str(fd, 'role');
    const pin = str(fd, 'pin');
    if (!name) throw new FormError('Name is required.');
    if (!['owner', 'manager', 'cashier', 'chef', 'rider'].includes(role)) throw new FormError('Choose a role.');
    if (!/^\d{4,6}$/.test(pin)) throw new FormError('PIN must be 4–6 digits.');
    const tx = transaction(db(), () => {
      const id = Number(db().prepare('INSERT INTO users (name, role, pin) VALUES (?,?,?)').run(name, role, pin).lastInsertRowid);
      if (role === 'rider') db().prepare('INSERT INTO riders (name, phone, user_id) VALUES (?,?,?)').run(name.split(' ')[0], str(fd, 'phone'), id);
    });
    tx();
  }, 'Staff member added.');
}
export async function toggleUserAction(fd: FormData) {
  const me = await requireAccess('staff');
  return run('/staff', () => {
    const id = int(fd, 'id');
    if (id === me.id) throw new FormError('You cannot deactivate yourself.');
    db().prepare('UPDATE users SET active = 1 - active WHERE id = ?').run(id);
    db().prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
  });
}

/* ---------- purchasing ---------- */
function poEdits(fd: FormData) {
  const qty = new Map<number, number>();
  for (const [k, v] of fd.entries()) {
    const m = k.match(/^qty_(\d+)$/);
    if (m) {
      const n = Number(v);
      if (String(v).trim() === '' || !Number.isFinite(n)) throw new FormError('Quantities must be numbers.');
      qty.set(Number(m[1]), n);
    }
  }
  return qty;
}
export async function approvePoAction(fd: FormData) {
  const u = await requireAccess('purchasing');
  const id = int(fd, 'id');
  return run(`/purchasing#po-${id}`, () => approvePO(db(), id, { qty: poEdits(fd), message: str(fd, 'message') }, u.id, getConfig()), `PO #${id} approved. Send it with the WhatsApp or email button.`);
}
export async function skipPoAction(fd: FormData) {
  await requireAccess('purchasing');
  const id = int(fd, 'id');
  return run('/purchasing', () => skipPO(db(), id), `PO #${id} skipped. Those items won't be redrafted for ${getConfig().decisions.skip_snooze_hours} hours.`);
}
export async function receivePoAction(fd: FormData) {
  const u = await requireAccess('purchasing');
  const id = int(fd, 'id');
  return run('/purchasing', () => receivePO(db(), id, poEdits(fd), u.id, getConfig()), `PO #${id} received and added to stock.`);
}
export async function addToPoAction(fd: FormData) {
  await requireAccess('purchasing');
  return run('/purchasing', () => { addManually(db(), int(fd, 'ingredient_id'), getConfig()); }, 'Added to a draft purchase order.');
}
export async function aiRewriteAction(fd: FormData) {
  await requireAccess('purchasing');
  const id = int(fd, 'id');
  const c = getConfig();
  if (!process.env[c.ai.api_key_env]) return run(`/purchasing#po-${id}`, () => { throw new FormError(`AI is not set up: add ${c.ai.api_key_env} to your environment (see README). The template message works without it.`); });
  db().prepare(`UPDATE purchase_orders SET message_source = 'template' WHERE id = ? AND status = 'draft'`).run(id);
  const n = await aiRewriteDrafts(db(), c, id);
  return run(`/purchasing#po-${id}`, () => { if (!n) throw new FormError('The AI could not write a message that kept every item and quantity, so the template was kept.'); }, 'Message rewritten by AI.');
}

/* ---------- recipes ---------- */
export async function saveRecipeAction(fd: FormData) {
  await requireAccess('menu');
  const kind = str(fd, 'kind') === 'addon' ? 'addon' : 'item';
  const id = int(fd, 'id');
  const back = kind === 'item' ? `/menu/item/${id}#recipe` : `/menu/addon/${id}`;
  return run(back, () => {
    const rows = new Map<number, number>();
    for (const [k, v] of fd.entries()) {
      const m = k.match(/^ing_(\d+)$/);
      if (!m || !String(v)) continue;
      const qtyRaw = str(fd, `qty_${m[1]}`);
      if (!qtyRaw) continue;
      const q = Number(qtyRaw);
      if (!(Number.isFinite(q) && q > 0)) throw new FormError('Recipe quantities must be more than zero.');
      const ingId = Number(v);
      if (rows.has(ingId)) throw new FormError('Each ingredient can appear only once in a recipe.');
      rows.set(ingId, q);
    }
    const table = kind === 'item' ? 'recipes' : 'addon_recipes';
    const col = kind === 'item' ? 'item_id' : 'addon_id';
    transaction(db(), () => {
      db().prepare(`DELETE FROM ${table} WHERE ${col} = ?`).run(id);
      const ins = db().prepare(`INSERT INTO ${table} (${col}, ingredient_id, qty) VALUES (?,?,?)`);
      for (const [ing, q] of rows) ins.run(id, ing, q);
    })();
    refreshAutoAvailability(db());
  }, 'Recipe saved.');
}
