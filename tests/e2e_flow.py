# End-to-end check of Level 1 + Level 2 across every role, in a real browser.
# Needs: pip install playwright && playwright install chromium
# Run from the project folder against a fresh demo database:
#   npm run reset && npm run build && npm start      (in one terminal)
#   python tests/e2e_flow.py                          (in another)
import re, sys, sqlite3, time
_db = None
def wait_q(expected, sql, *a):
    for _ in range(40):
        if q(sql, *a) == expected: return
        time.sleep(0.25)
    raise AssertionError((sql, q(sql, *a), expected))
def q(sql, *a):
    global _db
    if _db is None: _db = sqlite3.connect("file:" + os.path.abspath(os.environ.get("DATABASE_PATH", "data/restroos.db")) + "?mode=ro", uri=True)
    return _db.execute(sql, a).fetchone()
from playwright.sync_api import sync_playwright, expect

import os
B = os.environ.get("BASE_URL", "http://localhost:3000")
S = os.environ.get("SHOTS_DIR", "e2e-screenshots/")
os.makedirs(S, exist_ok=True)
errors = []

def login(page, name_part, pin):
    page.goto(B + "/login")
    opt = page.locator("select#user_id option", has_text=name_part).first
    page.select_option("select#user_id", value=opt.get_attribute("value"))
    page.fill("#pin", pin)
    page.click("button:has-text('Sign in')")
    page.wait_for_load_state("networkidle")

