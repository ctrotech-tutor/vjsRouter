from pathlib import Path
from html import escape

OUT = Path(__file__).parent / "graphics"
OUT.mkdir(parents=True, exist_ok=True)
INK = "#18211e"
PAPER = "#f2f1e8"
MOSS = "#d7f36a"
CORAL = "#e76f51"
BLUE = "#4668e8"
MUTED = "#69726c"

LOGO = f'''<g transform="translate(0 0)">
<rect width="54" height="54" rx="12" fill="{INK}"/>
<path d="M12 14h14v12h14v14M26 26v14H12" fill="none" stroke="{PAPER}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
<circle cx="12" cy="14" r="4.2" fill="{MOSS}" stroke="{INK}" stroke-width="1.7"/>
<circle cx="26" cy="26" r="4.2" fill="{CORAL}" stroke="{INK}" stroke-width="1.7"/>
<circle cx="40" cy="40" r="4.2" fill="{BLUE}" stroke="{INK}" stroke-width="1.7"/>
<circle cx="12" cy="40" r="4.2" fill="{PAPER}" stroke="{INK}" stroke-width="1.7"/>
</g>'''

def text(x, y, value, size, fill=INK, weight=400, family="Arial, Helvetica, sans-serif", letter=0, anchor="start"):
    return f'<text x="{x}" y="{y}" fill="{fill}" font-family="{family}" font-size="{size}" font-weight="{weight}" letter-spacing="{letter}" text-anchor="{anchor}">{escape(value)}</text>'

def line(x1,y1,x2,y2,color,width=2,opacity=1):
    return f'<path d="M{x1} {y1}L{x2} {y2}" fill="none" stroke="{color}" stroke-width="{width}" opacity="{opacity}" stroke-linecap="round"/>'

