# 赤ペン先生テイストの図（方眼・鉛筆のグレー・赤は 1 図に 1 か所）
GRID = '''<defs><pattern id="g{id}" width="20" height="20" patternUnits="userSpaceOnUse"><path d="M20 0H0V20" fill="none" stroke="#cfe3f0" stroke-width="1"/></pattern>
<marker id="a{id}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10z" fill="#4a4a4a"/></marker></defs>
<rect width="100%" height="100%" fill="url(#g{id})"/>'''
F = 'font-family="Hiragino Sans, sans-serif"'

def box(x, y, w, h, label, sub=None, num=None, sub_size=12):
    # 少し揺れた角丸の箱（鉛筆の線）
    p = f'M{x+10},{y} Q{x+w/2},{y-2} {x+w-10},{y+1} Q{x+w},{y} {x+w},{y+10} Q{x+w+1},{y+h/2} {x+w-1},{y+h-10} Q{x+w},{y+h} {x+w-10},{y+h} Q{x+w/2},{y+h+2} {x+10},{y+h-1} Q{x},{y+h} {x},{y+h-10} Q{x-1},{y+h/2} {x+1},{y+10} Q{x},{y} {x+10},{y}Z'
    s = f'<path d="{p}" fill="#fff" stroke="#4a4a4a" stroke-width="2"/>'
    cy = y + h/2 + (0 if sub else 5)
    if num:
        s += f'<circle cx="{x+4}" cy="{y+2}" r="11" fill="#4a4a4a"/><text x="{x+4}" y="{y+6}" text-anchor="middle" font-size="12" font-weight="700" fill="#fff">{num}</text>'
    s += f'<text x="{x+w/2}" y="{cy - (4 if sub else 0)}" text-anchor="middle" font-size="15" font-weight="700" fill="#333">{label}</text>'
    if sub:
        s += f'<text x="{x+w/2}" y="{cy+16}" text-anchor="middle" font-size="{sub_size}" fill="#666">{sub}</text>'
    return s

def arrow(x1, y1, x2, y2, id):
    return f'<path d="M{x1},{y1} Q{(x1+x2)/2},{(y1+y2)/2-3} {x2},{y2}" fill="none" stroke="#4a4a4a" stroke-width="2.2" marker-end="url(#a{id})"/>'

def red_circle(cx, cy, rx, ry):
    return f'<ellipse cx="{cx}" cy="{cy}" rx="{rx}" ry="{ry}" fill="none" stroke="#e03131" stroke-width="3" transform="rotate(-3 {cx} {cy})"/>'

def red_note(x, y, text, anchor="start"):
    return f'<text x="{x}" y="{y}" font-size="15" font-weight="700" fill="#e03131" text-anchor="{anchor}" transform="rotate(-6 {x} {y})">{text}</text>'

def fig(id, h, body, caption):
    return f'<figure><svg viewBox="0 0 600 {h}" {F}>{GRID.format(id=id)}{body}</svg><figcaption>{caption}</figcaption></figure>'

def steps4(id, labels, subs, red_index, note, caption):
    w, gap, y, h = 118, 28, 70, 70
    body = ''
    xs = [24 + i*(w+gap) for i in range(4)]
    for i, x in enumerate(xs):
        body += box(x, y, w, h, labels[i], subs[i], i+1)
        if i < 3:
            body += arrow(x+w+3, y+h/2, x+w+gap-3, y+h/2, id)
    rx = xs[red_index] + w/2
    body += red_circle(rx, y+h/2, w/2+12, h/2+14)
    body += red_note(min(max(rx-40, 60), 470), 46, note)
    return fig(id, 190, body, caption)

def sewanin_invite():
    return steps4("s1", ["発行する", "コピーする", "LINE で送る", "ログイン"],
                  ["家庭の画面", "長押しで全部", "個別トーク", "保護者が"], 2, "1回だけ・14日",
                  "招待リンクは家庭ごとに発行し、LINE の個別トークで 1 人ずつ送る")

def sewanin_paste():
    id = "s2"
    body = box(24, 60, 170, 80, "当番表", "Excel・スプレッドシート")
    body += arrow(198, 100, 258, 100, id)
    body += '<text x="228" y="88" text-anchor="middle" font-size="12" fill="#666">そのまま</text>'
    body += box(262, 60, 140, 80, "登録する", "練習と当番の登録")
    body += arrow(406, 86, 446, 56, id) + arrow(406, 114, 446, 150, id)
    body += box(450, 26, 130, 56, "緑の枠", "N 件登録しました")
    body += box(450, 124, 130, 56, "赤字", "1 件も登録しない")
    body += red_circle(515, 152, 78, 40)
    body += red_note(420, 228, "直して再送", "start")
    return fig(id, 240, body, "誤りや重なりがあると 1 件も登録しないので、直してからもう一度「登録する」を押す")