with sync_playwright() as p:
    br = p.chromium.launch()
    # ---------- customer ----------
    ctx = br.new_context(viewport={"width": 1280, "height": 860})
    page = ctx.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(B + "/order"); page.wait_for_load_state("networkidle")
    page.screenshot(path=S + "01_customer_menu.png")
    page.click("text=Biryani & Rice")
    page.locator(".card", has_text="Chicken Dum Biryani").locator("button:has-text('Add')").click()
    page.click("label:has-text('Extra raita')"); page.click("label:has-text('Spicy')")
    page.screenshot(path=S + "02_addons.png")
    page.locator("button:has-text('Add ·')").click()
    page.click("text=Beverages")
    page.locator(".card", has_text="Chocolate Milkshake").locator("button:has-text('Add')").click()
    page.locator("button:has-text('Add ·')").click()
    # sold-out item should not be orderable
    page.click("text=Desserts")
    assert page.locator(".card", has_text="Rasmalai").locator("text=Sold out").count() == 1
    cart = page.locator(".hidden.lg\\:block")
    cart.locator("button:has-text('Place order')").click()
    expect(cart.locator("text=Please enter your name")).to_be_visible()
    cart.locator("input").nth(0).fill("Kavya Rao")
    cart.locator("input").nth(1).fill("9876543210")
    cart.locator("textarea").fill("21 Brigade Road, Bengaluru")
    cart.locator("input[placeholder='e.g. less spicy']").fill("Extra onions")
    # total: 320+30 + 160 = 510; tax 25.5; packaging 20 -> 555.5
    expect(cart.locator("text=₹555.50")).to_be_visible()
    cart.locator("button:has-text('Place order')").click()
    page.wait_for_url(re.compile(r".*/track/.*")); page.wait_for_load_state("networkidle")
    track_url = page.url
    page.get_by_text(re.compile(r"Order #\d+")).wait_for(); oid = re.search(r"Order #(\d+)", page.content()).group(1)
    print("customer placed order", oid, track_url)
    page.screenshot(path=S + "03_track_new.png")

    # ---------- cashier accepts ----------
    staff = br.new_context(viewport={"width": 1440, "height": 900})
    sp = staff.new_page(); sp.on("pageerror", lambda e: errors.append(str(e)))
    login(sp, "Cashier", "3333")
    assert "/orders" in sp.url, sp.url
    sp.screenshot(path=S + "04_order_desk.png", full_page=True)
    card = sp.locator(".card", has=sp.locator(f"a:text-is('#{oid}')"))
    expect(card.get_by_text("⚡ Auto")).to_be_visible()          # L2: auto-accepted (kitchen under limit)
    assert q("select status, auto_accepted from orders where id=?", int(oid)) == ("accepted", 1)
    auto_rider = q("select r.name from orders o join riders r on r.id=o.rider_id where o.id=?", int(oid))
    assert auto_rider, "L2: rider auto-assigned"
    print("auto-assigned rider:", auto_rider[0])
    # L2: live update - a new online order appears on the desk without reloading
    other = br.new_context().new_page()
    other.goto(B + "/order"); other.click("text=Breads")
    other.locator(".card", has_text="Butter Naan").locator("button:has-text('Add')").click()
    other.locator("label:has-text('Extra butter')").click(); other.locator("button:has-text('Add ·')").click()
    oc = other.locator(".hidden.lg\\:block")
    oc.locator("button:has-text('Takeaway')").click()
    oc.locator("input").nth(0).fill("Live Test"); oc.locator("input").nth(1).fill("9000000001")
    oc.locator("button:has-text('Place order')").click(); other.wait_for_url(re.compile(r".*/track/.*"))
    other.get_by_text(re.compile(r"Order #\d+")).wait_for(); oid2 = re.search(r"Order #(\d+)", other.content()).group(1)
    t0 = time.time()
    expect(sp.locator(f"a:text-is('#{oid2}')")).to_be_visible(timeout=8000)
    print(f"live update reached order desk in {time.time()-t0:.1f}s (no reload)")
    # cashier cannot open kitchen
    sp.goto(B + "/kitchen"); sp.wait_for_load_state("networkidle")
    assert "/orders" in sp.url and "do not have access" in sp.content(), sp.url

    # ---------- chef cooks ----------
    chef = br.new_context(viewport={"width": 1440, "height": 900}).new_page(); chef.on("pageerror", lambda e: errors.append(str(e)))
    login(chef, "Chef", "4444")
    assert "/kitchen" in chef.url
    chef.screenshot(path=S + "05_kitchen.png", full_page=True)
    kot = chef.locator(".card", has=chef.locator(f"text=KOT #{oid}"))
    expect(kot.get_by_text("⏱ Synced")).to_be_visible()
    expect(kot.locator("li", has_text="Chocolate Milkshake").get_by_text("Fires in")).to_be_visible()   # L2: short item held
    gap = q("select (julianday(b.fire_at)-julianday(a.fire_at))*1440 from order_items a, order_items b where a.order_id=? and b.order_id=? and a.name='Chicken Dum Biryani' and b.name='Chocolate Milkshake'", int(oid), int(oid))[0]
    print(f"milkshake held for {gap:.1f} min after biryani")
    assert 8 < gap < 14, gap
    kot.locator("li", has_text="Chicken Dum Biryani").locator("button:has-text('Start')").click()
    expect(chef.locator(".card", has=chef.locator(f"text=KOT #{oid}")).locator("li", has_text="Chicken Dum Biryani").locator("button:has-text('Start')")).to_have_count(0)
    kot = chef.locator(".card", has=chef.locator(f"text=KOT #{oid}"))
    kot.locator("li", has_text="Chocolate Milkshake").locator("button:has-text('Fire now')").click()
    expect(chef.get_by_text("Sent to the kitchen now.")).to_be_visible()
    kot = chef.locator(".card", has=chef.locator(f"text=KOT #{oid}"))
    milk0 = q("select stock from ingredients where name='Milk'")[0]
    kot.locator("li", has_text="Chocolate Milkshake").locator("button:has-text('Ready')").click()
    expect(chef.locator(".card", has=chef.locator(f"text=KOT #{oid}")).locator("li", has_text="Chocolate Milkshake").locator("text=Ready").last).to_be_visible()
    wait_q(("ready",), "select kitchen_status from order_items where order_id=? and name='Chocolate Milkshake'", int(oid))
    milk1 = q("select stock from ingredients where name='Milk'")[0]
    assert abs((milk0 - milk1) - 0.3) < 1e-6, (milk0, milk1)   # L2: recipe deducted on Ready
    print("milk deducted:", round(milk0 - milk1, 3), "L")

    # ---------- manager assigns rider while cooking ----------
    mgr = br.new_context(viewport={"width": 1440, "height": 900}).new_page(); mgr.on("pageerror", lambda e: errors.append(str(e)))
    login(mgr, "Manager", "2222")
    mgr.goto(B + "/delivery"); mgr.wait_for_load_state("networkidle")
    dc = mgr.locator(".card", has=mgr.locator(f"a:text-is('#{oid}')"))
    expect(dc.locator("b", has_text=auto_rider[0])).to_be_visible()
    dc.locator("summary:has-text('Reassign')").click()
    sel = dc.locator("select[name=rider_id]")
    ravi = sel.locator("option", has_text="Ravi").get_attribute("value")
    sel.select_option(ravi)
    dc.locator("button:has-text('Reassign')").click()
    expect(mgr.get_by_text("Rider assigned.")).to_be_visible()
    mgr.screenshot(path=S + "06_delivery.png", full_page=True)

    # rider can't pick up before food is ready
    rider = br.new_context(viewport={"width": 420, "height": 860}).new_page(); rider.on("pageerror", lambda e: errors.append(str(e)))
    login(rider, "Ravi", "5555")
    assert "Food is being prepared" in rider.content()

    # chef finishes biryani
    chef.reload(); kot = chef.locator(".card", has=chef.locator(f"text=KOT #{oid}"))
    kot.locator("li", has_text="Chicken Dum Biryani").locator("button:has-text('Ready')").click()
    expect(chef.get_by_text(f"KOT #{oid}")).to_have_count(0)

    rider.reload(); rider.wait_for_load_state("networkidle")
    rider.click("button:has-text('Picked up')")
    expect(rider.get_by_text("Marked as picked up.")).to_be_visible()
    rider.click("button:has-text('Simulate ride')")
    expect(rider.get_by_text("Demo ride")).to_be_visible()
    for _ in range(20):
        loc = q("select lat, lng, loc_at from riders where name='Ravi'")
        if loc[0] is not None: break
        time.sleep(0.5)
    assert loc[0] is not None, "L2: rider location shared"
    print("rider GPS:", loc)
    expect(page.locator(".leaflet-container")).to_be_visible(timeout=10000)   # tracking map appears live
    mgr.goto(B + "/delivery"); expect(mgr.locator(".leaflet-container")).to_be_visible()
    mgr.screenshot(path=S + "06b_delivery_map.png", full_page=True)
    rider.screenshot(path=S + "07_rider.png", full_page=True)
    page.wait_for_timeout(1500); page.screenshot(path=S + "08_track_on_way.png")
    assert "is on the way" in page.content()
    rider.click("button:has-text('Delivered')")
    expect(rider.get_by_text("No deliveries assigned")).to_be_visible()

    # ---------- cashier bills with discount and pays ----------
    sp.goto(f"{B}/orders/{oid}"); sp.wait_for_load_state("networkidle")
    sp.fill("input[name=discount]", "10"); sp.click("button:has-text('Apply')")
    expect(sp.get_by_text("Bill updated.")).to_be_visible()
    expect(sp.get_by_text("Mark paid · ₹545")).to_be_visible()  # 510-10=500 +5% GST 25 + packaging 20
    sp.click("label:has-text('UPI')"); sp.click("button:has-text('Mark paid')")
    expect(sp.get_by_text("Paid by UPI")).to_be_visible()
    sp.screenshot(path=S + "09_bill.png", full_page=True)

    # ---------- inventory ----------
    mgr.goto(B + "/inventory"); mgr.wait_for_load_state("networkidle")
    row = mgr.locator("tr", has_text="Chicken").first
    row.locator("input[name=qty]").fill("10"); row.locator("button:has-text('Save')").click()
    expect(mgr.get_by_text("Stock updated.")).to_be_visible()
    row = mgr.locator("tr", has_text="Paneer").first
    row.locator("select[name=type]").select_option("wastage"); row.locator("input[name=qty]").fill("5"); row.locator("input[name=reason]").fill("Spilled"); row.locator("button:has-text('Save')").click()
    expect(mgr.get_by_text("cannot remove 5")).to_be_visible()
    mgr.screenshot(path=S + "10_inventory.png", full_page=True)

    # ---------- menu: add item, toggle availability ----------
    mgr.goto(B + "/menu/item/new"); mgr.wait_for_load_state("networkidle")
    mgr.fill("input[name=name]", "Masala Chai"); mgr.fill("input[name=price]", "40"); mgr.fill("input[name=prep_time_min]", "4")
    mgr.select_option("select[name=category_id]", label="Beverages")
    mgr.click("button:has-text('Save item')")
    expect(mgr.get_by_text("Item created. Now add its recipe")).to_be_visible()
    mgr.screenshot(path=S + "11_menu.png", full_page=True)
    page.goto(B + "/order"); page.click("text=Beverages"); expect(page.get_by_text("Masala Chai")).to_be_visible()

    # ---------- L2: purchasing assistant ----------
    mgr.goto(B + "/purchasing"); mgr.wait_for_load_state("networkidle")
    mgr.screenshot(path=S + "13_purchasing.png", full_page=True)
    po = mgr.locator("form[id^=po-]", has=mgr.locator("button:has-text('Approve')")).first
    poid = po.get_attribute("id").split("-")[1]
    first_qty = po.locator("input[name^=qty_]").first
    newq = float(first_qty.input_value()) + 1
    first_qty.fill(str(newq))
    po.locator("button:has-text('Approve')").click()
    expect(mgr.get_by_text(f"PO #{poid} approved")).to_be_visible()
    assert q("select status, edited, approved_by is not null from purchase_orders where id=?", int(poid)) == ("sent", 1, 1)
    sent = mgr.locator(f"#po-{poid}")
    href = sent.locator("a:has-text('WhatsApp')").get_attribute("href")
    assert href.startswith("https://wa.me/91"), href
    ing_name = sent.locator("tbody tr").first.locator("td").first.inner_text()
    before = q("select stock from ingredients where name=?", ing_name)[0]
    sent.locator("button:has-text('Goods received')").click()
    expect(mgr.get_by_text(f"PO #{poid} received")).to_be_visible()
    after = q("select stock from ingredients where name=?", ing_name)[0]
    print(f"PO #{poid}: {ing_name} {before} -> {after}")
    assert after > before

    # ---------- L2: dish switches off automatically when stock runs out ----------
    mgr.goto(B + "/inventory"); mgr.wait_for_load_state("networkidle")
    row = mgr.locator("tr", has=mgr.locator("td", has_text=re.compile(r"^Mutton"))).first
    row.locator("select[name=type]").select_option("correction"); row.locator("input[name=qty]").fill("0"); row.locator("input[name=reason]").fill("Counted: none left")
    row.locator("button:has-text('Save')").click(); expect(mgr.get_by_text("Stock updated.")).to_be_visible()
    wait_q((0, 1), "select available, auto_off from menu_items where name='Mutton Biryani'")
    page.goto(B + "/order"); page.click("text=Biryani & Rice")
    expect(page.locator(".card", has_text="Mutton Biryani").get_by_text("Sold out")).to_be_visible()
    row = mgr.locator("tr", has=mgr.locator("td", has_text=re.compile(r"^Mutton"))).first
    row.locator("select[name=type]").select_option("stock_in"); row.locator("input[name=qty]").fill("4")
    row.locator("button:has-text('Save')").click(); expect(mgr.get_by_text("Stock updated.")).to_be_visible()
    wait_q((1, 0), "select available, auto_off from menu_items where name='Mutton Biryani'")
    print("auto sold-out and restore: ok")

    # ---------- L2: reports ----------
    mgr.goto(B + "/inventory/report"); expect(mgr.get_by_text("Daily consumption report")).to_be_visible()
    mgr.screenshot(path=S + "14_consumption_report.png", full_page=True)
    mgr.goto(B + "/analytics"); expect(mgr.get_by_text("Validation report")).to_be_visible()
    expect(mgr.locator("svg[aria-label='Revenue per day']")).to_be_visible()
    mgr.screenshot(path=S + "15_analytics.png", full_page=True)
    mgr.goto(B + "/menu/item/" + str(q("select id from menu_items where name='Masala Chai'")[0]))
    mgr.select_option("select[name=ing_0]", label="Milk (L)"); mgr.fill("input[name=qty_0]", "0.1")
    mgr.click("button:has-text('Save recipe')"); expect(mgr.get_by_text("Recipe saved.")).to_be_visible()
    assert q("select qty from recipes r join menu_items m on m.id=r.item_id where m.name='Masala Chai'") == (0.1,)

    # ---------- owner dashboard ----------
    own = br.new_context(viewport={"width": 1440, "height": 900}).new_page(); own.on("pageerror", lambda e: errors.append(str(e)))
    login(own, "Owner", "1111")
    own.screenshot(path=S + "12_dashboard.png", full_page=True)
    print("dashboard ok:", "Revenue collected" in own.content())
    br.close()

print("JS errors:", errors)
print("E2E PASSED")
