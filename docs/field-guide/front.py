# Copyright (c) 2026 Rahul Sharma and Nethos contributors
# SPDX-License-Identifier: MIT

"""Frontispiece and task directory."""
from art import crossing, mark, NIGHT, JADE, BLUE, CORAL
from layout import (BOLD, DISPLAY, INK, MUTED, PAPER, SANS, MONO, SECTIONS,
                    LEFT, RIGHT, H, W, WIDTH, label, link, rect, line, page_of,
                    bookmark, foot, pdf)


def cover():
    bookmark("cover")
    rect(0,0,W,H,NIGHT)
    mark(pdf,LEFT,H-61,26,dark=True)
    label(LEFT+38,34,"Nethos",21,PAPER,DISPLAY)
    label(RIGHT,40,"DESKTOP   /   DEC 2026",9.4,"#c5cbd7",MONO,right=True)
    label(LEFT-4,87,"Field guide",87,PAPER,DISPLAY)
    label(LEFT,203,"Coordinate Claude, Codex and Cursor across",17.4,"#cdd3de",SANS)
    label(LEFT,226,"projects, branches and releases.",17.4,"#cdd3de",SANS)
    crossing(pdf)
    line(LEFT,676,RIGHT,"#444a5c")
    for x,w,color,key,title in [
            (LEFT,152,BLUE,"contents","All topics"),
            (211,162,JADE,"map","Set up a project"),
            (394,172,CORAL,"guided-setup","Harbor walkthrough")]:
        line(x,676,x+28,color,2.5)
        label(x,695,f"PAGE  {page_of(key):02d}",9,color,MONO)
        label(x,715,title+"  ↗",13.2,PAPER,BOLD)
        link(key,x,672,w,66)
    pdf.showPage()


def contents():
    bookmark("contents")
    rect(0,0,W,H,PAPER)
    mark(pdf,LEFT,H-43,21)
    label(LEFT+31,23,"Nethos",14,INK,DISPLAY)
    label(RIGHT,28,"FIELD GUIDE    /    DEC 2026",8.8,MUTED,MONO,right=True)
    line(LEFT,57,RIGHT)
    label(LEFT,70,"Find a task",37,INK,DISPLAY)
    label(LEFT,120,"Choose any topic, or follow one release from setup to testing in Harbor.",12.6,MUTED,SANS)
    y = 161
    for i,(section,ink,tint,entries) in enumerate(SECTIONS):
        line(LEFT,y,RIGHT)
        line(LEFT,y,LEFT+28,ink,2.5)
        label(LEFT,y+8,f"{i+1:02d}",9.4,ink,MONO)
        label(LEFT+29,y+4,section,14,ink,DISPLAY)
        link(entries[0][0],LEFT,y+1,182,28)
        for j,(key,topic) in enumerate(entries):
            if j:
                line(246,y,RIGHT,"#e3e5e6",.42)
            label(246,y+6,topic,11.6,INK,BOLD)
            label(RIGHT,y+7,f"{page_of(key):02d}   ↗",9.8,ink,MONO,right=True)
            link(key,236,y,RIGHT-236,24)
            y += 24
        y += 12
    rect(LEFT,691,WIDTH,39,"#eaf0fa",7)
    label(LEFT+13,703,"Try it locally",11,INK,BOLD)
    label(LEFT+99,703,"On Home, choose Explore sample workspace to practice with fictional data.",11,MUTED,SANS)
    foot("contents")
