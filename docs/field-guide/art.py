# Copyright (c) 2026 Rahul Sharma and Nethos contributors
# SPDX-License-Identifier: MIT

"""Vector artwork. Curves, coordinates and line weights are in printer's points."""
from math import cos, pi, sin
from reportlab.lib.colors import HexColor, linearlyInterpolatedColor

CORAL, BLUE, JADE = "#ff845d", "#7795ff", "#33d6ae"
NIGHT = "#0e1017"


def mark(c, x, y, size, dark=False):
    """Draw the three paths from the desktop mark. The origin is its lower left."""
    c.saveState()
    c.translate(x, y)
    c.scale(size / 28, size / 28)
    c.setLineCap(1)
    c.setLineWidth(3.4)
    for a, b, color in [(23,5,CORAL), (5,23,BLUE), (14,14,JADE)]:
        c.setStrokeColor(HexColor(color))
        c.bezier(2,a,12,a,16,b,26,b)
        c.setFillColor(HexColor("#fafaf6" if dark else "#20242e"))
        c.circle(2,a,2.3,fill=1,stroke=0)
        c.circle(26,b,2.3,fill=1,stroke=0)
    c.restoreState()


def blend(a, b, amount):
    return linearlyInterpolatedColor(HexColor(a), HexColor(b), 0, 1, amount)


# The two sets of control points describe the edges of a ribbon. The interior
# strands cross where the edges trade places, giving the paper a folded surface.
RIBBONS = [
    (("#812b32", "#ff623a", "#ffd4a3"),
     [(-20,315),(153,239),(219,518),(380,530),(491,538),(546,441),(635,450)],
     [(-20,429),(158,293),(200,390),(360,507),(475,591),(536,620),(635,562)]),
    (("#293092", "#5169fc", "#d4e3ff"),
     [(-20,505),(116,678),(236,580),(348,426),(442,297),(501,291),(635,336)],
     [(-20,596),(156,624),(186,533),(287,442),(398,342),(464,211),(635,300)]),
    (("#064044", "#00b38a", "#adffe0"),
     [(-20,413),(135,519),(188,341),(352,402),(473,447),(516,515),(635,508)],
     [(-20,493),(90,525),(228,376),(356,356),(477,337),(519,384),(635,454)]),
]


def ribbon(c, ribbon_id):
    palette, start, end = RIBBONS[ribbon_id]
    # Underpainting keeps the curves continuous at small display scales. Use
    # broad, dark strokes first, then a sparser set of fine highlight lines.
    for i in range(151):
        base = i < 101
        u = i/100 if base else (i-101)/49
        points = [(a+(b-a)*u, y+(z-y)*u) for (a,y),(b,z) in zip(start,end)]
        # A shallow torsion separates the inner fibres on either side of the fold.
        phase = ribbon_id * 1.6
        p = [(x, 792-y-sin(pi*u)*s*cos(phase+j*.8))
             for j, ((x,y),s) in enumerate(zip(points,[8,44,0,0,0,44,8]))]
        body = .10 + .89 * (1-u)**.65
        if base:
            body *= .55
        elif i % 5 == 1:
            body *= .85
        elif i % 5 == 0:
            body = min(1, body+.17)
        col = (blend(*palette[0:2],body/.69) if body <= .69
               else blend(*palette[1:],(body-.69)/.31))
        c.setStrokeColor(col)
        c.setLineWidth(1.85 if base else (.38 if i % 4 else .68))
        path = c.beginPath()
        path.moveTo(*p[0])
        path.curveTo(*p[1],*p[2],*p[3])
        path.curveTo(*p[4],*p[5],*p[6])
        c.drawPath(path)


def crossing(c):
    c.saveState()
    for i in range(3):
        c.beginForm(f"strand{i}",0,0,612,792)
        ribbon(c, i)
        c.endForm()
    for i in (0,1,2):
        c.doForm(f"strand{i}")
    # At the crossing on the left, carry the coral path above the green.
    window = c.beginPath()
    window.rect(0,792-478,241,300)
    c.clipPath(window,stroke=0)
    c.doForm("strand0")
    c.restoreState()


def running_wave(c, x, y, color, depth):
    """The section signal is a reduced, one-color version of the cover."""
    c.saveState()
    c.translate(x, y)
    c.setLineWidth(.47)
    for i in range(15):
        u = i/14
        c.setStrokeColor(blend("#ffffff",color,.54+u*.46))
        s = (u-.5) * 18
        c.bezier(0,s*.4, 31,s+depth, 51,-s-depth, 87,-s*.5)
    c.restoreState()
