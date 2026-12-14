# Copyright (c) 2026 Rahul Sharma and Nethos contributors
# SPDX-License-Identifier: MIT

"""Shared type, grid and navigation for the Nethos field guide."""
from pathlib import Path

from PIL import Image
from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas
from reportlab.platypus import Paragraph

from art import NIGHT, mark, running_wave

HERE = Path(__file__).resolve().parent
OUTPUT = HERE.parents[1] / "ui/public/Nethos-Field-Guide.pdf"
OUTPUT.parent.mkdir(parents=True, exist_ok=True)
pdf = canvas.Canvas(str(OUTPUT), pagesize=letter, pageCompression=1, invariant=1)
pdf.setTitle("Nethos Field Guide")
pdf.setAuthor("Nethos")
pdf.setCreator("Nethos")
pdf.setSubject("Working with coding agents, Git branches and project trackers")
W, H = letter
LEFT, RIGHT = 46, 566
WIDTH = RIGHT - LEFT
INK, MUTED, PAPER, RULE = "#191d25", "#485362", "#fffefa", "#d4d9dc"
SANS, BOLD, DISPLAY, MONO = "Body", "Strong", "Display", "Code"
for name, file in [(SANS, "InstrumentSans-Regular"), (BOLD, "InstrumentSans-Bold"),
                   (DISPLAY, "BricolageGrotesque-Bold"), (MONO, "GeistMono-Regular")]:
    pdfmetrics.registerFont(TTFont(name, str(HERE / "fonts" / (file + ".ttf"))))
pdfmetrics.registerFontFamily(SANS, normal=SANS, bold=BOLD)

# Order, destination, ink and paper tint are shared by the index and running heads.
SECTIONS = [
    ("Workspace", "#294eb1", "#edf2ff", [
        ("map", "Set up a project"),
        ("reply", "Reply to a thread"),
        ("guide-and-usage", "Find a control and check usage")]),
    ("Planning", "#076858", "#e5f5ee", [
        ("scope", "Choose what counts"),
        ("estimate", "Read a forecast"),
        ("ticket", "Trace a ticket and route mail"),
        ("sources", "Bring an existing plan")]),
    ("Coordination", "#a23e25", "#fceee7", [
        ("loop", "Set up a project loop"),
        ("triage", "Triage a working day"),
        ("workflow-map", "Follow an agent through a release"),
        ("linked-evidence", "Trace a blocker across tools"),
        ("shared-context", "Share a project decision"),
        ("conflict-intent", "Review a branch conflict")]),
    ("Ask and widgets", "#64449a", "#f3eefb", [
        ("ask", "Ask a question at the right scope"),
        ("tool-widget", "Track tasks from a connected tool")]),
    ("Harbor walkthrough", "#1e568c", "#e8f2fa", [
        ("guided-setup", "Prepare a review in Harbor"),
        ("review-queue", "Pick the next decision"),
        ("combined-checks", "Test a disputed finding"),
        ("widget-editor", "Customize a reusable view")]),
]
CHAPTERS = dict([("cover","Field guide"), ("contents","Contents")] +
                [entry for *_, entries in SECTIONS for entry in entries])
ORDER = list(CHAPTERS)
ACCENT, TINT = SECTIONS[0][1:3]
figure = 0


def page_of(key):
    return ORDER.index(key) + 1


def rect(x, top, w, h, color, radius=0):
    pdf.setFillColor(colors.HexColor(color))
    pdf.roundRect(x,H-top-h,w,h,radius,fill=1,stroke=0)


def line(x, top, end, color=RULE, weight=.55):
    pdf.setStrokeColor(colors.HexColor(color))
    pdf.setLineWidth(weight)
    pdf.line(x,H-top,end,H-top)


def label(x, top, value, size=8.3, color=None, font=BOLD, right=False):
    pdf.setFillColor(colors.HexColor(color or ACCENT))
    pdf.setFont(font,size)
    draw = pdf.drawRightString if right else pdf.drawString
    draw(x,H-top-size,value)


def link(key, x, top, w, h):
    pdf.linkRect(CHAPTERS[key],key,(x,H-top-h,x+w,H-top),relative=0,thickness=0)


def text_block(value, width, size, leading, font, color):
    style = ParagraphStyle("guide", fontName=font, fontSize=size, leading=leading,
                           textColor=colors.HexColor(color), splitLongWords=False)
    block = Paragraph(value,style)
    return block, block.wrap(width,H)[1]


def para(x, top, width, value, size=11.3, leading=15.6, font=SANS, color=INK):
    block, height = text_block(value,width,size,leading,font,color)
    bottom = top+height
    assert bottom <= 741, (pdf.getPageNumber(), bottom, value)
    block.drawOn(pdf,x,H-bottom)
    return bottom


def group(top, title, body, x=LEFT, width=WIDTH):
    label(x,top,title,13,INK)
    return para(x,top+19,width,body)+14


def step(top, n, title, body):
    rect(LEFT,top,24,20,TINT,5)
    label(LEFT+5.8,top+3.4,f"{n:02d}",10.2,ACCENT,MONO)
    return group(top,title,body,LEFT+34,WIDTH-34)


