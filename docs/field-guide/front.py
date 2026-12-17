# Copyright (c) 2026 Rahul Sharma and Nethos contributors
# SPDX-License-Identifier: MIT

"""Frontispiece and task directory."""
from art import mark, NIGHT
from figures import branch, dot
from layout import (BOLD, DISPLAY, INK, MUTED, PAPER, SANS, MONO, SECTIONS,
                    LEFT, RIGHT, H, W, WIDTH, label, link, rect, line, page_of,
                    bookmark, foot, pdf)


def cover():
    bookmark("cover")
    rect(0,0,W,H,NIGHT)
    mark(pdf,LEFT,H-61,26,dark=True)
    label(LEFT+38,34,"Nethos",21,PAPER,DISPLAY)
    label(RIGHT,39,"Field guide    /    December 2026",10.6,"#c8ccc9",SANS,right=True)
    label(LEFT-2,89,"See which agent",52,PAPER,DISPLAY)
    label(LEFT-2,143,"needs your answer",52,PAPER,DISPLAY)
    label(LEFT,222,"Follow Claude Code, Codex and Cursor in one place.",16,"#cdd0cd",SANS)
    label(LEFT,245,"Answer now or let a loop handle routine replies overnight.",16,"#cdd0cd",SANS)
    # The three lanes are the same sessions the reader meets in the offline example.
    line(LEFT,298,RIGHT,"#393d3a")
    label(LEFT,318,"Harbor   /   API v2",13,PAPER,BOLD)
    label(RIGHT,320,"Sample project",10.5,"#babfbb",SANS,right=True)
    for i, (tool, work, color) in enumerate([
        ("Codex", "API migration", "#eabc79"),
        ("Claude", "Contract tests", "#a2baa9"),
        ("Cursor", "Client guide", "#aab0ac"),
    ]):
        top = 400 + i*72
        label(LEFT,top-18,tool,10.8,"#bebfbd",SANS)
        label(LEFT,top-4,work,13.6,PAPER,BOLD)
        branch(LEFT+122,top,LEFT+260,472,color)
    dot(LEFT+260,472,6,"#f4efe5")
    dot(LEFT+260,472,3,NIGHT)
    label(LEFT+286,430,"HARBOR-8",10.4,"#eabc79",MONO)
    label(LEFT+286,452,"Keep the old error",20,PAPER,DISPLAY)
    label(LEFT+286,477,"format for v1 clients?",20,PAPER,DISPLAY)
    for x, w, key, title in [
            (LEFT,152,"launch","Run Nethos"),
            (211,162,"sample","Try the sample"),
            (394,172,"contents","All topics")]:
        line(x,676,x+w-8,"#515551")
        label(x,695,f"Page {page_of(key):02d}",10,"#b8beb9",MONO)
        label(x,715,title+"  ↗",13.2,PAPER,BOLD)
        link(key,x,672,w,66)
    pdf.showPage()


def contents():
    bookmark("contents")
    rect(0,0,W,H,PAPER)
    mark(pdf,LEFT,H-43,21)
    label(LEFT+31,23,"Nethos",14,INK,DISPLAY)
    label(RIGHT,28,"Field guide    /    December 2026",10,MUTED,SANS,right=True)
    line(LEFT,57,RIGHT)
    label(LEFT,70,"Find a task",37,INK,DISPLAY)
    label(LEFT,120,"Start with Harbor on page 4. Try a reply, then see which decisions can wait until morning.",12.6,MUTED,SANS)
    y = 150
    for i,(section,ink,tint,entries) in enumerate(SECTIONS):
        line(LEFT,y,RIGHT)
        line(LEFT,y,LEFT+28,ink,2.5)
        label(LEFT,y+6,f"{i+1:02d}",9.4,ink,MONO)
        label(LEFT+29,y+2,section,14,ink,DISPLAY)
        link(entries[0][0],LEFT,y,182,18)
        for j,(key,topic) in enumerate(entries):
            if j:
                line(246,y,RIGHT,"#e3e5e6",.42)
            label(246,y+3,topic,11.2,INK,BOLD)
            label(RIGHT,y+4,f"{page_of(key):02d}   ↗",9.8,ink,MONO,right=True)
            link(key,236,y,RIGHT-236,18)
            y += 18
        y += 8
    assert y <= 691, "The task index overlaps the help link"
    rect(LEFT,691,WIDTH,39,"#edf2ee",7)
    label(LEFT+13,703,"In the app",11,INK,BOLD)
    label(LEFT+93,703,"Open the info button beside the project tabs for a tutorial on that view.",11,MUTED,SANS)
    link("info",LEFT,691,WIDTH,39)
    foot("contents")
