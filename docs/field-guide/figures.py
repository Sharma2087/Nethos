# Copyright (c) 2026 Rahul Sharma and Nethos contributors
# SPDX-License-Identifier: MIT

"""Small, inspectable diagrams for the guide's fictional examples."""
from reportlab.lib.colors import HexColor

from layout import (BOLD, DISPLAY, H, INK, LEFT, MONO, MUTED, PAPER, RIGHT, SANS,
                    WIDTH, label, line, para, pdf, rect)

GREEN = "#076858"
GRAPHITE = "#48544e"
RUST = "#a23e25"


def dot(x, y, r, ink):
    pdf.setFillColor(HexColor(ink))
    pdf.circle(x, H-y, r, stroke=0, fill=1)


def info_icon(x, top):
    """Match the icon beside the project tabs."""
    pdf.saveState()
    pdf.setLineWidth(1.7)
    pdf.setLineCap(1)
    pdf.setStrokeColor(HexColor(GRAPHITE))
    pdf.circle(x+12, H-top-12, 9, stroke=1, fill=0)
    pdf.line(x+12, H-top-11, x+12, H-top-16)
    dot(x+12, top+7.6, 1, GRAPHITE)
    pdf.restoreState()


def branch(x, a, end, b, ink):
    span = (end-x) * .55
    pdf.setLineWidth(1.6)
    pdf.setStrokeColor(HexColor(ink))
    pdf.bezier(x,H-a,x+span,H-a,end-span,H-b,end,H-b)
    dot(x,a,3.2,ink)
    dot(end,b,3.2,ink)


def project(top):
    """Three session sources resolve to one locally chosen checkout."""
    y = top+33
    for i, (tool,ink) in enumerate([("Claude", "#cb5936"), ("Codex", "#009474"), ("Cursor", "#525d56")]):
        row = y+(i-1)*23
        label(LEFT,row-7,tool,11.4,INK)
        branch(LEFT+60,row,LEFT+154,y,ink)
    dot(LEFT+154,y,5,INK)
    dot(LEFT+154,y,2.3,PAPER)
    label(LEFT+171,y-18,"Primary checkout",8.5,MUTED,MONO)
    label(LEFT+171,y-3,"/work/harbor/api",11.6,INK,MONO)
    label(LEFT+331,y-12,"→",15,MUTED)
    label(LEFT+382,y-18,"Project",8.5,MUTED,MONO)
    label(LEFT+382,y-5,"Harbor API",14.5,GRAPHITE,DISPLAY)
    return top+84


def sequence(top, steps, color=GRAPHITE):
    """Show how to tell the stages apart, including non-final receipts."""
    for i,(title,body) in enumerate(steps):
        x = LEFT + 178*i
        if i < 2:
            line(x+6,top+7,x+172,"#c4cdd6",1.2)
        dot(x+5,top+7,5,color)
        dot(x+5,top+7,2,PAPER)
        label(x,top+18,title,12.5,INK,DISPLAY)
        label(x,top+37,body,10.3,MUTED,SANS)
    return top+66


def epic(top):
    """Parent and child tickets use the same IDs as the adjacent scope preview."""
    y = top+47
    label(LEFT,y-18,"WORK-100",9.4,GREEN,MONO)
    label(LEFT,y-4,"Compatibility rollout",13.5,INK,DISPLAY)
    for i,(code,name,status,points,ink) in enumerate([
        ("101","Document legacy headers","Done","3 pts",GREEN),
        ("102","Verify client compatibility","In progress","No estimate",RUST),
        ("103","Ship compatibility toggle","Ready","5 pts",GRAPHITE),
    ]):
        row = y-30+i*30
        branch(LEFT+145,y,LEFT+198,row,ink)
        label(LEFT+210,row-6.5,"WORK-"+code,9.3,ink,MONO)
        label(LEFT+269,row-7,name,10.2,INK,SANS)
        label(LEFT+408,row-7,status,9.6,ink,BOLD)
        label(RIGHT,row-7,points,9.6,INK,SANS,right=True)
    dot(LEFT+145,y,4.8,INK)
    dot(LEFT+145,y,2.3,PAPER)
    return top+105


