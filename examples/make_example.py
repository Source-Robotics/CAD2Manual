"""Make a small example assembly and write it as one STEP file: a belt-driven turntable.

44 parts to put together: a base plate, a stepper motor on its bracket, a spindle on two ball bearings, two pulleys and a belt, a
round table on a hub, a controller board on four standoffs, 23 screws in seven sizes and 4 washers. Three sub-assemblies
("Motor unit", "Turntable head", "Table"); the motor (three bodies) and the board (twelve parts) are bought things that the manual
moves as one piece. Everything is drawn here with OpenCascade; no CAD program is needed.

usage: python make_example.py [<file.step>]          default: turntable.step beside this script
Then:  python tools/new_manual.py turntable examples/turntable.step

The class Cad below is also what the tests use to write odd STEP files.
"""
import math
import os
import sys

from OCP.BRepAlgoAPI import BRepAlgoAPI_Cut, BRepAlgoAPI_Fuse
from OCP.BRepBuilderAPI import BRepBuilderAPI_Copy, BRepBuilderAPI_MakeEdge, BRepBuilderAPI_MakeFace, BRepBuilderAPI_MakePolygon, BRepBuilderAPI_MakeWire
from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox, BRepPrimAPI_MakeCone, BRepPrimAPI_MakeCylinder, BRepPrimAPI_MakePrism
from OCP.GC import GC_MakeArcOfCircle
from OCP.IFSelect import IFSelect_RetDone
from OCP.Interface import Interface_Static
from OCP.Message import Message
from OCP.Quantity import Quantity_Color, Quantity_TOC_sRGB
from OCP.STEPCAFControl import STEPCAFControl_Writer
from OCP.STEPControl import STEPControl_AsIs
from OCP.TCollection import TCollection_ExtendedString
from OCP.TDataStd import TDataStd_Name
from OCP.TDocStd import TDocStd_Document
from OCP.TopLoc import TopLoc_Location
from OCP.XCAFApp import XCAFApp_Application
from OCP.XCAFDoc import XCAFDoc_ColorSurf, XCAFDoc_DocumentTool
from OCP.gp import gp_Ax1, gp_Ax2, gp_Dir, gp_Pnt, gp_Trsf, gp_Vec


# ====================================================================== shapes
def box(x0, y0, z0, x1, y1, z1):
    return BRepPrimAPI_MakeBox(gp_Pnt(x0, y0, z0), gp_Pnt(x1, y1, z1)).Shape()


def cyl(r, z0, z1, x=0.0, y=0.0):
    return BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(x, y, z0), gp_Dir(0, 0, 1)), r, z1 - z0).Shape()


def cone(r0, r1, z0, z1):
    return BRepPrimAPI_MakeCone(gp_Ax2(gp_Pnt(0, 0, z0), gp_Dir(0, 0, 1)), r0, r1, z1 - z0).Shape()


def hexagon(across, z0, z1):
    r = across / math.sqrt(3)
    p = BRepBuilderAPI_MakePolygon()
    for k in range(6):
        p.Add(gp_Pnt(r * math.cos(k * math.pi / 3), r * math.sin(k * math.pi / 3), z0))
    p.Close()
    return BRepPrimAPI_MakePrism(BRepBuilderAPI_MakeFace(p.Wire()).Face(), gp_Vec(0, 0, z1 - z0)).Shape()


def fuse(a, *more):
    for b in more:
        a = BRepAlgoAPI_Fuse(a, b).Shape()
    return a


def cut(a, *more):
    for b in more:
        a = BRepAlgoAPI_Cut(a, b).Shape()
    return a


def at(x=0.0, y=0.0, z=0.0, turn_x=0.0, turn_z=0.0, turn_y=0.0):
    """A place: turned about X, then about Y, then about Z (degrees), then moved."""
    m = gp_Trsf()
    m.SetTranslation(gp_Vec(x, y, z))
    for axis, angle in ((gp_Dir(0, 0, 1), turn_z), (gp_Dir(0, 1, 0), turn_y), (gp_Dir(1, 0, 0), turn_x)):
        if angle:
            r = gp_Trsf()
            r.SetRotation(gp_Ax1(gp_Pnt(0, 0, 0), axis), math.radians(angle))
            m = m.Multiplied(r)
    return TopLoc_Location(m)