def note(top, title, body):
    block, height = text_block(body,WIDTH-56,10.9,14.8,SANS,INK)
    end = top+height+41
    assert end <= 741, (pdf.getPageNumber(),end,title)
    rect(LEFT,top,WIDTH,41+height,TINT,8)
    pdf.setStrokeColor(colors.HexColor(ACCENT))
    pdf.setLineWidth(1.1)
    pdf.circle(LEFT+20,H-top-19,6.3,fill=0)
    label(LEFT+18.6,top+12.2,"i",10,ACCENT)
    label(LEFT+36,top+11,title,11.2)
    block.drawOn(pdf,LEFT+36,H-end+12)
    return end+14


def shot(top, name, caption, width=WIDTH, x=LEFT, inset=0, trim_top=0):
    global figure
    figure += 1
    f = HERE / "images" / (name if Path(name).suffix else name + ".jpg")
    with Image.open(f) as im:
        iw, ih = im.size
    scale = width / (iw - inset)
    h = scale * (ih - trim_top)
    rect(x,top+1.4,width,h,"#ebebea",5)
    rect(x-.65,top-.65,width+1.3,h+1.3,"#c8cdd2",5)
    pdf.saveState()
    clip = pdf.beginPath()
    clip.roundRect(x,H-top-h,width,h,4.5)
    pdf.clipPath(clip,stroke=0)
    pdf.drawImage(str(f),x-inset*scale,H-top-h,width=iw*scale,height=ih*scale,mask="auto")
    pdf.restoreState()
    label(x,top+h+7.3,f"FIG {figure:02d}",8.2,ACCENT,MONO)
    return para(x+41,top+h+6,width-41,caption,9.65,12.7,color=MUTED)+15


def bookmark(key):
    assert page_of(key) == pdf.getPageNumber(), key
    pdf.bookmarkPage(key)
    pdf.addOutlineEntry(CHAPTERS[key],key)


def start(key, title, intro):
    global ACCENT, TINT, figure
    figure = 0
    bookmark(key)
    i = next(i for i, (_,_,_,entries) in enumerate(SECTIONS) if key in dict(entries))
    section, ACCENT, TINT, _ = SECTIONS[i]
    rect(0,0,W,H,PAPER)
    chapter = SECTIONS[i][3]
    walkthrough = key in dict(SECTIONS[-1][3])
    if walkthrough:
        rect(0,0,W,101,NIGHT)
        # The cover's actual paths, scaled down. Each segment links to a lab step.
        pdf.saveState()
        pdf.translate(0,H-101)
        window = pdf.beginPath()
        window.moveTo(0,0)
        window.lineTo(92,0)
        window.lineTo(122,101)
        window.lineTo(0,101)
        window.close()
        pdf.clipPath(window,stroke=0)
        pdf.scale(.21,.21)
        pdf.translate(-8,-95)
        for strand in (0,1,2):
            pdf.doForm(f"strand{strand}")
        pdf.restoreState()
        left = 143
        index = list(dict(chapter)).index(key)
        label(left,19,"05   HARBOR WALKTHROUGH",9,"#bed3ff",MONO)
        label(RIGHT-99,19,f"{index+1:02d} / {len(chapter):02d}",9,PAPER,MONO,right=True)
        for j,(target,_) in enumerate(chapter):
            x = RIGHT-84+j*22
            line(x,25,x+17,"#58dfbb" if j<=index else "#525867",2.8)
            link(target,x-2,15,21,21)
        size = min(26,(RIGHT-left)/pdf.stringWidth(title,DISPLAY,1))
        label(left,43,title,size,PAPER,DISPLAY)
    else:
        mark(pdf,LEFT,H-40,17)
        label(LEFT+26,25,"Nethos",10.6,INK,DISPLAY)
        label(LEFT+72,26,"/   FIELD GUIDE",8.5,MUTED,MONO)
        label(RIGHT-104,26,f"{i+1:02d}   {section.upper()}",8.5,ACCENT,MONO,right=True)
        running_wave(pdf,RIGHT-87,H-31,ACCENT,12-i*5)
        line(LEFT,50,RIGHT)
        size = min(31,WIDTH/pdf.stringWidth(title,DISPLAY,1))
        label(LEFT,61,title,size,INK,DISPLAY)
    return para(LEFT,114 if walkthrough else 104,WIDTH,intro,12.5,17.5,color=MUTED)+18


def see(key):
    return f"<link href='#{key}' color='{ACCENT}'><b>Page {page_of(key)} ↗</b></link>"


def foot(key):
    n = page_of(key)
    assert n == pdf.getPageNumber()
    line(LEFT,748,RIGHT)
    if n > 2:
        for i in range(3):
            line(LEFT,761+i*3.5,LEFT+9,ACCENT,1)
        label(LEFT+16,757,"Contents",9,ACCENT)
        link("contents",LEFT,751,66,24)
    else:
        label(LEFT,757,"←  Cover",9)
        link("cover",LEFT,751,65,24)
    if n < len(ORDER):
        following = ORDER[n]
        label(LEFT+88,757,"Next   /   "+CHAPTERS[following]+"   →",9,MUTED)
        link(following,LEFT+85,751,60+pdf.stringWidth(CHAPTERS[following],BOLD,9),24)
    else:
        label(LEFT+88,757,"Return to the Harbor walkthrough   ↑",9,MUTED)
        link("guided-setup",LEFT+85,751,230,24)
    label(RIGHT,756,f"{n:02d} / {len(ORDER)}",9,INK,MONO,right=True)
    pdf.showPage()