def progress(top):
    # The two rows deliberately use different denominators.
    for i,(name,done,left,total,unit) in enumerate([
        ("Stories",2,1,3,""),("Story points",7.5,5,12.5," pts"),
    ]):
        y = top+27*i
        label(LEFT,y+2,name,10.5,INK)
        rect(LEFT+90,y,260,18,"#e5ebe8",3)
        rect(LEFT+90,y,260*done/total,18,GREEN,3)
        label(LEFT+98,y+2.5,f"{done}{unit} done",9.4,PAPER)
        label(LEFT+342,y+2.5,f"{left}{unit} left",9.4,GRAPHITE,right=True)
        label(RIGHT,y+2,f"{done/total:.0%} complete",10.4,INK,MONO,right=True)
    return top+60


def overnight(top):
    """A sample run, with the decision and its delivery state kept separate."""
    label(LEFT,top,"Harbor   /   Billing retries",10.5,INK)
    label(RIGHT,top,"Example run",9,MUTED,MONO,right=True)
    line(LEFT,top+19,RIGHT)
    rows = [
        ("12:26 AM", "Which fixture should I use?", "Rule", "Reply confirmed", GREEN,
         "The saved reply tells the agent to use the legacy retry fixture."),
        ("12:41 AM", "Should I save a summary or the full report?", "Goal", "Reply confirmed", GREEN,
         "Both reviews chose the full local report. A summary would hide individual retries."),
        ("12:59 AM", "When should a renewal be cancelled?", "Policy", "Needs you", RUST,
         "The goal covers evidence. It leaves the cancellation window to you."),
    ]
    axis = LEFT+62
    pdf.setStrokeColor(HexColor("#c7ccca"))
    pdf.setLineWidth(.8)
    pdf.line(axis,H-top-36,axis,H-top-36-2*54)
    for i,(time,question,basis,status,ink,detail) in enumerate(rows):
        y = top+29+i*54
        label(LEFT,y+1,time,9,MUTED,MONO)
        dot(axis,y+7,3,ink)
        label(axis+14,y,question,11.8,INK)
        label(RIGHT,y+1,status,9.6,ink,right=True)
        para(axis+14,y+18,RIGHT-axis-14,"<b>"+basis+"</b> · "+detail,10.2,13,SANS,GRAPHITE)
    line(LEFT,top+191,RIGHT)
    return top+208


def ledger(top):
    rect(LEFT,top,WIDTH,116,"#191b1a",7)
    label(LEFT+15,top+9,"PLAN.md",9.8,"#e4edf6",MONO)
    label(RIGHT-15,top+10,"Repository checklist",8.2,"#9fafc1",MONO,right=True)
    line(LEFT,top+29,RIGHT,"#35404d")
    for i,(symbol,body,ink) in enumerate([
        ("##","Client compatibility","#b8c9bd"),
        ("- [x]","Inventory legacy headers (3 SP)","#5be4b7"),
        ("- [/]","Verify the import path (2 SP)","#ffb488"),
        ("- [ ]","Land the adapter (5 SP)","#e4edf6"),
    ]):
        y = top+36+i*18
        label(LEFT+16,y,str(i+1),10,"#95a5b6",MONO)
        label(LEFT+45,y,symbol,10.6,ink,MONO)
        label(LEFT+(64 if not i else 83),y,body,10.6,"#e4edf6",MONO)
    return top+134