# ---- hardware: the head sits above z = 0, the shank goes down
def socket_screw(d, length):
    """ISO 4762: head as high as the thread is wide, hexagon socket."""
    head = {2: 3.8, 2.5: 4.5, 3: 5.5, 4: 7.0, 5: 8.5}[d]
    key = {2: 1.5, 2.5: 2.0, 3: 2.5, 4: 3.0, 5: 4.0}[d]
    return cut(fuse(cyl(head / 2, 0, d), cyl(d / 2, -length, 0)), hexagon(key, d / 2, d + 1))


def button_screw(d, length):
    """ISO 7380: a low round head."""
    head, high, key = {3: (5.7, 1.65, 2.0), 4: (7.6, 2.2, 2.5)}[d]
    return cut(fuse(cone(head / 2, head / 3, 0, high), cyl(d / 2, -length, 0)), hexagon(key, high / 2, high + 1))


def flat_screw(d, length):
    """ISO 10642: countersunk; the length counts from the top of the head, which lies at z = 0."""
    head, key = {3: (6.0, 2.0), 4: (8.0, 2.5)}[d]
    return cut(fuse(cone(d / 2, head / 2, -(head - d) / 2, 0), cyl(d / 2, -length, -(head - d) / 2)), hexagon(key, -0.6 * d, 1))


def set_screw(d, length):
    """ISO 4026: no head, a hexagon socket in the end; it points down from z = 0."""
    return cut(cyl(d / 2, -length, 0), hexagon({3: 1.5, 4: 2.0}[d], -0.5 * length, 1))


def across(r, x0, x1, z):
    """A round bar along X, from x0 to x1 at height z."""
    return BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(x0, 0, z), gp_Dir(1, 0, 0)), r, x1 - x0).Shape()


def washer(d, outer, thick):
    return cut(cyl(outer / 2, 0, thick), cyl(d / 2 + 0.15, -1, thick + 1))


def pulley(r, bore, hub):
    """10 mm wide, a flange on both sides, the belt runs on radius r between z = 1 and z = 9. A hub of radius `hub` on top, 7 mm
    high, with the thread of an M3 set screw on the side of +X."""
    p = fuse(cyl(r, 0, 10), cyl(r + 3, 0, 1), cyl(r + 3, 9, 10), cyl(hub, 10, 17))
    return cut(p, cyl(bore / 2, -1, 18), across(1.5, 0, hub + 1, 13.5))


def belt(r1, r2, distance, thick, wide):
    """A closed belt around two wheels: radius r1 at the origin, r2 at x = distance."""
    def loop(add):
        a, b = r1 + add, r2 + add
        w = math.acos((a - b) / distance)
        P = lambda r, x, t: gp_Pnt(x + r * math.cos(t), r * math.sin(t), 0)      # noqa: E731
        big = GC_MakeArcOfCircle(P(a, 0, w), P(a, 0, math.pi), P(a, 0, -w)).Value()
        small = GC_MakeArcOfCircle(P(b, distance, -w), P(b, distance, 0), P(b, distance, w)).Value()
        m = BRepBuilderAPI_MakeWire()
        m.Add(BRepBuilderAPI_MakeEdge(big).Edge())
        m.Add(BRepBuilderAPI_MakeEdge(P(a, 0, -w), P(b, distance, -w)).Edge())
        m.Add(BRepBuilderAPI_MakeEdge(small).Edge())
        m.Add(BRepBuilderAPI_MakeEdge(P(b, distance, w), P(a, 0, w)).Edge())
        return BRepPrimAPI_MakePrism(BRepBuilderAPI_MakeFace(m.Wire()).Face(), gp_Vec(0, 0, wide)).Shape()
    return cut(loop(thick), loop(0.0))


