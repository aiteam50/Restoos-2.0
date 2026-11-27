import { transaction, type DB } from './sqlite';
import { applyAction, assignRider, createOrder, markPaid, setItemStatus, type Settings } from './orders';
import { getConfig, safeConfig } from './config';
import { seedHistory, seedRecipes } from './demo';


export const DEMO_USERS = [
  { name: 'Priya (Owner)', role: 'owner', pin: '1111' },
  { name: 'Rahul (Manager)', role: 'manager', pin: '2222' },
  { name: 'Sneha (Cashier)', role: 'cashier', pin: '3333' },
  { name: 'Imran (Head Chef)', role: 'chef', pin: '4444' },
  { name: 'Ravi (Rider)', role: 'rider', pin: '5555' },
  { name: 'Arjun (Rider)', role: 'rider', pin: '6666' },
] as const;

function settings(): Settings {
  try {
    const c = getConfig();
    return { taxPercent: c.billing.tax_percent, packagingCharge: c.billing.packaging_charge, maxQty: c.orders.max_qty_per_item };
  } catch {
    return { taxPercent: 5, packagingCharge: 20, maxQty: 50 };
  }
}

/** Seeds a realistic demo restaurant: staff, menu with add-ons, ingredients, vendors, riders and a few orders. */
export function seed(d: DB, { withOrders = true, withHistory }: { withOrders?: boolean; withHistory?: boolean } = {}) {
  withHistory ??= withOrders;
  const tx = transaction(d, () => {
    const u = d.prepare('INSERT INTO users (name, role, pin) VALUES (?,?,?)');
    const userIds: Record<string, number> = {};
    for (const x of DEMO_USERS) userIds[x.pin] = Number(u.run(x.name, x.role, x.pin).lastInsertRowid);

    const r = d.prepare('INSERT INTO riders (name, phone, status, user_id) VALUES (?,?,?,?)');
    r.run('Ravi', '9845012345', 'free', userIds['5555']);
    r.run('Arjun', '9845067890', 'free', userIds['6666']);

    const cat = d.prepare('INSERT INTO categories (name, sort) VALUES (?,?)');
    const cats: Record<string, number> = {};
    ['Starters', 'Biryani & Rice', 'Main Course', 'Breads', 'Beverages', 'Desserts'].forEach((n, i) => {
      cats[n] = Number(cat.run(n, i).lastInsertRowid);
    });

    const item = d.prepare(
      'INSERT INTO menu_items (category_id,name,description,price,is_veg,prep_time_min,station,available) VALUES (?,?,?,?,?,?,?,?)',
    );
    const items: Record<string, number> = {};
    const add = (c: string, name: string, desc: string, price: number, veg: number, prep: number, station: string, avail = 1) => {
      items[name] = Number(item.run(cats[c], name, desc, price, veg, prep, station, avail).lastInsertRowid);
    };
    add('Starters', 'Paneer Tikka', 'Char-grilled cottage cheese, mint chutney', 260, 1, 12, 'tandoor');
    add('Starters', 'Chicken 65', 'Crispy spiced fried chicken, curry leaves', 280, 0, 10, 'fryer');
    add('Starters', 'Veg Spring Rolls', 'Crispy rolls with sweet chilli dip', 180, 1, 8, 'fryer');
    add('Biryani & Rice', 'Chicken Dum Biryani', 'Hyderabadi style, served with raita & salan', 320, 0, 15, 'main');
    add('Biryani & Rice', 'Veg Biryani', 'Seasonal vegetables, saffron rice', 250, 1, 15, 'main');
    add('Biryani & Rice', 'Mutton Biryani', 'Slow-cooked mutton, dum style', 420, 0, 18, 'main');
    add('Biryani & Rice', 'Jeera Rice', 'Basmati tempered with cumin', 150, 1, 6, 'main');
    add('Main Course', 'Butter Chicken', 'Tandoori chicken in tomato-butter gravy', 340, 0, 14, 'main');
    add('Main Course', 'Paneer Butter Masala', 'Cottage cheese in creamy tomato gravy', 290, 1, 12, 'main');
    add('Main Course', 'Dal Makhani', 'Black lentils slow-cooked overnight', 220, 1, 8, 'main');
    add('Breads', 'Butter Naan', 'Tandoor-baked, brushed with butter', 50, 1, 5, 'tandoor');
    add('Breads', 'Garlic Naan', 'Naan topped with garlic & coriander', 70, 1, 5, 'tandoor');
    add('Beverages', 'Chocolate Milkshake', 'Thick shake with cocoa', 160, 1, 5, 'beverage');
    add('Beverages', 'Mango Lassi', 'Sweet yoghurt with Alphonso mango', 120, 1, 4, 'beverage');
    add('Beverages', 'Fresh Lime Soda', 'Sweet or salted', 90, 1, 3, 'beverage');
    add('Desserts', 'Gulab Jamun', 'Two pieces, warm', 90, 1, 3, 'dessert');
    add('Desserts', 'Rasmalai', 'Two pieces, chilled', 120, 1, 2, 'dessert', 0);

    const grp = d.prepare('INSERT INTO addon_groups (name, max_select) VALUES (?,?)');
    const ad = d.prepare('INSERT INTO addons (group_id, name, price) VALUES (?,?,?)');
    const link = d.prepare('INSERT INTO item_addon_groups (item_id, group_id) VALUES (?,?)');
    const g1 = Number(grp.run('Biryani extras', 2).lastInsertRowid);
    ad.run(g1, 'Extra raita', 30); ad.run(g1, 'Extra salan', 30); ad.run(g1, 'Boiled egg', 25);
    const g2 = Number(grp.run('Spice level', 1).lastInsertRowid);
    ad.run(g2, 'Mild', 0); ad.run(g2, 'Medium', 0); ad.run(g2, 'Spicy', 0);
    const g3 = Number(grp.run('Shake toppings', 2).lastInsertRowid);
    ad.run(g3, 'Scoop of ice cream', 40); ad.run(g3, 'Chocolate chips', 20);
    const g4 = Number(grp.run('Add butter / cheese', 1).lastInsertRowid);
    ad.run(g4, 'Extra butter', 15); ad.run(g4, 'Cheese', 30);
    for (const n of ['Chicken Dum Biryani', 'Veg Biryani', 'Mutton Biryani']) { link.run(items[n], g1); link.run(items[n], g2); }
    for (const n of ['Butter Chicken', 'Paneer Butter Masala', 'Chicken 65', 'Paneer Tikka']) link.run(items[n], g2);
    link.run(items['Chocolate Milkshake'], g3);
    link.run(items['Butter Naan'], g4); link.run(items['Garlic Naan'], g4);

    const v = d.prepare('INSERT INTO vendors (name, phone, email, lead_time_days) VALUES (?,?,?,?)');
    const fresh = Number(v.run('FreshFarm Vegetables', '9900011122', 'orders@freshfarm.example', 1).lastInsertRowid);
    const meat = Number(v.run('Royal Meats', '9900033344', 'sales@royalmeats.example', 1).lastInsertRowid);
    const dairy = Number(v.run('Nandini Dairy Agency', '9900055566', 'supply@dairy.example', 1).lastInsertRowid);
    const grocer = Number(v.run('Metro Wholesale Grocers', '9900077788', 'b2b@metrogrocer.example', 2).lastInsertRowid);

    const ing = d.prepare('INSERT INTO ingredients (name, unit, stock, reorder_level, cost_per_unit, vendor_id) VALUES (?,?,?,?,?,?)');
    const ings: [string, string, number, number, number, number][] = [
      ['Basmati rice', 'kg', 24, 10, 110, grocer],
      ['Chicken', 'kg', 6, 8, 240, meat],
      ['Mutton', 'kg', 3.5, 3, 720, meat],
      ['Paneer', 'kg', 2, 3, 380, dairy],
      ['Milk', 'L', 14, 10, 56, dairy],
      ['Curd', 'kg', 5, 4, 70, dairy],
      ['Butter', 'kg', 1.5, 2, 520, dairy],
      ['Fresh cream', 'L', 2, 1.5, 240, dairy],
      ['Onion', 'kg', 18, 10, 35, fresh],
      ['Tomato', 'kg', 9, 8, 30, fresh],
      ['Ginger-garlic paste', 'kg', 2, 1, 160, grocer],
      ['Maida (flour)', 'kg', 15, 8, 45, grocer],
      ['Black urad dal', 'kg', 6, 3, 130, grocer],
      ['Cooking oil', 'L', 12, 10, 150, grocer],
      ['Ghee', 'kg', 2.5, 2, 620, dairy],
      ['Cocoa powder', 'kg', 0.4, 0.5, 900, grocer],
      ['Mango pulp', 'L', 3, 2, 180, grocer],
      ['Lemons', 'pcs', 40, 30, 5, fresh],
      ['Eggs', 'pcs', 60, 30, 7, grocer],
      ['Saffron', 'g', 4, 2, 350, grocer],
      ['Cheese', 'kg', 1.5, 1, 480, dairy],
    ];
    for (const x of ings) ing.run(...x);
    return userIds;
  });
  tx();
  seedRecipes(d);
  if (withHistory) seedHistory(d, safeConfig());
  if (withOrders) seedOrders(d);
}