def map_card(x,y,w,h,dark=True,scale=1):
    bg = INK if dark else "#e9e8dd"
    fg = PAPER if dark else INK
    muted = "#aeb9ae" if dark else MUTED
    rule = "#3a4840" if dark else "#c8c9bd"
    c1,c2,c3 = MOSS,CORAL,BLUE
    pad=38*scale
    left=x+pad
    right=x+w-pad
    label_y=y+42*scale
    row_gap=(h-140*scale)/3
    parts=[f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="22" fill="{bg}"/>']
    parts.append(text(left,label_y,"SOURCE FILES",12*scale,MOSS if dark else "#64733d",700,"Courier New, monospace",1.3*scale))
    parts.append(text(right,label_y,"PUBLIC ROUTES",12*scale,MOSS if dark else "#64733d",700,"Courier New, monospace",1.3*scale,"end"))
    parts.append(line(left,label_y+20*scale,right,label_y+20*scale,rule,1.2*scale))
    rows=[("src/pages/index.html","/",c1),("src/pages/about/index.html","/about/",c2),("src/pages/notes/index.html","/notes/",c3)]
    start_y=label_y+82*scale
    for i,(source,route,color) in enumerate(rows):
        cy=start_y+i*row_gap
        parts.append(f'<rect x="{left}" y="{cy-24*scale}" width="{34*scale}" height="{34*scale}" rx="7" fill="{color}"/>')
        # File glyph: folded corner and two short lines.
        parts.append(f'<path d="M{left+9*scale} {cy-15*scale}h11l6 6v14h-17z M{left+20*scale} {cy-15*scale}v7h6 M{left+13*scale} {cy+1*scale}h9 M{left+13*scale} {cy+6*scale}h7" fill="none" stroke="{INK}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>')
        parts.append(text(left+48*scale,cy,source,15*scale,fg,400,"Courier New, monospace"))
        mid1=left+min(w*.51, 435*scale)
        mid2=right-125*scale
        parts.append(line(mid1,cy-4*scale,mid2,cy-4*scale,rule,2*scale))
        parts.append(f'<circle cx="{mid1}" cy="{cy-4*scale}" r="4" fill="{color}"/>')
        parts.append(f'<circle cx="{mid2}" cy="{cy-4*scale}" r="4" fill="{color}"/>')
        parts.append(text(right,cy+5*scale,route,20*scale,fg,700,"Courier New, monospace","0","end"))
    return "".join(parts)

def create(name, width, height, body, bg=PAPER, description="vjsRouter campaign graphic"):
    svg=f'''<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}" role="img" aria-label="{escape(description)}">
<title>{escape(description)}</title><rect width="{width}" height="{height}" fill="{bg}"/>{body}</svg>'''
    svg_path=OUT/f"{name}.svg"
    svg_path.write_text(svg,encoding="utf-8")

# Social feed portrait: readable on a phone, with one concrete file-to-route diagram.
parts=[]
parts.append(f'<rect x="64" y="64" width="952" height="1222" rx="28" fill="none" stroke="#d8d9ce" stroke-width="2"/>')
parts.append(f'<g transform="translate(96 96)">{LOGO}</g>')
parts.append(text(166,128,"vjsRouter",32,INK,700))
parts.append(text(166,154,"STATIC-FIRST ROUTES FOR HTML",11,MUTED,700,"Courier New, monospace",1.4))
parts.append(f'<rect x="806" y="102" width="158" height="38" rx="19" fill="#e5e8d6"/>')
parts.append(text(885,127,"npm · v0.2.0",14,"#45523e",700,"Courier New, monospace",0,"middle"))
parts.append(text(98,296,"Keep your HTML.",82,INK,700,"Arial, Helvetica, sans-serif",-2.6))
parts.append(text(98,394,"Get clean routes.",82,INK,700,"Arial, Helvetica, sans-serif",-2.6))
parts.append(text(101,454,"Local development. Static output.",26,"#46544b",400))
parts.append(text(101,490,"No browser-side router.",26,"#46544b",400))
parts.append(map_card(96,548,888,430,True,1))
parts.append(f'<rect x="96" y="1020" width="888" height="94" rx="16" fill="{MOSS}"/>')
parts.append(text(132,1056,"START A SITE",12,INK,700,"Courier New, monospace",1.4))
parts.append(text(132,1087,"npx vjsrouter@latest init my-site",25,INK,700,"Courier New, monospace"))
parts.append(text(100,1180,"Node.js 22.18+  ·  Plain HTML  ·  Static files",16,MUTED,500))
parts.append(text(100,1232,"vjsrouter.vercel.app",22,INK,700))
create("vjsrouter-social-portrait",1080,1350,"".join(parts),PAPER,"vjsRouter portrait launch graphic showing HTML files mapping to clean routes")

# Square crop: shorter copy, diagram centered, useful for square-first feeds.
parts=[]
parts.append(f'<rect x="48" y="48" width="984" height="984" rx="28" fill="none" stroke="#d8d9ce" stroke-width="2"/>')
parts.append(f'<g transform="translate(84 82) scale(0.84)">{LOGO}</g>')
parts.append(text(146,118,"vjsRouter",28,INK,700))
parts.append(text(146,143,"ROUTES FOR ORDINARY HTML",10,MUTED,700,"Courier New, monospace",1.2))
parts.append(text(84,282,"Keep the HTML.",68,INK,700,"Arial, Helvetica, sans-serif",-2))
parts.append(text(84,358,"Lose the router runtime.",48,INK,700,"Arial, Helvetica, sans-serif",-1.5))
parts.append(text(87,409,"Files become routes. The build stays static.",21,"#46544b",400))
parts.append(map_card(84,468,912,330,True,0.78))
parts.append(text(86,858,"TRY THE STARTER",12,"#64733d",700,"Courier New, monospace",1.4))
parts.append(text(86,901,"npx vjsrouter@latest init my-site",23,INK,700,"Courier New, monospace"))
parts.append(text(86,966,"vjsrouter.vercel.app",17,MUTED,600))
create("vjsrouter-social-square",1080,1080,"".join(parts),PAPER,"vjsRouter square launch graphic with source paths and clean URLs")

# WhatsApp/Story vertical: larger type and a compact interaction sequence.
parts=[]
parts.append(f'<circle cx="970" cy="168" r="210" fill="#e9e8dd"/>')
parts.append(f'<circle cx="1000" cy="1720" r="220" fill="#d7f36a" opacity="0.42"/>')
parts.append(f'<g transform="translate(84 100)">{LOGO}</g>')
parts.append(text(154,132,"vjsRouter",32,INK,700))
parts.append(text(155,161,"A SMALL TOOL FOR HTML SITES",11,MUTED,700,"Courier New, monospace",1.5))
parts.append(text(84,350,"Keep your",92,INK,700,"Arial, Helvetica, sans-serif",-2.8))
parts.append(text(84,450,"HTML.",92,INK,700,"Arial, Helvetica, sans-serif",-2.8))
parts.append(f'<rect x="78" y="492" width="342" height="12" rx="6" fill="{MOSS}"/>')
parts.append(text(84,622,"Get clean",92,INK,700,"Arial, Helvetica, sans-serif",-2.8))
parts.append(text(84,722,"routes.",92,INK,700,"Arial, Helvetica, sans-serif",-2.8))
parts.append(text(90,802,"Local dev. Static build.",28,"#46544b",400))
parts.append(text(90,842,"No browser-side router.",28,"#46544b",400))
parts.append(map_card(72,930,936,470,True,1.02))
parts.append(text(88,1490,"ONE COMMAND TO START",13,"#64733d",700,"Courier New, monospace",1.5))
parts.append(f'<rect x="72" y="1520" width="936" height="142" rx="18" fill="{INK}"/>')
parts.append(text(108,1570,"npx vjsrouter@latest",24,PAPER,700,"Courier New, monospace"))
parts.append(text(108,1612,"init my-site",24,MOSS,700,"Courier New, monospace"))
parts.append(text(84,1740,"Node.js 22.18+  ·  npm v0.2.0",18,MUTED,500,"Courier New, monospace"))
parts.append(text(84,1810,"vjsrouter.vercel.app",28,INK,700))
create("vjsrouter-whatsapp-status",1080,1920,"".join(parts),PAPER,"vjsRouter vertical WhatsApp status graphic about clean routes from HTML files")

# WhatsApp Status sequence: three standalone portrait frames designed to be posted in order.
def status_header(frame):
    p=[f'<circle cx="970" cy="170" r="210" fill="#e9e8dd"/>',
       f'<circle cx="1000" cy="1730" r="220" fill="#d7f36a" opacity="0.38"/>',
       f'<g transform="translate(78 84)">{LOGO}</g>',
       text(148,116,"vjsRouter",32,INK,700),
       text(149,146,"A SMALL TOOL FOR HTML SITES",11,MUTED,700,"Courier New, monospace",1.5),
       text(1000,146,f"STATUS {frame} / 03",12,"#64733d",700,"Courier New, monospace",1.2,"end")]
    return p

# Frame 1: simple hook and product promise.
parts=status_header("01")
parts.append(text(84,390,"Still writing",84,INK,700,"Arial, Helvetica, sans-serif",-2.5))
parts.append(text(84,492,"HTML by hand?",84,INK,700,"Arial, Helvetica, sans-serif",-2.5))
parts.append(f'<rect x="82" y="548" width="360" height="12" rx="6" fill="{MOSS}"/>')
parts.append(text(88,725,"Keep the files.",54,"#46544b",500))
parts.append(text(88,804,"Get clean routes.",58,INK,700))
parts.append(f'<rect x="72" y="1010" width="936" height="500" rx="24" fill="{INK}"/>')
parts.append(map_card(94,1032,892,456,True,0.96))
parts.append(text(84,1642,"Multi-page sites from ordinary HTML.",24,"#46544b",500))
parts.append(text(84,1778,"vjsrouter.vercel.app",26,INK,700))
create("vjsrouter-whatsapp-status-frame-01",1080,1920,"".join(parts),PAPER,"WhatsApp Status frame 1 of 3 introducing vjsRouter for HTML pages")

# Frame 2: show one concrete file-to-route mapping.
parts=status_header("02")
parts.append(text(84,360,"One page file.",76,INK,700,"Arial, Helvetica, sans-serif",-2.2))
parts.append(text(84,454,"One clean URL.",76,INK,700,"Arial, Helvetica, sans-serif",-2.2))
parts.append(text(88,530,"The path maps to the route.",26,"#46544b",400))
parts.append(f'<rect x="72" y="650" width="936" height="560" rx="26" fill="{INK}"/>')
parts.append(text(122,736,"PAGE FILE",13,MOSS,700,"Courier New, monospace",1.4))
parts.append(text(122,810,"src/pages/about/",25,PAPER,600,"Courier New, monospace"))
parts.append(text(122,852,"index.html",25,PAPER,600,"Courier New, monospace"))
parts.append(f'<circle cx="540" cy="890" r="34" fill="{MOSS}"/>')
parts.append(text(540,901,"↓",34,INK,700,"Arial, Helvetica, sans-serif",0,"middle"))
parts.append(text(122,1016,"BROWSER URL",13,MOSS,700,"Courier New, monospace",1.4))
parts.append(text(122,1094,"/about/",50,PAPER,700,"Courier New, monospace"))
parts.append(text(84,1330,"Local dev. Static build.",33,INK,700))
parts.append(text(84,1386,"No browser-side router.",28,"#46544b",400))
parts.append(text(84,1778,"vjsrouter.vercel.app",26,INK,700))
create("vjsrouter-whatsapp-status-frame-02",1080,1920,"".join(parts),PAPER,"WhatsApp Status frame 2 of 3 showing a page file mapping to an about URL")

# Frame 3: clear, copyable next step and runtime requirement.
parts=status_header("03")
parts.append(text(84,400,"Try the starter.",82,INK,700,"Arial, Helvetica, sans-serif",-2.6))
parts.append(text(88,482,"One command to begin.",30,"#46544b",400))
parts.append(f'<rect x="72" y="650" width="936" height="320" rx="24" fill="{INK}"/>')
parts.append(text(116,760,"npx vjsrouter@latest",31,PAPER,700,"Courier New, monospace"))
parts.append(text(116,820,"init my-site",31,MOSS,700,"Courier New, monospace"))
parts.append(line(116,865,964,865,"#3a4840",2))
parts.append(text(116,922,"COPY · RUN · BUILD",14,"#aeb9ae",700,"Courier New, monospace",1.4))
parts.append(text(84,1118,"Node.js 22.18 or newer",30,INK,700))
parts.append(text(84,1180,"Read the getting-started guide.",25,"#46544b",400))
parts.append(f'<rect x="72" y="1290" width="936" height="180" rx="20" fill="{MOSS}"/>')
parts.append(text(112,1364,"vjsrouter.vercel.app/docs/",25,INK,700,"Courier New, monospace"))
parts.append(text(112,1412,"getting-started/",25,INK,700,"Courier New, monospace"))
parts.append(text(84,1778,"vjsrouter.vercel.app",26,INK,700))
create("vjsrouter-whatsapp-status-frame-03",1080,1920,"".join(parts),PAPER,"WhatsApp Status frame 3 of 3 with vjsRouter install command and Node.js requirement")

# Wide article cover: dark editorial panel, clean route diagram, no mock browser/stock art.
parts=[]
parts.append(f'<rect x="44" y="44" width="1512" height="812" rx="30" fill="none" stroke="#405047" stroke-width="2"/>')
parts.append(f'<g transform="translate(98 98)">{LOGO}</g>')
parts.append(text(170,132,"vjsRouter",32,PAPER,700))
parts.append(text(171,160,"STATIC-FIRST ROUTES FOR HTML",11,"#b8c4b8",700,"Courier New, monospace",1.4))
parts.append(f'<rect x="1295" y="105" width="192" height="42" rx="21" fill="#29372f" stroke="#405047"/>')
parts.append(text(1391,133,"FIELD GUIDE · 01",12,MOSS,700,"Courier New, monospace",1,"middle"))
parts.append(text(100,326,"Keep your HTML.",76,PAPER,700,"Arial, Helvetica, sans-serif",-2.5))
parts.append(text(100,418,"Get clean routes.",76,PAPER,700,"Arial, Helvetica, sans-serif",-2.5))
parts.append(text(104,492,"A small static-first workflow for complete",24,"#c4cec3",400))
parts.append(text(104,529,"HTML pages, without a browser router.",24,"#c4cec3",400))
parts.append(f'<rect x="100" y="601" width="630" height="88" rx="14" fill="{MOSS}"/>')
parts.append(text(132,635,"TRY THE STARTER",12,INK,700,"Courier New, monospace",1.4))
parts.append(text(132,669,"npx vjsrouter@latest init my-site",21,INK,700,"Courier New, monospace"))
# The diagram is its own panel, visually balanced against the headline.
parts.append(map_card(850,232,620,410,False,0.88))
parts.append(text(104,784,"vjsrouter.vercel.app",20,"#b8c4b8",600))
parts.append(text(104,820,"Node.js 22.18+  ·  npm v0.2.0",13,"#8f9c91",500,"Courier New, monospace"))
create("vjsrouter-article-cover",1600,900,"".join(parts),INK,"Wide editorial cover for vjsRouter showing HTML files mapping to clean routes")

print("Wrote SVG sources:")
for path in sorted(OUT.glob("*.svg")):
    print(f"{path.name}: {path.stat().st_size:,} bytes")