# ====================================================================== a document of parts and assemblies
class Cad:
    """parts and assemblies with names and colours, written as one STEP file."""

    def __init__(self):
        Message.DefaultMessenger_s().ChangePrinters().Clear()             # OpenCascade tells the console about every file it writes
        self.doc = TDocStd_Document(TCollection_ExtendedString("BinXCAF"))
        XCAFApp_Application.GetApplication_s().InitDocument(self.doc)
        self.shapes = XCAFDoc_DocumentTool.ShapeTool_s(self.doc.Main())
        self.colours = XCAFDoc_DocumentTool.ColorTool_s(self.doc.Main())

    @staticmethod
    def call(label, name):
        TDataStd_Name.Set_s(label, TCollection_ExtendedString(name, True))
        return label

    def part(self, name, shape, colour=None):
        # a copy, because one shape under two names would be one part in the document
        label = self.call(self.shapes.AddShape(BRepBuilderAPI_Copy(shape).Shape(), False), name)
        if colour:
            rgb = [int(colour[i:i + 2], 16) / 255 for i in (1, 3, 5)]
            self.colours.SetColor(label, Quantity_Color(*rgb, Quantity_TOC_sRGB), XCAFDoc_ColorSurf)
        return label

    def assembly(self, name):
        return self.call(self.shapes.NewShape(), name)

    def put(self, assembly, what, place=None, name=None):
        """One use of a part or an assembly inside an assembly."""
        label = self.shapes.AddComponent(assembly, what, place or TopLoc_Location())
        if name is not None:
            self.call(label, name)
        return label

    def write(self, path):
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        self.shapes.UpdateAssemblies()
        w = STEPCAFControl_Writer()
        Interface_Static.SetIVal_s("write.surfacecurve.mode", 0)          # the curves in the surfaces' own coordinates would double the file
        w.SetColorMode(True)
        w.SetNameMode(True)
        if not w.Transfer(self.doc, STEPControl_AsIs) or w.Write(path) != IFSelect_RetDone:
            sys.exit("make_example: %s could not be written" % path)
        return path


# ====================================================================== the turntable
ALU, STEEL, DARK, BRASS, BLACK, GREEN, BLUE = "#c3c8ce", "#9aa0a6", "#4a4e54", "#c9a24a", "#26282b", "#1f7a46", "#4f78a8"
MOTOR_X, R_BIG, R_SMALL = 80.0, 19.1, 6.1