function seedOrders(d: DB) {
  const s = settings();
  const id = (name: string) => (d.prepare('SELECT id FROM menu_items WHERE name = ?').get(name) as any).id as number;
  const addon = (name: string) => (d.prepare('SELECT id FROM addons WHERE name = ?').get(name) as any).id as number;
  const kitchenAll = (orderId: number) => {
    for (const r of d.prepare('SELECT id FROM order_items WHERE order_id = ?').all(orderId) as any[]) setItemStatus(d, r.id, 'ready');
  };

  // 1. Dine-in, fully served and paid
  const a = createOrder(d, { type: 'dine_in', source: 'pos', customer_name: 'Table 4', phone: '', table_no: '4', items: [
    { item_id: id('Paneer Tikka'), qty: 1, addon_ids: [addon('Medium')] },
    { item_id: id('Butter Naan'), qty: 4 }, { item_id: id('Dal Makhani'), qty: 1 }, { item_id: id('Mango Lassi'), qty: 2 },
  ] }, s);
  kitchenAll(a.id); applyAction(d, a.id, 'complete'); markPaid(d, a.id, 'upi');

  // 2. Delivery, delivered and paid
  const b = createOrder(d, { type: 'delivery', source: 'phone', customer_name: 'Anil Kumar', phone: '9812345678', address: '45, 3rd Cross, Indiranagar', items: [
    { item_id: id('Chicken Dum Biryani'), qty: 2, addon_ids: [addon('Extra raita')] }, { item_id: id('Gulab Jamun'), qty: 1 },
  ] }, s);
  const ravi = (d.prepare(`SELECT id FROM riders WHERE name = 'Ravi'`).get() as any).id;
  assignRider(d, b.id, ravi); kitchenAll(b.id); applyAction(d, b.id, 'pickup'); applyAction(d, b.id, 'deliver'); markPaid(d, b.id, 'cash');

  // 3. Takeaway in the kitchen (one item started)
  const c = createOrder(d, { type: 'takeaway', source: 'pos', customer_name: 'Meera', phone: '9876501234', items: [
    { item_id: id('Chicken Dum Biryani'), qty: 1, addon_ids: [addon('Spicy')] }, { item_id: id('Chocolate Milkshake'), qty: 1, addon_ids: [addon('Scoop of ice cream')] },
  ] }, s);
  const first = (d.prepare('SELECT id FROM order_items WHERE order_id = ? ORDER BY id LIMIT 1').get(c.id) as any).id;
  setItemStatus(d, first, 'preparing');

  // 4. A new online order waiting to be accepted
  createOrder(d, { type: 'delivery', source: 'online', customer_name: 'Farah Khan', phone: '9988776655', address: 'Flat 302, Lake View Apts, Koramangala 5th Block', notes: 'Less oil please', items: [
    { item_id: id('Butter Chicken'), qty: 1 }, { item_id: id('Garlic Naan'), qty: 3 }, { item_id: id('Fresh Lime Soda'), qty: 2 },
  ] }, s);
}
