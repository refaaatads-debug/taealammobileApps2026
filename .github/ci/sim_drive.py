import json, os, re, subprocess, sys, time, hashlib
UDID = os.environ["UDID"]; BID = os.environ["BUNDLE_ID"]
OUT = "out"; os.makedirs(OUT, exist_ok=True)
REPORT = []; N = [0]

def sh(*a, check=False):
    return subprocess.run(a, capture_output=True, text=True, check=check)

def log(msg):
    print(msg, flush=True); REPORT.append(msg)

def tree():
    r = sh("idb", "ui", "describe-all", "--udid", UDID, "--json")
    t = r.stdout.strip()
    try:
        d = json.loads(t)
    except Exception:
        d = []
        for line in t.splitlines():
            try: d.append(json.loads(line))
            except Exception: pass
    return d if isinstance(d, list) else [d]

def label(e):
    return " ".join(str(e.get(k) or "") for k in ("AXLabel", "AXValue", "AXUniqueId"))

def find(pat, els=None):
    els = els if els is not None else tree()
    rx = re.compile(pat, re.I)
    return [e for e in els if rx.search(label(e)) and e.get("frame", {}).get("width", 0) > 0]

def center(e):
    f = e["frame"]; return int(f["x"] + f["width"] / 2), int(f["y"] + f["height"] / 2)

def tap_xy(x, y):
    sh("idb", "ui", "tap", "--udid", UDID, str(x), str(y))

def tap(pat, idx=0, quiet=False):
    m = find(pat)
    if len(m) <= idx:
        if not quiet: log(f"tap '{pat}': not found")
        return False
    tap_xy(*center(m[idx])); log(f"tap '{pat}' -> {center(m[idx])}"); return True

def shot(name):
    N[0] += 1
    sh("xcrun", "simctl", "io", UDID, "screenshot", f"{OUT}/{N[0]:02d}-{name}.png")

def dump(name):
    json.dump(tree(), open(f"{OUT}/tree-{name}.json", "w"), ensure_ascii=False, indent=1)

def screen_sig():
    return hashlib.md5("|".join(sorted(label(e) for e in tree())).encode()).hexdigest()

def text(s):
    sh("idb", "ui", "text", "--udid", UDID, s)

def swipe_up():
    sh("idb", "ui", "swipe", "--udid", UDID, "200", "650", "200", "250")

def step(name, fn):
    log(f"== {name}")
    try: fn()
    except Exception as ex: log(f"step {name} error: {ex!r}")
    time.sleep(1.5); shot(name); dump(name)

def launch():
    sh("xcrun", "simctl", "launch", UDID, BID); time.sleep(14)

def onboarding():
    for _ in range(6):
        if tap(r"التالي|ابدأ|ابدا|تخطي|متابعة|Continue|Next|Skip|Get Started|^Allow|السماح", quiet=True):
            time.sleep(2)
        else: break

def login():
    for _ in range(7):
        if not tap(r"auth-logo", quiet=True): break
        time.sleep(0.25)
    time.sleep(1.5)
    fields = [e for e in tree() if "TextField" in str(e.get("type", "")) or "SecureTextField" in str(e.get("type", ""))]
    log(f"text fields found: {len(fields)}")
    if len(fields) >= 2:
        tap_xy(*center(fields[0])); time.sleep(.5); text(os.environ["DEMO_EMAIL"])
        tap_xy(*center(fields[1])); time.sleep(.5); text(open(os.environ["DEMO_PASSWORD_FILE"]).read().strip())
        shot("login-filled")
        tap(r"login-button|تسجيل الدخول|دخول")
        time.sleep(10)
        tap(r"^Allow|السماح|Not Now|لاحقا", quiet=True)

TABS = ["الرئيسية", "الحجوزات", "الرسائل", "حسابي", "المزيد"]

def tabbar_test():
    log("TABBAR: accessibility types of tab labels:")
    for t in TABS:
        for e in find(t)[:2]:
            log(f"  {t}: type={e.get('type')} role={e.get('role')} frame={e.get('frame')} enabled={e.get('enabled')}")
    for t in TABS:
        m = find(t)
        if not m: log(f"TABBAR {t}: not found"); continue
        before = screen_sig()
        tap_xy(*center(m[-1])); time.sleep(2.5)
        after = screen_sig()
        log(f"TABBAR tap '{t}': screen changed = {before != after}")
        shot(f"tab-{TABS.index(t)}")
    # also tap the bottom bar by raw coordinates in case labels are mis-framed
    shot("tabbar-end")

def go(pats, name, extra_swipes=0):
    def f():
        for _ in range(extra_swipes): swipe_up(); time.sleep(.8)
        if not any(tap(p, quiet=True) for p in pats): log(f"{name}: no matching control; see tree dump")
        time.sleep(3)
    step(name, f)

step("launch", launch)
step("onboarding", onboarding)
step("login", login)
step("home", lambda: time.sleep(3))
step("tabbar", tabbar_test)
step("tab-home", lambda: tap(r"الرئيسية"))
go([r"رياضيات", r"الرياضيات", r"بحث|ابحث"], "find-math-teacher")
go([r"رياضيات", r"معلم|مدرس"], "open-teacher", 1)
go([r"احجز|حجز|رسالة|مراسلة|محادثة"], "booking-or-chat")
go([r"إبلاغ|ابلاغ|بلاغ|Report"], "report-options")
step("back1", lambda: tap(r"رجوع|Back|إغلاق|close", quiet=True))
go([r"حظر|Block"], "block-options")
step("back2", lambda: tap(r"رجوع|Back|إغلاق|close", quiet=True))
go([r"الحجوزات"], "tab-bookings")
go([r"حسابي"], "tab-profile")
go([r"المحفظة|الرصيد"], "wallet")
go([r"الفواتير|فاتورة"], "invoices")
go([r"حسابي"], "tab-profile-2")
go([r"حذف الحساب|حذف حسابي"], "account-deletion", 2)
shot("final")
open(f"{OUT}/report.txt", "w").write("\n".join(REPORT))