def turntable(cad):
    """All sizes in millimetres, Z up; the plate lies on z = 0 .. 8, the spindle stands at x = 0, the motor at x = 80."""
    top = cad.assembly("Turntable")

    # ---- bought and standard parts
    m3x8, m3x5 = cad.part("ISO 4762 M3x8", socket_screw(3, 8), DARK), cad.part("ISO 7380 M3x5", button_screw(3, 5), STEEL)
    m4x10, m4x12 = cad.part("ISO 4762 M4x10", socket_screw(4, 10), DARK), cad.part("ISO 4762 M4x12", socket_screw(4, 12), DARK)
    flat = cad.part("ISO 10642 M3x8", flat_screw(3, 8), STEEL)
    grub4, grub6 = cad.part("ISO 4026 M3x4", set_screw(3, 4), DARK), cad.part("ISO 4026 M3x6", set_screw(3, 6), DARK)
    disc4 = cad.part("Washer DIN 125 M4", washer(4, 9, 0.8), STEEL)
    ball = cad.part("608ZZ", cut(cyl(11, 0, 7), cyl(4, -1, 8), cut(cyl(9.2, 6.5, 8), cyl(6, 6, 9)), cut(cyl(9.2, -1, 0.5), cyl(6, -2, 1))), STEEL)
    post = cad.part("Standoff M3 x 6", cut(fuse(hexagon(5.5, 0, 6), cyl(1.5, -5, 0)), cyl(1.5, 1, 7)), BRASS)

    motor = cad.assembly("NEMA17 stepper motor")
    body = cut(box(-21.15, -21.15, -28, 21.15, 21.15, 0), *[cyl(1.5, -5, 1, x, y) for x in (-15.5, 15.5) for y in (-15.5, 15.5)])
    cad.put(motor, cad.part("Motor body", fuse(body, cyl(11, 0, 2)), BLACK))
    cad.put(motor, cad.part("Motor shaft", cut(cyl(2.5, 2, 24), across(1.5, 1.3, 4, 19.5)), STEEL))
    cad.put(motor, cad.part("Plug", box(-8, 21.15, -26, 8, 24, -19), "#e8e4d8"))

    # ---- the plate
    holes = [cyl(2, -1, 9, x, y) for x in (-24, 24) for y in (-24, 24)] + [cyl(2, -1, 9, x, y) for x in (62, 98) for y in (-38, 38)]
    holes += [cyl(1.5, 2, 9, x, y) for x in (-55, -37) for y in (-27, 27)]
    cad.put(top, cad.part("Base plate", cut(box(-62, -50, 0, 112, 50, 8), *holes), ALU))

    # ---- sub-assembly 1: motor on its bracket
    unit = cad.assembly("Motor unit")
    legs = fuse(box(-25, -30, 32, 25, 30, 36), box(-25, -30, 0, 25, -26, 36), box(-25, 26, 0, 25, 30, 36), box(-25, -45, 0, 25, -26, 4), box(-25, 26, 0, 25, 45, 4))
    legs = cut(legs, cyl(11.2, 30, 38), *[cyl(1.7, 30, 38, x, y) for x in (-15.5, 15.5) for y in (-15.5, 15.5)],
               *[cyl(2.2, -1, 5, x, y) for x in (-18, 18) for y in (-38, 38)])
    cad.put(unit, cad.part("Motor bracket", legs, BLUE))
    cad.put(unit, motor, at(z=32))
    for x in (-15.5, 15.5):
        for y in (-15.5, 15.5):
            cad.put(unit, m3x8, at(x, y, 36))
    cad.put(unit, cad.part("GT2 pulley 20T", pulley(R_SMALL, 5, 6.0), ALU), at(z=38))
    cad.put(unit, grub4, at(5.4, 0, 51.5, turn_y=90))
    cad.put(top, unit, at(MOTOR_X, 0, 8))

    # ---- sub-assembly 2: spindle on two bearings
    head = cad.assembly("Turntable head")
    block = fuse(box(-30, -30, 0, 30, 30, 6), cyl(18, 6, 36))
    block = cut(block, cyl(9, -1, 37), cyl(11, -1, 8), cyl(11, 29, 37), *[cyl(2.2, -1, 7, x, y) for x in (-24, 24) for y in (-24, 24)])
    cad.put(head, cad.part("Bearing block", block, BLUE))
    cad.put(head, ball, at(z=1))
    cad.put(head, ball, at(z=29))
    cad.put(head, cad.part("Spindle", cut(fuse(cyl(4, 1, 68), cyl(6, 36, 38)), across(1.5, 3, 5, 51.5), across(1.5, 3, 5, 60)), STEEL))
    cad.put(head, cad.part("GT2 pulley 60T", pulley(R_BIG, 8, 9.0), ALU), at(z=38))
    cad.put(head, grub6, at(9, 0, 51.5, turn_y=90))
    cad.put(top, head, at(z=8))

    # ---- sub-assembly 3: the table on its hub
    disc = cad.assembly("Table")
    ring = [(12 * math.cos(w), 12 * math.sin(w)) for w in (math.pi / 4, 3 * math.pi / 4, 5 * math.pi / 4, 7 * math.pi / 4)]
    hub = cut(fuse(cyl(9, 0, 9), cyl(18, 8, 12)), cyl(4, -1, 13), across(1.5, 0, 10, 4), *[cyl(1.5, 7, 13, x, y) for x, y in ring])
    cad.put(disc, cad.part("Table hub", hub, BLUE), at(z=56))
    plate = cut(cyl(50, 0, 5), *[cut_for_flat(x, y, 5) for x, y in ring])
    cad.put(disc, cad.part("Table plate", plate, ALU), at(z=68))
    for x, y in ring:
        cad.put(disc, flat, at(x, y, 73))
    cad.put(top, disc, at(z=8))
    cad.put(top, grub6, at(9, 0, 68, turn_y=90))

    # ---- screws that hold the first two on the plate, and the belt
    for x in (62, 98):
        for y in (-38, 38):
            cad.put(top, disc4, at(x, y, 12))
            cad.put(top, m4x10, at(x, y, 12.8))
    for x in (-24, 24):
        for y in (-24, 24):
            cad.put(top, m4x12, at(x, y, 14))
    cad.put(top, cad.part("GT2 belt 6 mm", belt(R_BIG, R_SMALL, MOTOR_X, 1.4, 6), BLACK), at(z=48))

    # ---- the board on its standoffs
    cad.put(top, board(cad, "Controller board"), at(-46, 0, 14))
    for x in (-55, -37):
        for y in (-27, 27):
            cad.put(top, post, at(x, y, 8))
            cad.put(top, m3x5, at(x, y, 15.6))
    return top