def sewanin_year():
    id = "s3"
    body = '<path d="M40,120 Q300,116 560,121" fill="none" stroke="#4a4a4a" stroke-width="2.5" marker-end="url(#as3)"/>'
    for x, t in [(90, "3月"), (330, "4月1日"), (500, "4月末")]:
        body += f'<circle cx="{x}" cy="120" r="6" fill="#4a4a4a"/><text x="{x}" y="146" text-anchor="middle" font-size="13" font-weight="700" fill="#333">{t}</text>'
    body += box(24, 18, 300, 74, "世話人がやること", "任命 → 登録と招待 → 退団の削除 → 保護者に戻る", None, 11)
    body += box(300, 170, 270, 60, "自動で行われること", "学年が上がる・卒団した子が消える")
    body += red_circle(174, 55, 160, 48)
    body += red_note(380, 52, "任命が先!")
    return fig(id, 250, body, "年度替わりは、次の世話人を先に任命してから、自分を保護者に戻す")

def parent_login():
    return steps4("p1", ["リンクを開く", "LINE で", "許可する", "ホーム"],
                  ["世話人から届く", "ログイン", "LINE の画面", "完了"], 0, "1回だけ・14日",
                  "はじめては、世話人から届いた招待リンクから LINE でログインする")

def parent_absence():
    id = "p2"
    body = box(24, 40, 120, 64, "予定", "その日の練習", 1)
    body += arrow(148, 72, 188, 72, id)
    # 画面のスケッチ
    body += '<path d="M192,20 Q300,18 410,21 Q412,120 409,220 Q300,222 193,219 Q190,120 192,20Z" fill="#fff" stroke="#4a4a4a" stroke-width="2"/>'
    body += '<text x="210" y="48" font-size="13" font-weight="700" fill="#333">自分の家庭の連絡</text>'
    for i, t in enumerate(["欠席", "遅刻", "早退"]):
        cx = 222 + i*62
        body += f'<circle cx="{cx}" cy="80" r="8" fill="none" stroke="#4a4a4a" stroke-width="2"/><text x="{cx+14}" y="85" font-size="13" fill="#333">{t}</text>'
    body += '<path d="M210,104 Q300,103 392,105 L392,132 Q300,133 210,131Z" fill="none" stroke="#999" stroke-width="1.5"/><text x="218" y="123" font-size="12" fill="#999">ひとこと（例: 13時に着きます）</text>'
    body += '<rect x="210" y="150" width="96" height="34" rx="8" fill="#4a4a4a"/><text x="258" y="172" text-anchor="middle" font-size="13" font-weight="700" fill="#fff">連絡する</text>'
    body += red_circle(505, 120, 78, 46)
    body += '<text x="505" y="112" text-anchor="middle" font-size="13" fill="#333">開始 30 分前を</text><text x="505" y="132" text-anchor="middle" font-size="13" fill="#333">過ぎたら</text>'
    body += red_note(440, 196, "当番へLINEも")
    return fig(id, 240, body, "欠席・遅刻・早退は練習の画面から。開始 30 分前を過ぎたら当番へ LINE でも連絡する")

def parent_game():
    id = "p3"
    items = [("○ △ ×", "子どもごと"), ("引率", "母・父・両方・なし・未定"), ("車出し", "欄がある試合だけ"), ("回答する", "最後に押す")]
    body = ''
    for i, (t, s) in enumerate(items):
        y = 18 + i*50
        body += f'<path d="M40,{y+8} l14,0 l0,14 l-14,0z" fill="none" stroke="#4a4a4a" stroke-width="2"/><path d="M42,{y+15} l5,6 l9,-12" fill="none" stroke="#4a4a4a" stroke-width="2.4"/>'
        body += f'<text x="70" y="{y+21}" font-size="15" font-weight="700" fill="#333">{t}</text><text x="190" y="{y+21}" font-size="12" fill="#666">{s}</text>'
    body += red_circle(470, 110, 90, 50)
    body += '<text x="470" y="104" text-anchor="middle" font-size="13" fill="#333">締め切りまでは</text><text x="470" y="124" text-anchor="middle" font-size="13" fill="#333">何度でも変えられる</text>'
    body += red_note(400, 200, "締切後は世話人へ")
    return fig(id, 220, body, "試合の案内ページで、子どもの ○△× と引率を答えて「回答する」を押す")