def release(top):
    label(LEFT,top+16,"Shared goal",8.7,RUST,MONO)
    label(LEFT,top+29,"Keep the legacy",13.5,INK,DISPLAY)
    label(LEFT,top+45,"response format",13.5,INK,DISPLAY)
    for i,(tool,task,state,ink) in enumerate([
        ("Codex","API migration","Needs an answer",GREEN),
        ("Cursor","Client guide","Ready for review",GRAPHITE),
        ("Claude","Contract tests","Last seen working",RUST),
    ]):
        y = top+11+i*27
        branch(LEFT+131,top+38,LEFT+201,y,ink)
        label(LEFT+215,y-7,tool,10.6,ink)
        label(LEFT+285,y-7,task,11,INK,SANS)
        label(RIGHT,y-7,state,10.6,MUTED,SANS,right=True)
    dot(LEFT+131,top+38,4.8,INK)
    dot(LEFT+131,top+38,2.3,PAPER)
    return top+92


def bookings(top):
    """A worked example of an interactive group count, also legible in print."""
    label(LEFT,top,"Bookings by stage",14,INK,DISPLAY)
    label(RIGHT,top+3,"North   /   Last 7 days",10,MUTED,SANS,right=True)
    line(LEFT,top+24,RIGHT)
    for i,(stage,count) in enumerate([("Confirmed",2),("Pending",1),("Waitlist",1)]):
        row = top+35+i*24
        label(LEFT,row,stage,11,INK,BOLD if i==0 else SANS)
        rect(LEFT+86,row+2,94*count,10,GREEN if i==0 else "#a1b5ad",2)
        label(LEFT+303,row,str(count),10,INK,MONO,right=True)
    label(LEFT+354,top+36,"2 of 4",24,GREEN,DISPLAY)
    label(LEFT+354,top+68,"bookings confirmed",11,INK,SANS)
    line(LEFT,top+111,RIGHT)
    return top+127


def status_table(top):
    label(LEFT,top,"Harbor   /   Status mapping",8.8,"#655635",MONO)
    y = top+18
    rect(LEFT,y,WIDTH,24,"#f5efe3",4)
    xs = [LEFT+11, LEFT+125, LEFT+239, LEFT+362]
    for x, title in zip(xs,["Task ID","Project","Source status","Widget result"]):
        label(x,y+5,title,10,INK)
    y += 24
    for key,project_name,status,result,ink in [
        ("TASK-18","HARBOR","In progress","Open",GRAPHITE),
        ("TASK-21","HARBOR","Resolved","Finished",GREEN),
        ("TASK-24","HARBOR","Deferred","Unmapped",RUST),
        ("TASK-30","SPRUCE","Resolved","Outside scope",MUTED),
    ]:
        label(xs[0],y+5,key,9.7,INK,MONO)
        label(xs[1],y+5,project_name,9.7,MUTED,MONO)
        label(xs[2],y+4.5,status,10.5,INK,SANS)
        dot(xs[3]+3,y+11.8,2.8,ink)
        label(xs[3]+14,y+4.5,result,10.5,ink)
        line(LEFT,y+23,RIGHT)
        y += 23
    return y+16


def checks(top):
    for i,(env,status) in enumerate([("Base","200"),("API alone","200"),
                                     ("Client alone","200"),("Combined","401")]):
        x = LEFT+133*i
        ink = GREEN if i < 3 else RUST
        line(x,top,x+121,ink,1.6)
        label(x,top+7,env,10.8,INK)
        label(x+121,top+6,status,12,ink,MONO,right=True)
    return top+35


def choice_table(top, columns, rows):
    """Side-by-side alternatives. A reader should choose one row, not take every action."""
    x = LEFT + 150
    label(LEFT, top, columns[0], 10.1, MUTED, BOLD)
    label(x, top, columns[1], 10.1, MUTED, BOLD)
    y = top + 20
    for title, description in rows:
        line(LEFT, y, RIGHT)
        label(LEFT, y+10, title, 11.6, INK, BOLD)
        assert pdf.stringWidth(title, BOLD, 11.6) < x-LEFT-8
        y = para(x, y+10, RIGHT-x, description) + 10
    line(LEFT, y, RIGHT)
    return y + 20