def cut_for_flat(x, y, thick):
    """The hole of a countersunk M3 screw through a plate of this thickness."""
    k = gp_Trsf()
    k.SetTranslation(gp_Vec(x, y, thick))
    return fuse(cyl(1.7, -1, thick + 1, x, y), cone(1.5, 3.1, -1.5, 0.1).Moved(TopLoc_Location(k)))


def board(cad, name):
    """24 x 60 mm, its parts named the way an electronics CAD names them; the underside of the plate lies on z = 0."""
    b = cad.assembly(name)
    plate = cut(box(-12, -30, 0, 12, 30, 1.6), *[cyl(1.6, -1, 3, x, y) for x in (-9, 9) for y in (-27, 27)])
    cad.put(b, cad.part("Controller_PCB", plate, GREEN))
    r = cad.part("R_0603_1608Metric", box(-0.8, -0.4, 0, 0.8, 0.4, 0.45), "#2b2b2b")
    c = cad.part("C_0805_2012Metric", box(-1, -0.62, 0, 1, 0.62, 1.0), "#b9a077")
    for k in range(4):
        cad.put(b, r, at(-7, -14 + 3 * k, 1.6))
    for k in range(3):
        cad.put(b, c, at(7, -14 + 4 * k, 1.6))
    cad.put(b, cad.part("LQFP-32_7x7mm_P0.8mm", box(-3.5, -3.5, 0, 3.5, 3.5, 1.4), "#1d1d1f"), at(0, -8, 1.6))
    cad.put(b, cad.part("SOIC-8_3.9x4.9mm_P1.27mm", box(-1.95, -2.45, 0, 1.95, 2.45, 1.5), "#1d1d1f"), at(0, 6, 1.6))
    cad.put(b, cad.part("PinHeader_1x04_P2.54mm_Vertical", box(-5.08, -1.27, 0, 5.08, 1.27, 8), "#26282b"), at(0, 15, 1.6))
    cad.put(b, cad.part("USB_C_Receptacle", box(-4.5, -3.6, 0, 4.5, 3.6, 3.2), STEEL), at(0, -26, 1.6))
    return b


if __name__ == "__main__":
    if len(sys.argv) > 2 or sys.argv[1:2] and sys.argv[1].startswith("-"):
        print(__doc__)
        sys.exit(0 if sys.argv[1] in ("-h", "--help") else 2)
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "turntable.step")
    cad = Cad()
    turntable(cad)
    cad.write(out)
    print("wrote %s (%.1f MB)" % (out, os.path.getsize(out) / 1e6))
