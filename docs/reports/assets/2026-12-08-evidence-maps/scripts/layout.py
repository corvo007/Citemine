# -*- coding: utf-8 -*-
"""证据关系图的自动版面：分区按列流式摆放，随机尝试分区顺序，并在分区内调换节点位置，
使 边总长 + 交叉数 + 穿过其他节点数 最小。"""
import math, random, itertools

NW, NH, GX, GY, PADX, PADT, PADB, ZGAP, COLS = 150, 48, 175, 74, 24, 40, 24, 24, 3

def _seg_cross(p1, p2, p3, p4):
    def o(a, b, c): return (b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0])
    d1, d2, d3, d4 = o(p3, p4, p1), o(p3, p4, p2), o(p1, p2, p3), o(p1, p2, p4)
    return d1*d2 < 0 and d3*d4 < 0

def _seg_hits_rect(p, q, c):
    # 线段是否穿过以 c 为中心的节点矩形（缩小一圈，只算明显穿过）
    x0, x1, y0, y1 = c[0]-NW/2+8, c[0]+NW/2-8, c[1]-NH/2+4, c[1]+NH/2-4
    for t in [i/12 for i in range(1, 12)]:
        x, y = p[0]+(q[0]-p[0])*t, p[1]+(q[1]-p[1])*t
        if x0 < x < x1 and y0 < y < y1: return True
    return False

def cost(pos, edges):
    c = 0.0
    segs = []
    for s, t in edges:
        a, b = pos[s], pos[t]
        c += 0.012 * math.hypot(a[0]-b[0], a[1]-b[1]); segs.append((s, t, a, b))
    for i in range(len(segs)):
        s1, t1, a1, b1 = segs[i]
        for j in range(i+1, len(segs)):
            s2, t2, a2, b2 = segs[j]
            if len({s1, t1, s2, t2}) < 4: continue
            if _seg_cross(a1, b1, a2, b2): c += 3.0
        for n, p in pos.items():
            if n in (s1, t1): continue
            if _seg_hits_rect(a1, b1, p): c += 6.0
    return c

def arrange(zones, nodes_by_zone, edges, seed=1, restarts=40, sa_iters=500):
    """zones: [{id,title}]；nodes_by_zone: {zid: [node ids]}；edges: [(s,t)]。返回 (pos, zone_boxes, W, H)。"""
    rnd = random.Random(seed)
    info = {}
    for z in zones:
        n = len(nodes_by_zone[z["id"]]); cols = 2 if n > 3 else 1; rows = math.ceil(n / cols)
        info[z["id"]] = dict(cols=cols, rows=rows, w=PADX*2+NW+(cols-1)*GX, h=PADT+PADB+NH+(rows-1)*GY)
    def place(order):
        colw = [0]*COLS
        for j, zid in enumerate(order): colw[j % COLS] = max(colw[j % COLS], info[zid]["w"])
        xs = [30]
        for c in range(1, COLS): xs.append(xs[-1] + colw[c-1] + ZGAP)
        col_y = [40]*COLS; boxes = {}
        for zid in order:
            c = min(range(COLS), key=lambda k: col_y[k])
            boxes[zid] = (xs[c], col_y[c], colw[c], info[zid]["h"]); col_y[c] += info[zid]["h"] + ZGAP
        return boxes, xs[-1]+colw[-1]+30, max(col_y)+10
    def slots(zid, box):
        i = info[zid]; x0, y0, w, h = box
        return [(x0+PADX+NW/2+(k % i["cols"])*GX+(w-i["w"])/2, y0+PADT+NH/2+(k//i["cols"])*GY) for k in range(i["cols"]*i["rows"])]
    best = None
    zids = [z["id"] for z in zones]
    for r in range(restarts):
        order = zids[:]; rnd.shuffle(order)
        boxes, W, H = place(order)
        assign = {}   # node -> (zid, slot index)
        slot_xy = {zid: slots(zid, boxes[zid]) for zid in zids}
        for zid in zids:
            idx = list(range(len(slot_xy[zid]))); rnd.shuffle(idx)
            for n, k in zip(nodes_by_zone[zid], idx): assign[n] = (zid, k)
        def posof(): return {n: slot_xy[z][k] for n, (z, k) in assign.items()}
        cur = cost(posof(), edges)
        T = 1.5
        for it in range(sa_iters):
            n = rnd.choice(list(assign)); z, k = assign[n]
            k2 = rnd.randrange(len(slot_xy[z]))
            if k2 == k: continue
            other = next((m for m, (zz, kk) in assign.items() if zz == z and kk == k2), None)
            assign[n] = (z, k2)
            if other: assign[other] = (z, k)
            new = cost(posof(), edges)
            if new <= cur or rnd.random() < math.exp((cur-new)/T): cur = new
            else:
                assign[n] = (z, k)
                if other: assign[other] = (z, k2)
            T = max(0.05, T*0.992)
        if best is None or cur < best[0]: best = (cur, dict(boxes), W, H, posof())
    cur, boxes, W, H, pos = best
    return pos, boxes, W, H, cur
