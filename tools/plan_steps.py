"""Propose assembly steps for a model built by build_model.py.

"The owner" in this file is the person the manual belongs to: whoever reviews the steps and writes the rules.

Reads  <work>/model/parts.json and model.glb
       <work>/steps.json            if it exists: approved steps and the owner's edits are kept (see RE-PLANNING)
       <work>/review/answers.json   the owner's answers to the questions; written by the player, never by this tool
       <work>/review/rules.json     the owner's rules, written by hand (see RULES)
Writes <work>/steps.json         the steps contract (version 1) the player reads, plus "names" (CAD file -> name, kind)
                                 and "questions": "review/questions.json", "answers": "review/answers.json".
                                 A chapter that builds something a later step mounts as one piece (a bench build, a
                                 pre-assembly, a part prepared with its inserts) carries "result": what that thing is
                                 called, a short noun phrase without article ("slide", "table assembly").
                                 From the owner's rules (see MODULES) also: a step with "parts": [] (an action; it may
                                 carry "show": chapter ids whose finished work is shown for this step only, and "places":
                                 where each stands for this step, when a rule puts them in a row), a step
                                 "Start with the <module>" that lists a module built by an earlier chapter, and a
                                 chapter with "optional": the condition under which it is built
       <work>/plan_report.json   what was decided, what was checked, what failed, what is doubtful, and what became
                                 of every rule, answer and edit ("rules", "answers", "answers_without_question", "edits_lost").
                                 Its last field "run" holds what differs from run to run (seconds, cache counts, the
                                 history copy): two runs on the same input write the same file apart from "run"
       <work>/review/questions.json   version 2: every decision only the owner can make, with a stable id, a priority,
                                 options, the steps that show it, and its state (open / applied / not applied + why);
                                 an answered question whose answer changed the serious doubts also carries "effect"
                                 (see ANSWERS)
       <work>/history/           steps.<YYYYMMDD-HHMMSS>.json: the steps file as it was before each overwrite (newest 20),
                                 and as-planned.json: the last plan exactly as written, to tell later what the owner changed
       <work>/plan_cache.json    geometry results (contacts, screw stacks, collision table, depths), reused when the model is unchanged

usage: python plan_steps.py <work_dir> [--fresh] [--no-cache] [--baseline <steps file> | --baseline none] [--accept-lost-chapters]
       python plan_steps.py <work_dir> --as-it-stands       plans nothing: measures the saved steps in the order they are in (see AS IT STANDS)
exit code 0: written. 2: NOTHING was written, and the message says why (see RE-PLANNING); also when rules.json or answers.json
cannot be read as JSON: the message names the file, the line and the column.

How the order is decided (short version; plan_report.json repeats it with the numbers):
  ORDER comes from the designer's structure and workshop habits, GEOMETRY only vetoes and picks directions.
  1. Chapters = the designer's folders, walked outward from the chapter holding the fixed part along the
     mate graph between chapters. A designer sub-assembly that can travel to the rest as one rigid body is
     built on the bench in its own chapter (context []) and mounted by the first step of the next chapter.
     Whatever starts on an empty table starts with its main body: the fixed part where the chapter holds it,
     else the largest structural part (not a cover, not hardware); a bench build starts the same way.
     Two things keep a bench build from closing in what is not in it. Units of the group that would close in
     a part that comes later and touches the group (its ways in would all be blocked, over its own length or
     further out) are left out of the bench build and fitted after that part (plan_report.json, bench_decisions:
     "left_out_because_it_would_close_in_later_parts"). Parts already there that the arriving group would shut in
     are fitted as the first steps of the mount chapter, directly before the mount, where the parts they touch are.
  2. Inside a chapter parts are taken in this preference: bearings, structure, mechanics (shafts, pulleys,
     motors), belts, boards, covers; ties by the designer's feature-tree order. A part is only taken when it
     (a) touches something already there, (b) has a free straight path in, (c) does not trap a part or a
     screw that still has to come (then the trapped one is pulled in first: the board before its cover).
     For (a) a bearing goes into its own housing (the structural parts of its own chapter that it touches)
     and not onto the neighbour it also touches: while its housing has still to come it waits for it.
     For (c) a neighbour of the arriving part is trapped when every way that is free for it now, all the
     way out to where it starts, is blocked by the arriving part, near or far (the plate that clamps a
     bearing waits for the bearing). A bearing is never "trapped" by its own housing.
     A sandwich held by one set of screws (motor, spacer, lid) is finished in one go.
     Equal parts that go on the same way, each held by single screws of its own (standoffs, spacers, feet), are one step and
     their screws are one step, as long as nothing else has to happen in between.
  3. Screws: the clamp stack of each screw is what surrounds its shank and what sits under its head. Screws
     of one size, direction, seat and anchor are one step, placed as soon as the whole stack is in. They are
     not collision-planned: they travel along their own axis, head last, and spin.
     A nut or a washer whose axis is a screw's goes on in the step of that screw ("... with 4 M3 washers under the heads and
     4 M3 nuts at the other end"). A nut that sits in a pocket of a part goes in before that pocket is closed, like an insert.
     A washer clamped between two parts is a part of its own; equal ones that go on one after the other are one step.
  4. The judge for "free path": the part, shrunk by 0.15 mm, is moved along the direction in small steps
     over its own length plus 2 mm. A present part blocks it when the two share more volume than they do
     in the assembled pose AND some of that lies outside the moving part's own rest volume (manifold3d
     booleans). Mates, press fits and threads modelled as interference pass.
  5. Belts are drawn as rigid rings and cannot slide on like a part: they appear once the pulleys they run
     round are in. Each belt is then tried as a rigid ring along its pulley axis, both ways, over its own
     width plus the clearance, against everything that is there except the pulleys it wraps. A belt that is
     closed in both ways is planned again, laid in loosely before the part or sub-assembly that closes it in
     (an assumption, flagged and asked). When no earlier step is free either it stays and is flagged CLOSED IN.
     Heat-set inserts follow their host.
  6. Pre-assembly: where the screws that join two parts could not be reached once the first of them is in
     place (or a part has no way in at all then), those parts are built in a chapter of their own
     ("<chapter>-sub<n>", context []) and mounted as one rigid body in the middle of the chapter.
     A part that later parts are built on is tied down first (the shaft that bolts a housing to its bearings).
     A part that touches what is there only through bearings that sit in it (a housing that runs on the
     neighbour's shaft) is pre-assembled with those bearings and carried there with them, also when the
     mount then has no free way (it is flagged; the bearings alone would hang on nothing).
     A designer sub-assembly that cannot travel as a whole leaves behind the units that hit something.
     The chapter is titled after its largest part ("Pre-assemble the table"), what it builds is called
     "<that part> assembly" (the chapter's "result"), and the mount step lists the members in its text.
  7. Second pass: a part (or a screw) that ended up without a way in only because a board or a cover went on
     before it is planned once more with that order learnt, also across chapters and bench builds. For screws
     the cover waits for the screws themselves, not only for the parts they hold.

  8. The least blocked way in: in the final order every sliding entry of parts whose way in cuts into something
     is measured again along every candidate direction (mate axes, own axes, mate faces, up, down). A direction
     that is free all the way replaces the planned one and no flag is written. When none is free, the direction
     with the smallest measured cut is shown if it cuts at least 0.5 mm less than the planned one, and the flag
     says what was measured: that the way shown is the least blocked and how deep the others cut at least.
     (While ordering, a blocked part gets the direction with the fewest parts in the way, whatever the depth.)
     Screws keep their own axis. plan_report.json lists every measured direction under checks.path.directions.
  9. Views: 60 candidate views per step. The arriving parts are looked at where they START (what the printed
     picture and the first frame show), half way and in place. A view that hides the start loses to the best one
     that shows it (at least half of the sample points there, a quarter half way), unless that one shows clearly
     less of the parts in place; the previous view of the chapter is kept while it shows the parts nearly as well.
     Minor "camera:" flags say when the parts start behind what is already there in the view shown (the player
     draws what hides them see-through), and when no tried view shows them in place.

NAMES. A part is called by the readable form of its CAD file name, a screw by its size ("M3x8" with the times
  sign). Two CAD files with different geometry never share a name: two screw files of one size are told apart
  by what was measured, in this order: head type ("M3x8 low-head"), head height, head diameter, drawn length,
  drawn diameter; two parts by their chapter ("Part1 of the slide"), else by their longest side; the CAD file
  name is added only when nothing measured differs. plan_report.json lists them under "names_told_apart".
  A "name" rule of the owner always wins, and a part that has one in rules.json is not asked about any more.
  Names a program gave by itself ("Part7", "Body12", "SOLID-3") are shown with "(unnamed in the CAD)" and asked for: one
  question per part, or one for all of them when there are more than MAX_NAMES. The texts say "SolidWorks" only when the
  model came from there, else "the CAD" (parts.json, "source").

FLAGS. Four kinds are serious, at most one per step and kind, written with the names the steps use:
  "BLOCKED:"       no free straight way in in the final order, along any candidate direction (see 8). The depth
                   of the cut is measured (how far a point of the moving part gets inside the other, and the
                   other inside it, over the whole way); cuts under 0.6 mm are a graze or a hole drawn at nominal
                   size and are dropped (the report lists them under checks.path.grazes_dropped); up to 1.2 mm
                   the text says it can be a press fit.
  "CANNOT REACH:"  the same for screws along their own axis.
  "CLOSED IN:"     a belt that, as a rigid ring, has no way along its pulley axis at its step.
  "NOT HELD:"      a mounted sub-assembly that no screw of the CAD joins to anything outside it, or a part of a
                   sub-assembly that gets its screws only after the sub-assembly has been carried to its place.
                   Parts the CAD never fastens (a bearing in its seat) are not reported.
  Everything else is minor ("order doubt:", "fastener:", "camera:", "assumption:", ...).

RULES: <work>/review/rules.json
  { "version": 1, "rules": [ { "rule": "<kind>", ... , "why": "free text, kept for the reader" } ] }
  "by": "<who or what says it>" in a rule, or once beside "version" for every rule that has none of its own: the notes it
  writes then carry that source and are not confirmed ("by": "assembly guide, step 4"). Without it they are the owner's word.
  A part is named by its unit id ("Back_plate-1": that one instance) or by its CAD file name ("Back_plate":
  every instance of the file). A sub-assembly is named by its id in parts.json or by its chapter name.
  Every rule ends in plan_report.json under "rules" as "applied" or "not applied" with the reason; a rule the
  planner does not know or cannot follow is reported there and printed, never ignored. So is a field that its kind does not
  have ("warnings" for "warning"): the rest of the rule is followed, but a "cable" rule with one is not applied, and neither is
  a rule with one inside "pictures", "links", "closeup" or "held off". "why" and fields that start with "_" or "//" are yours,
  for remarks. The kinds:
    {"rule": "before", "first": "<part>", "then": "<part>"}          the first goes on before the second; either can be a screw
    {"rule": "name", "file": "<CAD file>" | "unit": "<unit id>", "name": "what the manual calls it"}
    {"rule": "chapter order", "order": ["Base", "Column", ...]}      chapters not named keep their place
    {"rule": "screw", "file": "<screw file>", "thread": 3, "length": 12, "head": "button head", "tool": "hex-2"}
                                                                     any of the four; or "as": "measured" | "named"
    {"rule": "screw heads", "head": "button head"}                   for every screw whose head was only guessed
    {"rule": "thread as drawn", "named": 4}   {"rule": "thread as named", "named": 4}
                                                                     screws named M4 but drawn thinner: which is right
    {"rule": "tools", "show": false}                                 no tools in any step
    {"rule": "build", "group": "<sub-assembly>", "where": "bench" | "in place", "name": "what the manual calls it (optional)"}
    {"rule": "build", "unit": "<part>", "where": "in place"}         left out of the bench build, fitted after the mount
    {"rule": "pre-assembly", "part": "<one of its parts>", "allow": false}   these parts go on one by one
    {"rule": "overlap meant", "part": "<part>", "why": "..."}        its BLOCKED flag goes, an info note stays
    {"rule": "accept", "part": "<part>", "flag": "BLOCKED" | "CANNOT REACH" | "CLOSED IN" | "NOT HELD", "why": "..."}
                                                                     the step is right as it is: the flag goes, the step gets
                                                                     one note of the owner ("<why>. What the planner measured:
                                                                     ..."), written once however often the plan is made, and
                                                                     the doubt is not asked in questions.json any more;
                                                                     with "show": false the step gets no note (what was
                                                                     measured is in plan_report.json only)
    {"rule": "step", "part": "<part>" | "units": [...], "title": "...", "text": "...", "tools": [...], "note": "...",
     "warning": "...", "pictures": [{"file": "pictures/<name>.jpg", "text": "what it shows"}, ...],
     "links": [{"url": "https://...", "text": "what opens"}, ...],
     "cables": ["<id of a cable rule>", ...],
     "from": [x, y, z], "away": 40, "path": [[x, y, z], ...], "view": [x, y, z],
     "held off": {"units": [...], "by": [x, y, z]},
     "look_at": "<part>" | [parts],
     "turn": false | "<one sentence>",
     "closeup": false | true | {"units": ["<part>", ...]}}           any of these; "warning": a note that stands out;
                                                                     "pictures": your own photos and drawings (png, jpg, webp),
                                                                     from the folder "pictures" of the work folder, in the order
                                                                     given; "links": web pages the reader can open from the
                                                                     step, in the order given; "from": the side the parts come from, in
                                                                     CAD axes ([1, 0, 0]: from +x). It is shown also when it
                                                                     is not free, with the usual flag; screws keep their axis;
                                                                     "away", with "from": how far out it starts, in mm, for
                                                                     a part that starts inside another one;
                                                                     "path", instead of "from": a way in with corners. The
                                                                     points it goes through, start first, each as an offset
                                                                     in mm from its place, CAD axes: [[0, 70, -2], [0, 0, -2]]
                                                                     comes down 2 mm beside its place, then moves over.
                                                                     Every stretch is measured like a straight way in;
                                                                     "held off", with "from": these units of the step come in
                                                                     together with the others, but held this much (mm, CAD axes)
                                                                     beside their place, and settle when the others are home: a
                                                                     shaft that is lifted until it is over its hole;
                                                                     "view": the side the reader looks from, in CAD axes;
                                                                     "look_at", with "view": the parts the picture frames, for
                                                                     a step that would show the whole machine from far away;
                                                                     "turn": what the page says about turning the assembly
                                                                     over at this step, in your words; false: nothing. Without
                                                                     it the page says it where the side a step is seen from
                                                                     changes between above and below;
                                                                     "closeup": the small round picture that shows tiny parts
                                                                     enlarged: false: none here; true: one here, also when the
                                                                     page would not draw it; with "units": one of these parts
    {"rule": "belt", "part": "<belt>", "when": "after pulleys" | "with motor" | "before driven pulley" | "before housing"}
    {"rule": "inserts", "where": "with part" | "preparation" | "fitted"}
    {"rule": "no lesson", "then": "<cover or board>"}                do not put other parts before it (undoes pass 7)
    {"rule": "sides", "split": true}                                 screws of one cover from several sides: a step per side
    {"rule": "module", "name": "Drive motor", "base": "<unit id>" | "<name of the module it continues>",
     "units": [unit ids, without the base], "when": "first", "title": "Prepare the drive motor",
     "holds": ["<name of another module>", ...]}                     see MODULES
    {"rule": "action", "title": "...", "text": "...", "tools": [...], "when": "first", "show": [module names]}
    {"rule": "action", "title": "...", "text": "...", "after": "<part>"}                            a step without parts;
                                                                     with "mounted": true it stands after the last step that
                                                                     carries the part (the finished tool goes on the machine).
                                                                     Both also take "note", "warning", "pictures", "links",
                                                                     "cables", "view", "look_at", "turn" and "closeup", as
                                                                     "step" does
                                                                     "arrange": "row", with "show" and "view": what "show" names
                                                                     stands side by side in the picture, all turned one way
    {"rule": "cable", "id": "j5-to-j4-power", "name": "Power cable, 20 cm", "on": "<unit id>", "points": [[x, y, z], ...],
     "d": 4, "colour": "#d0342c", "label": "to J4", "label at": 1, "continues": "<id>", "instead of": "<id>"}
                                                                     a cable to draw: "points" is its way in mm, CAD axes, from the
                                                                     part it starts at ("on"); it is in the picture wherever that
                                                                     part is, and moves with it. A step lays it with
                                                                     "cables": ["<id>", ...] in its "step" or "action" rule: there
                                                                     it grows along its way, or comes in with the part it starts at
                                                                     when that part slides in in the same step, with "label" beside
                                                                     the point "label at" (0 its start, 1 its end). "continues":
                                                                     this piece leads that one on (no new part); "instead of": that
                                                                     piece goes away (a loose end that now lies in its channel).
                                                                     "new part": true counts such a piece all the same (an extension
                                                                     that is plugged on). "held": true: the end away from the part
                                                                     stays in its place while the part comes in, and what leads the
                                                                     cable on there is in the picture from the start. "pair":
                                                                     "#d8232f" draws two wires side by side, each "d" thick, the
                                                                     first in "colour" and the second in this one; "twist": 12
                                                                     winds them around each other once in that many mm.
                                                                     "plug at start" and "plug at end": [width, thickness, length]
                                                                     in mm draw a housing at that end of the way, its length back
                                                                     along the cable, in "plug colour" (else off-white). "side at
                                                                     start" and "side at end": [x, y, z] say on which side of the
                                                                     cable the first wire of a pair lies at that end, and along
                                                                     which the width of a plug runs. The way is
                                                                     taken as it is said: whether it is free is not checked
    {"rule": "cover", "links": [{"url": "https://...", "text": "..."}, ...], "tips": ["one sentence", ...], "view": [x, y, z],
     "note": "one or two sentences"}                                 the first page of the manual: web pages for the whole project
                                                                     (parts list, print files), and tips of this manual. "view":
                                                                     the side the finished machine is seen from in the picture
                                                                     of that page, in CAD axes (else the usual side). "note": a
                                                                     notice at the top of that page, for example that the manual
                                                                     is a first version
    {"rule": "last", "part": "<part>"}                               it goes on as late as its chapter allows
    {"rule": "optional", "units": [unit ids], "after": "<chapter>", "title": "...", "condition": "one sentence",
     "instead of": "<title of a chapter rule>"}                      "instead of": only when its parts take the place of
                                                                     that chapter's parts
    {"rule": "chapter", "units": [unit ids], "after": "<chapter>", "title": "..."}
                                                                     a chapter of its own that everybody builds
    {"rule": "start", "part": "<part>"}                              the build starts with this part (and with its chapter)
    {"rule": "motors", "calibrate": true | false}                    every motor that carries its own driver board is put together with
                                                                     it on the bench: a "module" per motor; with "calibrate" they are
                                                                     all built first, followed by the action "Calibrate the motors"
    {"rule": "covers last"}                                          a "last" for every cover and sleeve (by their names)
    {"rule": "temporary", "units": [unit ids or a CAD file], "on": "<part>", "out": "<title of a step>",
     "from": [x, y, z], "in": "<title of a step>", "away": 40, "spin": true, "name": "..."}
                                                                     parts that are put in and taken out again later: screws
                                                                     that hold a board only until its cover goes on, a transport
                                                                     lock, a jig. See TEMPORARY PARTS
  A "step" rule that names a CAD file with several instances ("part": "<file>") reaches every step that places one of them.

TEMPORARY PARTS ("temporary" rules). They are no part of the finished machine, so the plan is made without them: they are
  no obstacle, hold nothing and are not checked (set_aside_temporary). When the steps are written they are put in
  (put_in_temporary): an entry of their own at the end of the step where they go in, which is the step that places "on", the
  part they sit on, or the step titled "in"; their ids in every entry that moves "on" until they come out; and an entry
  marked "out": true at the end of the step titled "out". "from" is the side they come from and leave to (CAD axes), "away"
  how far out, in mm (else their length that way plus 12); "spin" turns them like screws (else: when they are fasteners);
  "name" is what the parts list calls them (else the size read from a screw's file name, or the file name). The texts of
  the two steps are the owner's, in their "step" or "action" rules. The steps file read back is compared without them, so
  an edit by hand of these entries is not kept: change the rule.

MODULES, ACTIONS, PARTS THAT GO ON LAST, OPTIONAL CHAPTERS (the owner's way of building, all from rules.json):
  - "module": a sub-assembly the owner defines. Its units are built in a chapter of their own on an empty bench, starting
    with the base ("Start with ..."), in the order the normal logic finds (free ways in, screw stacks); the chapter's
    "result" is the module's name and its title is "title" (default "Prepare the <name>"). A module whose "base" is the
    name of another module continues that one: its chapter starts with a step that lists the other module's units
    ("Start with the drive motor", a move in the sense of the steps file) and has that module's chapter in its
    context; only one module can continue another. "units" lists what is added, screws included, without the base.
    A module can also hold other modules: "holds" names them. Each is finished in a chapter of its own first and then
    arrives in this module's chapter as one piece (two finished carriages that slide onto one rail: base the rail, "holds"
    the two carriages). A module goes into one other module only, by "base" or by "holds". With "holds" the list "units" may be
    left out.
    With "when": "first" the chapter stands in the PREPARATION PHASE before the first ordinary chapter; without it,
    directly before the chapter that mounts the module. The preparation phase follows the order of the rules in the file
    (modules with "when": "first" and actions with "when": "first"), so the owner sets it by ordering the rules.
    Mounting: the outermost module of a chain (the motor is inside "motor with gearbox") arrives as ONE rigid body, by one
    step "Mount the <name>", in the chapter and at the place where the first of its parts would have gone: when the
    normal order comes to a part of the module that has something to rest on, the way in is judged for the whole body
    (mate axes to the outside, the axes of its largest part and of its base, up), what the body would shut in is pulled
    in first, the screws that fix it follow as soon as their stack is complete and are checked for reach, and the usual
    flags are written when something is in the way or nothing holds it. A module is never torn apart: the planner's own
    pre-assembly and bench logic take it whole or not at all (a bench build that holds one of its parts holds all of
    them, and the module is mounted inside that bench chapter), and a pre-assembly that would only repeat a module is not
    made. A "before" rule or an answer that names a unit inside a module means the module's mount step when the other
    part is outside it. A lesson of pass 7 that would make a board or a cover inside a module wait for a part outside it
    is not used (plan_report.json, lessons, says so). The mounting chapter's context holds every chapter that built or
    moved units of the module, also where modules nest (a module mounted in a bench build that is mounted later).
    Not applied, with the reason, and the plan stays as it was: an unknown unit or base, a name used twice, a unit in
    two modules, modules that continue each other in a circle or two that continue the same one, a belt, a screw whose
    stack reaches outside the module, units that do not touch the rest (they cannot be moved as one body); a module
    that continues one that is not applied is not applied either.
  - "action": a step without parts ("parts": []): calibrate, check, grease. With "when": "first" it is a chapter of its
    own in the preparation phase, and "show" (names of modules) becomes the step's "show": the chapters whose finished
    work the readers show for this step. With "after": "<part>" it stands directly after the step that places that
    part (the last of them when the name fits several), in that step's chapter. Title, text and tools are the rule's.
  - "last": the part goes on as late as its chapter allows: it is held back until nothing else of the chapter can go on
    without it. After it come only its own screws, parts that cannot go on without it, and the covers and boards that
    sit on it: those that touch it or are drawn with up to 1 mm clearance to it (the lid at the end of a sleeve). When
    its way in is not free at that place the usual flag is written; the planner does not move it forward to avoid the flag.
    Not applied to a unit inside a module or an optional chapter.
  - "optional" (a cover plate for a machine without the tool): the units are taken out of the normal build and built in a
    chapter of their own directly after the chapter named, against what is there at that moment, with the usual checks.
    The chapter carries "optional": the condition. No later chapter has it in its context and no later step is checked
    against its units (screws of later steps do not wait for them either, and a screw of the normal build that is drawn
    through an optional part too is grouped and named by the other parts it passes through).
    A piece that is finished on the bench and then mounted: a "module" rule whose units all lie in the optional chapter
    (the whole chain when modules continue each other; not with "when": "first"). The module is built in its own bench
    chapter directly before the optional chapter and mounted there by one step; BOTH chapters carry "optional" with the
    same condition, so readers can skip both. An optional chapter that holds a module only partly, or one that is to be
    built first, is not applied and says what to change.
    Parts drawn in the same place: an optional piece often sits where a part of a later chapter is drawn (the flange
    where the tool goes: one or the other is built). A screw of the optional chapter that is drawn through such a
    later part too (it shares more than 1 mm3 with a solid part of the optional chapter) is grouped and named by the
    parts of its own chapter. A later part that merely lies on the screw's way without sharing the place stays in its
    stack, and the screw's step says so.
    For the rest of the manual the optional parts are not there: what tells its steps apart ("the only one of its name",
    "(1 of 2)", "onto the ...") is worked out without them, so adding an optional chapter changes no title outside it,
    and the question about the chapter order shows the chapters of the normal build only.
  - "chapter" (a cover plate that every machine gets, at the place where the owner fits it): the units are taken out of
    the normal build and built in a chapter of their own directly after the chapter named, exactly as an optional
    chapter is, with a module inside it built on the bench directly before. But everybody builds it: the chapter carries
    no "optional", its parts stay, the chapters after it show them and their steps are checked against them.
  - "instead of", in an "optional" rule: the title of a "chapter" rule. The optional parts take the place of that
    chapter's parts (a tool where the cover plate sits: who wants the tool takes the plate off). While the optional
    chapter is built those parts are not there: its steps are not checked against them, and its context leaves out
    the chapters that built and mounted them. The chapter carries "instead of": those chapter ids; readers leave its
    parts out of the picture of the finished machine, which shows the normal build. Not applied when no "chapter" rule
    has that title, or when that chapter comes later in the manual (the optional chapter is then built with everything
    in place, and the rule says so).

FIRST PLAN. While rules.json holds nothing about how the thing is built (no file, or only names, screws, tools, texts and settled doubts:
  NOT_THE_ORDER) the questions also ask the general things that decide a manual, each only where the model has what it is
  about, at most four of them. Unanswered they change nothing. What an answer does:
    start:first        (one chapter) with which part the build starts         -> rule "start"; the text may be a sentence that names it
    chapters:order     (several) the text may also be one chapter name, "start there", or "the other way round"
    groups:bench       (many parts, no sub-assembly in the CAD) what is built on the bench: read by a person, and the question says so
    motors:prepare     (motors with their own board) as shown, on the bench, or all first and then calibrated    -> rule "motors"
    covers:last        (a cover or sleeve goes on early) as shown, or last    -> rule "covers last"
    calibrate:between  (a motor or a board, and motors:prepare is not asked) what is done and after which part   -> rule "action"

ANSWERS: <work>/review/answers.json is read and never written. An answer becomes one of the rules
  above (rules_from_answer); the question then comes back with state "applied", or "not applied" and a reason
  the owner can act on. An answer that cannot be followed leaves the plan as it was. Answers to questions the
  planner does not ask are listed in plan_report.json under "answers_without_question". Free text is not
  understood, except chapter names in the answer about the chapter order, the new name of a part (or several, one per line,
  "Body3: base plate"), and the name of a part in the answers about the start and about what is done in between.
  A belt question keeps its four options in their places (an answer is read by its position), but an option the
  CAD or the plan rules out for that belt (no motor with mounting screws on it, no separate driven pulley, the
  screws that would have to wait for the belt go in in an earlier chapter, nothing closes it in) says so in its
  text, "(not possible for this belt: <why>)", instead of coming back "not applied" after the owner picked it.
  What an answer did to the serious doubts: the plan always follows the answer, but when an applied answer changed
  the number or the set of serious doubts its question carries
      "effect": { "serious_before": n, "serious_after": m, "added": [ {"step": id, "flag": text} ], "removed": [ same ] }
  (before = the same plan without this one answer), "state_note" says it in plain words, plan_report.json lists
  it under answers.effects and answers.make_the_plan_worse, and for every answer with more doubts after than
  before a line "ANSWER MAKES THE PLAN WORSE: ..." is printed. An answer that accepts a flag is read from the plan
  itself. Answers that can change the order or the grouping (bench or in place, pre-assembly, belts, inserts,
  chapter order, order of two parts, sides) are judged by planning again without them: once without all of them,
  and only when that changes the doubts once more without each (at most 8; the cameras are not chosen again).

RE-PLANNING (what survives a new run; --fresh ignores the saved file):
  - A step with status "approved" keeps its content, its chapter and its place: directly after the step it
    followed in the saved file, or after the nearest earlier one that still exists, else first in its chapter.
    Steps may have been moved, also into another chapter. The planner plans as if approved steps did not exist,
    then takes out of its own steps what the approved ones do and puts them in; the checks show where the
    two disagree (plan_report.json, checks.approved_steps_failing; a doubt the step did not carry when it
    was approved is also printed as "APPROVED STEP, NEW DOUBT").
  - An approved step that mounts a sub-assembly keeps the chapters that build it, and gets no twin: it takes the
    place of the one planned step that moves the units nearest to its own. Other steps that list some of the same
    units (the "Start with ..." step of a module that continues another) stay.
  - A chapter named in a step's "show" that the plan no longer has (its module rule was taken out) is dropped from
    that list, also in an approved step, and reported as a lost edit; the rest of the step is kept.
  - In steps that are not approved, the fields listed in "edited" (title, text, camera, notes, tools) and
    confirmed notes are copied to the new step with exactly the same units; their place is not kept. Fields
    that differ from history/as-planned.json (or --baseline) count as edited even without the mark.
  - A steps.json without history/as-planned.json beside it (made before this existed, copied in, written by hand)
    is not re-planned blindly: nothing is written until --baseline names the untouched proposal it was reviewed
    from, or "--baseline none" accepts that edits without the mark and moved steps cannot be seen.
  - "title" (the name of the manual), "logo" and "look" of the saved file are kept as they are.
  - Every edit that cannot be kept is printed and listed in plan_report.json under "edits_lost" with the reason.
  - Nothing is written, and the exit code is 2, when the saved file cannot be read, when units would be missing
    or placed twice, or when a chapter of the saved file would lose all its steps for a reason other than the
    owner's own rules, answers or approved steps (--accept-lost-chapters writes anyway). Whether it is the owner's
    doing is found by planning once more with the rules and answers the saved file was planned with (plan_report.json
    lists them under "rules"): a chapter that the planner still makes then, from the same parts, went because an
    answer was given or taken back or a rule was added, changed or removed; the plan is written and a line
    "chapter ... is gone because the owner's rules or answers changed ..." says so. With the same rules and answers
    as before, a chapter that goes is the doing of a changed model or planner, and that is refused.
  - Before steps.json is overwritten the old file is copied to history/ (see above).
  - Chapters of the saved file that go because the owner added "module" rules (a pre-assembly the planner made of the
    same parts) are the owner's own doing in the sense above: the re-plan needs no --accept-lost-chapters.
  - A step without parts (an action) is recognised in the saved file by its chapter: an approved one is kept and gets no
    twin, edits of one that is not approved are carried over.
  Changed by hand (the review view and tools/edit_steps.mjs set these marks; a file without them is planned as before):
  - A step with "pinned": true (moved by hand, or its parts were: merged, split, parts taken in or out, another way in) is
    kept like an approved one: its parts, its words, its view, its way in, its chapter and its place. It does not count as
    approved, so what the planner measures about it is written into it: the serious flags, the CHECK flags and the order
    doubts are taken out and written anew. When another direction is free, the flag says so; the way in stays.
  - A step with "added": true (a step without parts made by hand) is kept at its place and never taken for the action
    step a rule makes. "taken_out" at the top of the file lists action steps of a rule that the owner took out by hand
    (chapter and title): the plan leaves them out, as long as the rule makes them.
  - A step changed by hand whose chapter the new plan does not have goes to the chapter that has its parts now; that is
    reported as a lost edit. (An approved step keeps its chapter: the chapter comes back for it.)
  - A chapter with "pinned": true stays directly after the chapter it follows in the saved file (or the nearest earlier
    one that still exists), when what it mounts is built by then; else it goes where the plan puts it and that is
    reported as a lost edit. A chapter with "edited": ["title"] keeps its title.
  - Whatever was moved, a step that mounts what a chapter builds lists exactly what that chapter holds, and a chapter's
    "context" follows the order of the chapters (the player does the same after every edit, player/src/edit.js).

AS IT STANDS (--as-it-stands): the check after edits by hand, without planning anew. The saved steps keep their order,
  their parts, their words, their views and their ways in. Every way in, what each step rests on, the screw stacks, what
  holds each part and the order doubts are measured in the order as it stands, and only the flags in steps.json are
  brought up to date (and the note of an "accept" rule that holds what was measured). A doubt that says the same as
  before keeps its words, so a file in which nothing changed stays as it is, byte for byte. Doubts that only planning can
  find (a belt laid in early, a doubtful fastener, a view) stay as they are. Approved steps are not touched; new doubts
  about them are printed. When the order was changed while it measured, nothing is written (exit code 2).

Nothing here starts SolidWorks. Python needs numpy and manifold3d (pip install manifold3d).
"""
import argparse
import copy
import difflib
import hashlib
import json
import math
import os
import re
import struct
import sys
import time
from collections import Counter, defaultdict

import numpy as np
import manifold3d as m3

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:                        # loaded by another program and not started: its neighbours are found all the same
    sys.path.insert(0, HERE)
import cad_common as cc                         # noqa: E402

T0 = time.perf_counter()


def say(msg):
    print("%6.1fs  %s" % (time.perf_counter() - T0, msg), flush=True)
    SAID[0] = time.perf_counter()


SAID = [0.0]


def still(msg):
    """One line every half minute while something long runs, so that nobody takes it for hanging."""
    if time.perf_counter() - SAID[0] > 30.0:
        say(msg)


# ====================================================================== parameters
ERODE = 0.15            # mm the moving part is shrunk by before the path test (tessellation is 0.1 mm)
ERODE_LEVELS = (ERODE,)
CLEAR_EXTRA = 2.0       # mm: a path is free when it is free over the part's own length plus this
CONTACT_GAP = 0.2       # mm: two units touch when their surfaces are closer than this
STACK_WALL = 0.8        # mm of material looked for around a screw shank
LOOSE_BORE = 0.5         # mm: a pulley or coupler on a motor shaft may be drawn with this much clearance and still sits on it
SITS_GAP = 1.0          # mm: a cover or a board this close to a part that goes on last ("last" rule) sits on it and follows it
SAME_PLACE = 1.0        # mm3: a part of a later chapter that shares more than this with a part of an optional chapter is drawn
                        # in its place (one or the other is built), see the screws of optional chapters
LIGHT_TRIS = 6000       # meshes above this are simplified for the collision judge
LIGHT_TOL = 0.02        # mm simplification tolerance
MAX_DIRS = 14           # candidate directions per unit
REST_GROWTH = 1.2       # a fit drawn as interference may share this much more volume on the way than at rest (mesh noise)
COVER_REACH = 60.0      # mm: under a cover, a later part's way in is tested this much further than its own length
PARAMS = {"erode": ERODE, "clear_extra": CLEAR_EXTRA, "contact_gap": CONTACT_GAP, "stack_wall": STACK_WALL,
          "light_tris": LIGHT_TRIS, "light_tol": LIGHT_TOL, "cover_reach": COVER_REACH, "rest_growth": REST_GROWTH, "v": 10}
GRAZE = 0.6             # mm: a path that cuts less deep than this into what is there is a graze or a hole drawn
#                         tight, not a collision: no flag (measured on real assemblies: screws in their own modelled
#                         holes and lids on their seats read 0.25 to 0.31 mm, real collisions 1.0 mm and more)
PRESS_FIT = 1.2         # mm: up to this depth an overlap can still be a press fit, a thread or a snap fit
DEPTH_PROBES = 250      # sample points per pose for the depth measure
HISTORY_KEEP = 20       # copies of steps.json kept in <work>/history
SERIOUS = ("BLOCKED:", "CANNOT REACH:", "CLOSED IN:", "NOT HELD:")      # flags the reader view shows

HARDWARE = ("fastener", "insert", "nut", "washer")
_PROBE = m3.Manifold.tetrahedron().scale((2e-3, 2e-3, 2e-3))


# ====================================================================== model loading
_CT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
_NC = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


def load_glb(path):
    """-> (meshes: list of (points Nx3 float64, triangles Mx3 int64) in mesh coordinates, nodes: id -> mesh index)."""
    with open(path, "rb") as f:
        data = f.read()
    _, _, total = struct.unpack_from("<4sII", data, 0)
    off, js, binc = 12, None, None
    while off < total:
        ln, typ = struct.unpack_from("<I4s", data, off)
        chunk = data[off + 8: off + 8 + ln]
        if typ == b"JSON":
            js = json.loads(chunk.decode("utf-8"))
        elif typ[:3] == b"BIN":
            binc = chunk
        off += 8 + ln

    def acc(i):
        a = js["accessors"][i]
        bv = js["bufferViews"][a["bufferView"]]
        n = _NC[a["type"]]
        arr = np.frombuffer(binc, dtype=_CT[a["componentType"]], count=a["count"] * n,
                            offset=bv.get("byteOffset", 0) + a.get("byteOffset", 0))
        return arr.reshape(-1, n) if n > 1 else arr

    meshes = []
    for m in js["meshes"]:
        ps, tris, base = [], [], 0
        for pr in m["primitives"]:
            p = acc(pr["attributes"]["POSITION"]).astype(np.float64)
            ps.append(p)
            tris.append(acc(pr["indices"]).astype(np.int64).reshape(-1, 3) + base)
            base += len(p)
        meshes.append((np.vstack(ps), np.vstack(tris)))
    nodes = {n["extras"]["id"]: n["mesh"] for n in js["nodes"] if "id" in n.get("extras", {})}
    return meshes, nodes


def temporary_names(rule):
    """The parts a "temporary" rule names: "units" (a list, or one name), each a unit id or a CAD file name."""
    us = rule.get("units") if "units" in rule else rule.get("part")
    us = [us] if isinstance(us, str) else us
    return [x.strip() for x in us if isinstance(x, str) and x.strip()] if isinstance(us, list) else []


def units_called(units, ref):
    """The ids of `units` (id -> unit) that `ref` names: one id, or every instance of a CAD file."""
    if ref in units:
        return [ref]
    low = ref.lower()
    return sorted(u for u, x in units.items() if x["file"].lower() == low or clean_name(x["file"]).lower() in (low, clean_name(ref).lower()))


def set_aside_temporary(parts, review_dir):
    """Parts that are put in at one step and taken out again at a later one ("temporary" rules of rules.json) are no part of
    the finished machine: the plan is made without them, and put_in_temporary() writes them into the steps at the end.
    They move from the model to parts["temporary"] (unit id -> unit)."""
    parts["temporary"] = {}
    doc, err = read_json(os.path.join(review_dir, "rules.json"))
    rules = doc.get("rules") if not err and isinstance(doc, dict) else None
    if not isinstance(rules, list):
        return parts
    by_id = {u["id"]: u for u in parts["units"]}
    for r in rules:
        if isinstance(r, dict) and r.get("rule") == "temporary":
            for ref in temporary_names(r):
                for u in units_called(by_id, ref):
                    parts["temporary"][u] = by_id[u]
    gone = parts["temporary"]
    if gone and len(gone) < len(parts["units"]):
        parts["units"] = [u for u in parts["units"] if u["id"] not in gone]
        parts["mates"] = [m for m in parts["mates"] if not any(isinstance(m.get(k), dict) and m[k].get("unit") in gone for k in ("a", "b"))]
        for g in parts["groups"]:
            if isinstance(g, dict) and isinstance(g.get("members"), list):
                g["members"] = [x for x in g["members"] if x not in gone]
    else:
        parts["temporary"] = {}
    return parts


def without_temporary(doc, temporary):
    """A steps file as it was before put_in_temporary(): the planner compares and measures it without these parts. Entries
    marked "out" go whatever they list, so that a rule that was taken away leaves nothing behind. Changes `doc`."""
    for s in doc.get("steps", []) if isinstance(doc, dict) else []:
        if not (isinstance(s, dict) and isinstance(s.get("parts"), list)):
            continue
        kept = []
        for e in s["parts"]:
            if not isinstance(e, dict) or e.get("out") is True:
                continue
            if isinstance(e.get("units"), list) and any(u in temporary for u in e["units"]):
                e = dict(e, units=[u for u in e["units"] if u not in temporary])
                if not e["units"]:
                    continue
            kept.append(e)
        s["parts"] = kept
    return doc


def put_in_temporary(rules, steps, names, temporary):
    """The parts of the "temporary" rules, written into the finished steps (see TEMPORARY PARTS at the top). `steps` are the
    ones that go into the file; the entries that change are copies."""
    title = lambda x: " ".join(str(x or "").lower().split())
    for it in rules.of("temporary"):
        t = it["temp"]
        moves = lambda s: any(t["on"] in (e.get("units") or ()) for e in s.get("parts") or [])
        outs = [k for k, s in enumerate(steps) if title(s.get("title")) == title(t["out"])]
        ins = [k for k, s in enumerate(steps) if title(s.get("title")) == title(t["in"])] if t["in"] else [k for k, s in enumerate(steps) if moves(s)][:1]
        count = lambda found: "no step has" if not found else "%d steps have" % len(found)
        if len(outs) != 1:
            Rules.mark(it, False, "%s the title %r, which \"out\" names: the step in which they are taken out" % (count(outs), t["out"]))
        elif len(ins) != 1:
            Rules.mark(it, False, "%s the title %r, which \"in\" names" % (count(ins), t["in"]) if t["in"] else "no step places %s, the part they sit on" % t["on"])
        elif ins[0] >= outs[0]:
            Rules.mark(it, False, "they would be taken out in step %d (%s) before they go in in step %d (%s)" % (
                outs[0] + 1, steps[outs[0]].get("title"), ins[0] + 1, steps[ins[0]].get("title")))
        else:
            a, b = ins[0], outs[0]
            d = np.array(t["from"], float)
            d /= np.linalg.norm(d)
            boxes = [np.array(temporary[u]["box"], float) for u in t["units"] if isinstance(temporary[u].get("box"), list)]
            away = t["away"] or (max(float(np.abs(d) @ (bx[1] - bx[0])) for bx in boxes) if boxes else 28.0) + 12.0
            entry = {"units": list(t["units"]), "from": [round(float(x) * away, 2) + 0.0 for x in d], "motion": "slide", "spin": bool(t["spin"])}
            for s in steps[a:b + 1]:
                s["parts"] = copy.deepcopy(s.get("parts") or [])
            steps[a]["parts"].append(dict(entry))
            for s in steps[a + 1:b + 1]:
                for e in s["parts"]:
                    if t["on"] in (e.get("units") or ()) and not e.get("out"):
                        e["units"] = list(e["units"]) + [u for u in t["units"] if u not in e["units"]]
            steps[b]["parts"].append(dict(entry, out=True))
            Rules.mark(it, True, "in in step %d (%s), out in step %d (%s)" % (a + 1, steps[a].get("title"), b + 1, steps[b].get("title")))
        for u in t["units"]:                                # what the parts list calls them, also when the rule could not be followed
            x = temporary[u]
            if x["file"] in names:
                continue
            m = re.match(r"^M(\d+(?:[._]\d+)?)[ _x]+(\d+(?:\.\d+)?) ?mm", clean_name(x["file"]), flags=re.I)
            screw = x.get("kind") == "fastener"
            names[x["file"]] = {"name": t["name"] or ("M%s\u00d7%s" % (m.group(1).replace("_", "."), m.group(2)) if screw and m else cap(clean_name(x["file"]).replace("_", " "))),
                                "kind": "screw" if screw else ""}


def load_parts(work):
    """model/parts.json of a work folder. What a model from another source may leave out is filled in here: a unit without a
    chapter, or a list of chapters that does not name them all (a file without folders), is one chapter named after the file."""
    parts_path, glb_path = os.path.join(work, "model", "parts.json"), os.path.join(work, "model", "model.glb")
    gone = [x for x in (parts_path, glb_path) if not os.path.isfile(x)]
    if gone:
        raise Refused("there is no model to plan: %s is missing. Make the model first (build_model.py %s), then plan" % (gone[0], work))
    parts, err = read_json(parts_path)
    if err or not isinstance(parts, dict) or not isinstance(parts.get("units"), list):
        raise Refused("%s cannot be read (%s). Make the model again (build_model.py %s)" % (parts_path, err or "it holds no list of units", work))
    if not parts["units"]:
        raise Refused("the model in %s has no parts, so there is nothing to plan. Look at what build_model.py printed" % os.path.join(work, "model"))
    return set_aside_temporary(fill_parts(parts), os.path.join(work, "review"))


def fill_parts(parts):
    """What a model may leave out, see load_parts."""
    for key in ("groups", "mates", "omitted", "chapters"):
        parts[key] = parts.get(key) or []
    whole = re.sub(r"\.(sldasm|sldprt|step|stp)$", "", str(parts.get("source") or ""), flags=re.I) or "Assembly"
    for u in parts["units"]:
        if not u.get("chapter"):
            u["chapter"] = whole
        if u["chapter"] not in parts["chapters"]:
            parts["chapters"].append(u["chapter"])
        if u.get("treeOrder") is None:
            u["treeOrder"] = 0
    if not parts.get("cadUp"):
        parts["cadUp"] = [0.0, 1.0, 0.0]
    used = {u["chapter"] for u in parts["units"]}
    parts["chapters"] = [c for c in parts["chapters"] if c in used] if whole in used else parts["chapters"]
    return parts


def cad_of(parts):
    """What the texts call the program the model came from: SolidWorks when it was read from there, else "the CAD"."""
    return "the CAD" if re.search(r"\.(step|stp|igs|iges|stl)$", str(parts.get("source") or ""), re.I) else "SolidWorks"


def file_digest(path):
    h = hashlib.sha1()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


# ====================================================================== kinds
def clean_name(file_name):
    n = re.sub(r"\^.*$", "", file_name)                       # virtual parts: "Belt^Machine"
    n = re.sub(r"\.(step|stp|igs|iges|x_t|sldprt|sldasm)$", "", n, flags=re.I)
    return n


def correct_kind(u, fill, size=None):
    """The kind build_model.py guessed from the file name, checked. `size`: length, width and height in the part's own frame,
    for what may be a board. Returns (kind, reason or None)."""
    n = clean_name(u["file"]).lower()
    k = u["kind"]
    # "pcb" as the end of a longer word can be the name of a shop: a coupler ordered from a board maker is a coupler
    if k == "pcb" and re.search(r"[a-z]pcb", n) and not re.search(r"(?<![a-z])pcb|board", n):
        for kind in ("coupler", "pulley", "bearing"):
            if kind in n:
                return kind, "'%s' says %s; its \"pcb\" is the end of another word" % (clean_name(u["file"]), kind)
    # every imported assembly is filed as a board; one that is about as thick as it is wide, with no board in its name, is
    # a bought part of another kind (a connector, a push button, a valve)
    if k == "pcb" and not re.search(r"pcb|board|platine", n) and size is not None and min(size) > 0.5 * sorted(size)[1] and max(size) < 3.0 * min(size):
        return "device", "an imported assembly as thick as it is wide (%s mm) and no board in its name: a bought part, not a board" % " x ".join(
            fnum(round(v)) for v in size)
    # the part that HOLDS a bearing is not a bearing
    if k == "bearing" and re.search(r"plate|holder|housing|cover|lid|cap|spacer|sleeve|mount|block|seat", n):
        return "part", "a bearing %s is a structural part, not a bearing" % re.search(
            r"plate|holder|housing|cover|lid|cap|spacer|sleeve|mount|block|seat", n).group(0)
    # a housing named after its motor: a real motor is a compact solid, a housing is a hollow shell
    if k == "motor" and fill is not None and fill < 0.45 and not u["file"].lower().endswith((".step", ".stp")):
        return "part", "named after a motor but it is a hollow shell (fills %.0f %% of its convex hull; the vendor motors fill 60 to 90 %%)" % (100 * fill)
    if k == "coupler" and fill is not None and fill < 0.35 and re.search(r"connector|flange|adapter", n):
        return "part", "a coupling flange printed as a shell, treated as a structural part"
    return k, None


def is_cover(u):
    n = clean_name(u["file"]).lower()
    return u["kind"] == "part" and re.search(r"(^|_)(cover|lid|cap)(\d|_|$)|_lid|_cover|^lid|^cover", n) is not None


# ====================================================================== geometry
def weld(p, tri, tol=1e-3):
    q = np.round(p / tol).astype(np.int64)
    _, idx, inv = np.unique(q, axis=0, return_index=True, return_inverse=True)
    inv = inv.reshape(-1)
    t2 = inv[tri]
    ok = (t2[:, 0] != t2[:, 1]) & (t2[:, 1] != t2[:, 2]) & (t2[:, 0] != t2[:, 2])
    return p[idx], t2[ok]


def to_manifold(p, tri):
    """A solid from triangles; an empty one, which is not good(), when they do not close (manifold3d 4 raises an error then)."""
    try:
        return m3.Manifold(m3.Mesh(vert_properties=np.ascontiguousarray(p, dtype=np.float32),
                                   tri_verts=np.ascontiguousarray(tri, dtype=np.uint32)))
    except m3.ManifoldError:
        return m3.Manifold()


def good(man):
    return man.status() == m3.Error.NoError and not man.is_empty()


def mesh_of(man):
    m = man.to_mesh()
    return np.asarray(m.vert_properties, dtype=np.float64)[:, :3], np.asarray(m.tri_verts, dtype=np.int64)


def shrink(p, tri, eps):
    """Move every vertex so that each face plane around it moves inward by eps (least squares)."""
    n = np.cross(p[tri[:, 1]] - p[tri[:, 0]], p[tri[:, 2]] - p[tri[:, 0]])
    ln = np.linalg.norm(n, axis=1, keepdims=True)
    ln[ln == 0] = 1
    n = n / ln
    a = np.zeros((len(p), 3, 3))
    b = np.zeros((len(p), 3))
    for c in range(3):
        np.add.at(a, tri[:, c], n[:, :, None] * n[:, None, :])
        np.add.at(b, tri[:, c], n)
    w, v = np.linalg.eigh(a)
    wmax = np.maximum(w.max(axis=1, keepdims=True), 1e-12)
    wi = np.where(w > 1e-3 * wmax, 1.0 / np.maximum(w, 1e-12), 0.0)
    d = -np.einsum("vij,vj,vkj,vk->vi", v, wi, v, b) * eps
    nd = np.linalg.norm(d, axis=1, keepdims=True)
    d = np.where(nd > 3 * eps, d * (3 * eps / np.maximum(nd, 1e-12)), d)
    return p + d


def components(nv, tri):
    parent = np.arange(nv)

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x
    for a, b, c in tri:
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra
        ra, rc = find(a), find(c)
        if ra != rc:
            parent[rc] = ra
    return np.array([find(i) for i in range(nv)])


class Geometry:
    """Manifold solids of every unit, in world CAD millimetres, plus the tests built on them."""

    def __init__(self, parts, glb_path):
        self.parts = parts
        self.units = {u["id"]: u for u in parts["units"]}
        meshes, nodes = load_glb(glb_path)
        self.raw = meshes
        self.fallback = {}                 # mesh index -> what was done instead of a clean solid
        self.local, self.local_light, self.local_thin = [], [], []
        for mi, (p, tri) in enumerate(meshes):
            pw, tw = weld(p, tri)
            man = to_manifold(pw, tw)
            if not good(man) or man.volume() <= 0:
                man, how = self._repair(pw, tw)
                self.fallback[mi] = how
            light = man
            if man.num_tri() > LIGHT_TRIS:
                s = man.simplify(LIGHT_TOL)
                if good(s) and s.volume() > 0.98 * man.volume():
                    light = s
            lp, lt = mesh_of(light)
            thin, prev = [], light
            for eps in ERODE_LEVELS:
                t = to_manifold(shrink(lp, lt, eps), lt)
                if not good(t) or t.volume() <= 0 or t.volume() > prev.volume():
                    t = prev                                   # too thin to shrink further: keep the last good one
                    if eps == ERODE_LEVELS[0]:
                        self.fallback.setdefault(mi, "could not be shrunk; judged at full size")
                thin.append(t)
                prev = t
            self.local.append(man)
            self.local_light.append(light)
            self.local_thin.append(thin)
        self.mat, self.man, self.light, self.thin, self.box, self.vol = {}, {}, {}, {}, {}, {}
        for uid, u in self.units.items():
            m = np.array(u["matrix"], dtype=np.float64).reshape(4, 4)
            mi = nodes[uid]
            self.mat[uid] = m
            self.man[uid] = self.local[mi].transform(m[:3, :4])
            self.light[uid] = self.local_light[mi].transform(m[:3, :4])
            self.thin[uid] = [t.transform(m[:3, :4]) for t in self.local_thin[mi]]
            bb = self.man[uid].bounding_box()
            self.box[uid] = (np.array(bb[:3]), np.array(bb[3:]))
            self.vol[uid] = self.local[mi].volume()
            u["_mesh"] = mi
        self._pts = {}
        self.block_cache = {}
        self.level_cache = {}
        self.depth_cache = {}
        self.stats = Counter()

    @staticmethod
    def _repair(p, tri):
        """Per-body repair: keep the bodies that are solids, replace the others by their convex hull."""
        roots = components(len(p), tri)
        bodies, hulls = [], 0
        for r in np.unique(roots[tri[:, 0]]):
            sel = tri[roots[tri[:, 0]] == r]
            used = np.unique(sel)
            remap = -np.ones(len(p), dtype=np.int64)
            remap[used] = np.arange(len(used))
            man = to_manifold(p[used], remap[sel])
            if good(man) and man.volume() > 0:
                bodies.append(man)
            elif len(used) >= 4:
                h = m3.Manifold.hull_points(p[used])
                if good(h):
                    bodies.append(h)
                    hulls += 1
        if not bodies:
            return m3.Manifold.hull_points(p), "not a solid; convex hull of the whole unit used"
        return m3.Manifold.batch_boolean(bodies, m3.OpType.Add), "%d of %d bodies were not solids; their convex hulls used" % (hulls, len(bodies))

    # ------------------------------------------------------------------ simple measures
    def points(self, uid):
        """World vertices of the (light) solid."""
        if uid not in self._pts:
            self._pts[uid] = mesh_of(self.light[uid])[0]
        return self._pts[uid]

    def extent(self, uids, d):
        lo, hi = 1e18, -1e18
        for uid in uids:
            s = self.points(uid) @ d
            lo, hi = min(lo, s.min()), max(hi, s.max())
        return lo, hi

    def centre(self, uids):
        lo = np.min([self.box[u][0] for u in uids], axis=0)
        hi = np.max([self.box[u][1] for u in uids], axis=0)
        return (lo + hi) / 2

    def diag(self, uids):
        lo = np.min([self.box[u][0] for u in uids], axis=0)
        hi = np.max([self.box[u][1] for u in uids], axis=0)
        return float(np.linalg.norm(hi - lo))

    def fill(self, uid):
        mi = self.units[uid]["_mesh"]
        h = self.local[mi].hull()
        hv = h.volume()
        return self.local[mi].volume() / hv if hv > 0 else None

    # ------------------------------------------------------------------ contacts
    def contacts(self):
        """Pairs of units whose surfaces are within CONTACT_GAP: {(a, b): [gap, shared volume]} with a < b."""
        ids = sorted(self.units)
        lo = np.array([self.box[i][0] for i in ids])
        hi = np.array([self.box[i][1] for i in ids])
        out = {}
        for i, a in enumerate(ids):
            near = np.all((lo[i + 1:] <= hi[i] + CONTACT_GAP) & (hi[i + 1:] >= lo[i] - CONTACT_GAP), axis=1)
            for j in np.nonzero(near)[0]:
                b = ids[i + 1 + j]
                gap = self.man[a].min_gap(self.man[b], CONTACT_GAP * 2)
                if gap <= CONTACT_GAP:
                    shared = (self.light[a] ^ self.light[b]).volume() if gap <= 1e-6 else 0.0
                    out[(a, b)] = [round(float(gap), 4), round(float(shared), 3)]
        return out

    # ------------------------------------------------------------------ the judge
    def samples(self, reach):
        ts = [0.5, 1.0, 2.0, 3.0, 4.5, 6.5, 9.0, 12.0]
        ts = [t for t in ts if t < reach]
        t = 16.0
        while t < reach:
            ts.append(t)
            t += 4.0
        ts.append(reach)
        return ts

    def blocked_at(self, a, d, reach, b):
        """First distance (mm) at which unit a, moved along unit vector d, cuts into unit b outside a's own
        rest volume; None when it is free over `reach`. Cached per (a, direction, reach, b)."""
        key = (a, round(float(d[0]), 4), round(float(d[1]), 4), round(float(d[2]), 4), round(reach, 1), b)
        if key in self.block_cache:
            v = self.block_cache[key]
            return None if v < 0 else v
        res = self._blocked_at(a, d, reach, b)
        self.block_cache[key] = -1.0 if res is None else res
        return res

    def _blocked_at(self, a, d, reach, b):
        alo, ahi = self.box[a]
        blo, bhi = self.box[b]
        sweep = d * reach
        if np.any(np.minimum(alo, alo + sweep) > bhi + 0.01) or np.any(np.maximum(ahi, ahi + sweep) < blo - 0.01):
            return None
        tol = self.tol(a)
        thin, rest, other = self.thin[a][0], self.light[a], self.light[b]
        v0 = self.rest_overlap(a, b)
        for t in self.samples(reach):
            s = d * t
            if np.any(alo + s > bhi) or np.any(ahi + s < blo):
                continue
            self.stats["booleans"] += 1
            x = thin.translate(tuple(s)) ^ other
            # a fit drawn as interference (press fit, thread, a bore smaller than its shaft) slides with the
            # same shared cross-section it has at rest: only MORE shared volume than at rest is a collision
            if x.is_empty() or x.volume() <= v0 * REST_GROWTH + tol:
                continue
            self.stats["booleans"] += 1
            if (x - rest).volume() > tol:
                return float(t)
        return None

    def overlap_at(self, a, offset, b):
        """Shared volume of unit a (shrunk) moved by `offset` with unit b: the start pose test."""
        alo, ahi = self.box[a]
        blo, bhi = self.box[b]
        if np.any(alo + offset > bhi) or np.any(ahi + offset < blo):
            return 0.0
        self.stats["booleans"] += 1
        return float((self.thin[a][0].translate(tuple(offset)) ^ self.light[b]).volume())

    def tol(self, a):
        return min(1.0, max(0.2, 0.02 * self.vol[a]))

    def rest_overlap(self, a, b):
        """Volume unit a (shrunk) shares with b in the assembled pose: interference the designer drew."""
        key = (a, b)
        if key not in self.level_cache:
            alo, ahi = self.box[a]
            blo, bhi = self.box[b]
            v = 0.0
            if not (np.any(alo > bhi) or np.any(ahi < blo)):
                self.stats["booleans"] += 1
                v = float((self.thin[a][0] ^ self.light[b]).volume())
            self.level_cache[key] = v
        return self.level_cache[key]

    # ------------------------------------------------------------------ how deep a path cuts
    def depth(self, a, d, dist, b, base=None):
        """How deep (mm) unit a cuts into unit b somewhere on its way along unit vector d, from home (or from the
        offset `base`: a stretch further out of a way in with corners) out to
        `dist`, beyond what the two share in the assembled pose. -> (depth, distance from home where it is
        deepest). The depth is the largest distance from a point of one surface that lies inside the other
        solid to that other solid's surface, at full size (no shrinking). A screw running in a hole drawn
        0.3 mm too small reads 0.3; a motor pushed through a wall reads the wall. Cached."""
        key = (a, round(float(d[0]), 4), round(float(d[1]), 4), round(float(d[2]), 4), round(float(dist), 1), b)
        if base is not None:
            key = (a,) + tuple(round(float(x), 4) for x in np.concatenate([d, base])) + (round(float(dist), 1), b)
        if key in self.depth_cache:
            return tuple(self.depth_cache[key])
        res = self._depth(a, d, dist, b, base)
        # rounded before it is used, not only before it is stored: a run that measures and a run that reads the
        # cache must see the same number, or a depth near a limit could be judged differently the second time
        res = (round(float(res[0]), 3), round(float(res[1]), 1))
        self.depth_cache[key] = list(res)
        return res

    def _depth(self, a, d, dist, b, base=None):
        base = np.zeros(3) if base is None else np.asarray(base, dtype=np.float64)
        alo, ahi = self.box[a]
        blo, bhi = self.box[b]
        sweep = d * dist
        if np.any(np.minimum(alo, alo + sweep) + base > bhi + 0.01) or np.any(np.maximum(ahi, ahi + sweep) + base < blo - 0.01):
            return 0.0, 0.0
        rest, other = self.light[a], self.light[b]
        step = max(1.0, dist / 60.0)
        poses = []
        for t in list(np.arange(0.5, dist, step)) + [dist]:
            s = base + d * t
            if np.any(alo + s > bhi) or np.any(ahi + s < blo):
                continue
            self.stats["booleans"] += 2
            x = rest.translate(tuple(s)) ^ other
            if x.is_empty():
                continue
            x = x - rest
            v = 0.0 if x.is_empty() else x.volume()
            if v > 0.05:
                poses.append((v, float(t), x))
        if not poses:
            return 0.0, 0.0
        poses.sort(key=lambda t: -t[0])
        pick = poses[:2] + ([poses[len(poses) // 2]] if len(poses) > 4 else [])
        best = (0.0, 0.0)
        for _, t, x in pick:
            moved = rest.translate(tuple(base + d * t))
            bb = x.bounding_box()
            lo, hi = np.array(bb[:3]) - 25.0, np.array(bb[3:]) + 25.0
            box = m3.Manifold.cube(tuple(hi - lo)).translate(tuple(lo))
            out_a, out_b = box - moved, box - other          # min_gap reads 0 inside a solid: measure to the outside
            try:
                pts = np.asarray(x.refine_to_length(0.6).to_mesh().vert_properties, dtype=np.float64)[:, :3]
            except Exception:
                pts = mesh_of(x)[0]
            if len(pts) > DEPTH_PROBES:
                pts = pts[np.linspace(0, len(pts) - 1, DEPTH_PROBES).astype(int)]
            for q in pts:
                probe = _PROBE.translate(tuple(q))
                ga, gb = out_a.min_gap(probe, 20.0), out_b.min_gap(probe, 20.0)
                if ga < 0.03:                    # a point of a's surface: how far inside b
                    dep = gb
                elif gb < 0.03:                  # a point of b's surface: how far inside a
                    dep = ga
                else:
                    continue                     # on the cut that removes the assembled-pose overlap
                if dep > best[0]:
                    best = (float(dep), t)
        return best


# ====================================================================== fasteners
def screw_profile(p, tri):
    """Axis, head and shank of a screw-like mesh in its own coordinates.

    -> dict(axis: unit vector from the head toward the tip, origin: point on the axis, t_top, t_under, t_tip
            (distances along the axis from origin), r_shank, r_head, headless, recess, sym)"""
    pw, tw = weld(p, tri)
    e1, e2 = pw[tw[:, 1]] - pw[tw[:, 0]], pw[tw[:, 2]] - pw[tw[:, 0]]
    area = 0.5 * np.linalg.norm(np.cross(e1, e2), axis=1)
    cen = (pw[tw[:, 0]] + pw[tw[:, 1]] + pw[tw[:, 2]]) / 3
    c0 = (cen * area[:, None]).sum(0) / area.sum()
    x = cen - c0
    cov = (x[:, :, None] * x[:, None, :] * area[:, None, None]).sum(0) / area.sum()
    w, v = np.linalg.eigh(cov)
    cands = [v[:, 0], v[:, 1], v[:, 2], np.array([1.0, 0, 0]), np.array([0, 1.0, 0]), np.array([0, 0, 1.0])]
    q = pw - c0

    def asym(ax):
        # a body of revolution maps onto itself when turned about its axis
        ax = ax / np.linalg.norm(ax)
        k = np.array([[0, -ax[2], ax[1]], [ax[2], 0, -ax[0]], [-ax[1], ax[0], 0]])
        worst = 0.0
        for ang in (math.pi / 3, math.pi / 2):
            r = np.eye(3) + math.sin(ang) * k + (1 - math.cos(ang)) * (k @ k)
            qr = q @ r.T
            sub = qr[:: max(1, len(qr) // 150)]
            dist = np.sqrt(((sub[:, None, :] - q[None, :, :]) ** 2).sum(-1)).min(1)
            worst = max(worst, float(np.mean(dist)))
        return worst
    scores = [asym(a) for a in cands]
    axis = cands[int(np.argmin(scores))]
    axis = axis / np.linalg.norm(axis)
    t = q @ axis
    r = np.linalg.norm(q - np.outer(t, axis), axis=1)
    length = t.max() - t.min()
    top_r = r[t > t.max() - 0.25 * length].max()
    bot_r = r[t < t.min() + 0.25 * length].max()
    if bot_r > top_r:                       # make +t the head end, then flip so the axis runs head -> tip
        axis, t = -axis, -t
        top_r, bot_r = bot_r, top_r
    headless = top_r < 1.08 * bot_r
    tip_side = t < t.min() + 0.4 * length
    r_shank = float(r[tip_side].max())
    if headless:
        t_under = float(t.max())
    else:
        wide = r > 1.2 * r_shank
        t_under = float(t[wide].min())
    # recess: walls inside the head that look towards the axis (nothing else on a screw does). A hexagon has six of them
    recess = None
    n = np.cross(e1, e2) / np.maximum(2.0 * area, 1e-12)[:, None]
    tc = x @ axis
    out = x - np.outer(tc, axis)
    rc = np.linalg.norm(out, axis=1)
    wall = (rc > 1e-6) & (np.abs(n @ axis) < 0.5) & ((n * out).sum(1) < -0.3 * rc) & (area > 1e-6)
    if headless and wall.any() and (tc[wall] * area[wall]).sum() < 0.5 * (t.max() + t.min()) * area[wall].sum():
        axis, t, tc = -axis, -t, -tc                    # a set screw: the end with the socket is the one the key goes into
        t_under = float(t.max())
    wall &= tc > t_under - (0.5 * r_shank if not headless else length)
    if area[wall].sum() > 0.3 * r_shank ** 2:
        pu = _any_perp(axis)
        ang = np.degrees(np.arctan2(n[wall] @ np.cross(axis, pu), n[wall] @ pu)) % 360.0
        looks = {int(round(a / 5.0)) % 72 for a in ang}
        recess = "hex" if len(looks) == 6 else "cross-or-other"
    return {"axis": -axis, "origin": c0, "t_top": -float(t.max()), "t_under": -t_under, "t_tip": -float(t.min()),
            "r_shank": r_shank, "r_head": float(r.max()), "headless": bool(headless), "recess": recess,
            "sym": float(min(scores)), "length": float(t_under - t.min()), "head_height": float(t.max() - t_under)}


def _any_perp(a):
    b = np.array([1.0, 0, 0]) if abs(a[0]) < 0.9 else np.array([0, 1.0, 0])
    b = b - a * (a @ b)
    return b / np.linalg.norm(b)


def frame_from_axis(a):
    x = _any_perp(a)
    y = np.cross(a, x)
    return np.stack([x, y, a], axis=1)      # columns: local X, Y, Z(axis)


def cylinder_along(p0, axis, height, radius, seg=24):
    c = m3.Manifold.cylinder(height, radius, radius, seg)
    m = np.zeros((3, 4))
    m[:, :3] = frame_from_axis(axis)
    m[:, 3] = p0
    return c.transform(m)


def analyse_fasteners(geo, kinds, log=say):
    """Axis, size and clamp stack of every screw-like unit.

    stack: what surrounds the shank between the underside of the head and the tip (a tube STACK_WALL thicker
    than the shank is intersected with every neighbour), ordered from the head inward, plus the unit the head
    sits on. Other screws are never part of a stack; inserts and nuts are."""
    profiles = {}
    out = {}
    for uid, u in geo.units.items():
        if kinds[uid] not in ("fastener", "insert"):
            continue
        mi = u["_mesh"]
        if mi not in profiles:
            profiles[mi] = screw_profile(*geo.raw[mi])
        pr = profiles[mi]
        m = geo.mat[uid]
        rot = m[:3, :3]
        axis = rot @ pr["axis"]
        axis = axis / np.linalg.norm(axis)
        origin = rot @ pr["origin"] + m[:3, 3]
        f = {"axis": axis, "under": origin + axis * pr["t_under"], "tip": origin + axis * pr["t_tip"],
             "top": origin + axis * pr["t_top"], "length": pr["length"], "r_shank": pr["r_shank"],
             "r_head": pr["r_head"], "head_height": pr["head_height"], "headless": pr["headless"],
             "recess": pr["recess"], "sym": pr["sym"], "mesh": mi, "stack": [], "seat": None}
        out[uid] = f
    ids = sorted(geo.units)
    lo = np.array([geo.box[i][0] for i in ids])
    hi = np.array([geo.box[i][1] for i in ids])
    for uid, f in out.items():
        if kinds[uid] != "fastener" or not f["headless"] or f["recess"] is not None:
            continue
        shut = []                                       # neither a head nor a socket says which end is which: it goes in from the end that is open
        for p0, way in ((f["top"], -f["axis"]), (f["tip"], f["axis"])):
            rod = cylinder_along(p0, way, 15.0, 0.8 * f["r_shank"])
            rb = rod.bounding_box()
            near = np.all((lo <= np.array(rb[3:])) & (hi >= np.array(rb[:3])), axis=1)
            shut.append(sum((rod ^ geo.light[ids[j]]).volume() for j in np.nonzero(near)[0] if ids[j] != uid))
        if shut[0] > shut[1] + 0.5:
            f.update(axis=-f["axis"], under=f["tip"], tip=f["top"], top=f["tip"])
    for uid, f in out.items():
        if kinds[uid] != "fastener":
            continue
        tube = cylinder_along(f["under"], f["axis"], max(f["length"], 0.5), f["r_shank"] + STACK_WALL)
        # the thread a screw ends in may start just past its modelled tip (an insert set a little deep)
        past = cylinder_along(f["tip"], f["axis"], 2.5, f["r_shank"] + STACK_WALL)
        ring = cylinder_along(f["under"], f["axis"], 0.6, max(f["r_head"], f["r_shank"] + STACK_WALL))
        tb = (tube + past).bounding_box()
        near = np.all((lo <= np.array(tb[3:]) + 1.0) & (hi >= np.array(tb[:3]) - 1.0), axis=1)
        per_mm = math.pi * ((f["r_shank"] + STACK_WALL) ** 2 - (f["r_shank"] + 0.25) ** 2)
        seat_best = 0.0
        for j in np.nonzero(near)[0]:
            b = ids[j]
            if b == uid or kinds[b] in ("fastener", "belt"):      # a belt model overlaps what it runs past
                continue
            x = tube ^ geo.light[b]
            v = x.volume() if not x.is_empty() else 0.0
            if v <= 0.5 * per_mm and kinds[b] in ("insert", "nut"):
                x = past ^ geo.light[b]
                v = x.volume() if not x.is_empty() else 0.0
            if v > 0.5 * per_mm:                       # at least half a millimetre of wall all round
                pts = mesh_of(x)[0]
                s = (pts - f["under"]) @ f["axis"]
                f["stack"].append({"unit": b, "t0": round(float(s.min()), 2), "t1": round(float(s.max()), 2),
                                   "vol": round(float(v), 2)})
            y = ring ^ geo.light[b]
            vs = y.volume() if not y.is_empty() else 0.0
            if vs > seat_best and vs > 0.15 * (math.pi * (f["r_head"] ** 2 - f["r_shank"] ** 2) * 0.6):
                seat_best, f["seat"] = vs, b
        f["stack"].sort(key=lambda e: (e["t0"], e["t1"]))
        if f["seat"] is not None and f["seat"] not in [e["unit"] for e in f["stack"]]:
            f["stack"].insert(0, {"unit": f["seat"], "t0": 0.0, "t1": 0.6, "vol": round(seat_best, 2)})
        if f["seat"] is None and f["stack"]:
            f["seat"] = f["stack"][0]["unit"]
    return out


# ====================================================================== names, tools
ISO4762_KEY = {1.6: 1.5, 2: 1.5, 2.5: 2, 3: 2.5, 4: 3, 5: 4, 6: 5, 8: 6, 10: 8}          # socket head cap
LOWHEAD_KEY = {3: 2, 4: 2.5, 5: 3, 6: 4, 8: 5}                                          # DIN 7984 low head
BUTTON_KEY = {3: 2, 4: 2.5, 5: 3, 6: 4, 8: 5}                                           # ISO 7380 / 10642
SET_KEY = {2: 0.9, 2.5: 1.3, 3: 1.5, 4: 2, 5: 2.5, 6: 3, 8: 4, 10: 5}                     # ISO 4026 to 4029 set screws
SPANNER = {1.6: 3.2, 2: 4, 2.5: 5, 3: 5.5, 4: 7, 5: 8, 6: 10, 8: 13, 10: 16, 12: 18}      # ISO 4032 nuts and ISO 4017 heads, across the flats
PITCHES = {0.2, 0.25, 0.35, 0.4, 0.45, 0.5, 0.6, 0.7, 0.75, 0.8, 1.0, 1.25, 1.5, 1.75, 2.0}
CROSS_SIZE = {1.6: 0, 2: 1, 2.5: 1, 3: 1, 3.5: 2, 4: 2, 5: 2, 6: 3}                      # DIN 7985


def fnum(x):
    return ("%g" % round(x, 2))


# heads by the norm or the short name in a parts library (looked at after the words above)
HEADS = [("low-head socket cap", r"(?<!\d)(7984|6912)(?!\d)"), ("button head", r"(?<!\d)7380(?!\d)|(?<![a-z])bhcs(?![a-z])"),
         ("countersunk", r"(?<!\d)(10642|7991)(?!\d)|(?<![a-z])(fhcs|csk)(?![a-z])"),
         ("pan head, cross recess", r"(?<!\d)(7045|7985)(?!\d)|(?<![a-z])pan[ _-]*head"), ("countersunk, cross recess", r"(?<!\d)(7046|7047|965|966)(?!\d)"),
         ("set screw", r"(?<!\d)(4026|4027|4028|4029|913|914|915|916)(?!\d)|(?<![a-z])(grub|set[ _-]*screw)"),
         ("hex head", r"(?<!\d)(4014|4017|931|933)(?!\d)|(?<![a-z])hex(agon)?[ _-]*(head|bolt)"),
         ("socket head cap", r"(?<![a-z])(shcs|cap[ _-]*(head|screw)|socket[ _-]*head)")]
HEAD_NORMS = re.compile("|".join(pat for _, pat in HEADS))


def tool_for(head, dia):
    """The tool a head type takes on a thread, or None when the tables do not know it."""
    h = (head or "").lower()
    if h == "hex head":
        return "%s mm spanner" % fnum(SPANNER[dia]) if dia in SPANNER else None
    if "set screw" in h:
        return "hex-%s" % fnum(SET_KEY[dia]) if dia in SET_KEY else None
    if "cross" in h or "phillips" in h:
        return "ph-%d" % CROSS_SIZE[dia] if dia in CROSS_SIZE else None
    if "low" in h or "thin" in h:
        key = LOWHEAD_KEY.get(dia)
    elif "button" in h or "countersunk" in h or "flat" in h:
        key = BUTTON_KEY.get(dia)
    elif "socket" in h or "cap" in h:
        key = ISO4762_KEY.get(dia)
    else:
        key = None
    return "hex-%s" % fnum(key) if key else None


def named_size(name):
    """Thread and length from the name a screw has in a parts library: "ISO 4762 M3 x 8 --- 8N", "DIN912_M3x0.5x12",
    "B18.3.1M - 3 x 0.5 x 8 Hex SHCS". -> (thread, length or None) or None."""
    num = r"\d{1,3}(?:[.,]\d+)?"
    n = name.lower().replace("\u00d7", "x")
    m = re.search(r"(?<![a-z0-9])m(\d{1,2}(?:[.,]\d)?)(?![\d])((?:\s*[x*_\- ]\s*%s)*)" % num, n)
    if m is None:
        m = re.search(r"^b18[\d.]*m?\s*-\s*(\d{1,2}(?:[.,]\d)?)((?:\s*x\s*%s)+)" % num, n)
    if m is None:
        return None
    dia = float(m.group(1).replace(",", "."))
    rest = [float(x.replace(",", ".")) for x in re.findall(num, m.group(2))]
    if len(rest) > 1 and rest[0] in PITCHES and rest[0] < 0.5 * dia:
        rest.pop(0)
    if not 1.0 <= dia <= 24.0:
        return None
    return dia, (rest[0] if rest and 2.0 <= rest[0] <= 300.0 else None)


def sizes_in(text):
    """The screw sizes a text names -> {(thread, length): as it is written}. A thread alone (M4) is no size."""
    out = {}
    for m in re.finditer(r"(?<![a-z0-9])m\d{1,2}(?:[.,]\d)?(?:\s*[x*\u00d7]\s*\d{1,3}(?:[.,]\d+)?)+", str(text or ""), re.I):
        size = named_size(m.group(0))
        if size and size[1]:
            out.setdefault(size, m.group(0))
    return out


def other_sizes(steps, names, units):
    """Steps whose title or text names a screw size that none of their parts has, while a screw with that thread that goes in or comes
    out there is not named: the words are older than the screw. A text that names its own screw and one more ("M3\u00d76 screws work as well") is
    meant so. otherSizes() in player/src/plan.js says the same to who makes a web page or a PDF. -> [(number of the step, step, what is odd)]"""
    def size(f):
        sizes = [named_size(clean_name(n)) for n in ((names.get(f) or {}).get("name") or f, f)]
        return next((x for x in sizes if x and x[1]), None)
    is_screw = lambda u: units[u]["kind"] == "fastener"            # noqa: E731
    beside = {x for u in units if not is_screw(u) for n in ((names.get(units[u]["file"]) or {}).get("name"), units[u]["file"])
              if n and not re.search("screw|bolt", n, re.I) for x in (*sizes_in(n), named_size(clean_name(n)))}         # a standoff M3 x 6, M3_6mm
    there, out = set(), []
    for k, s in enumerate(steps):
        ins, outs = ({u for p in s.get("parts", []) if bool(p.get("out")) == away for u in p.get("units", []) if u in units} for away in (False, True))
        here, new = ({size(units[u]["file"]) for u in some if is_screw(u)} - {None} for some in (ins | outs, ins - there | outs))
        there |= ins
        odd = {}
        for f in ("title", "text"):
            said = sizes_in(s.get(f))
            own = sorted(x for x in new if x not in said)
            wrong = [x for x in said if x not in here and x not in beside and any(x[0] == y[0] for y in own)]
            if wrong:
                odd.setdefault((" and ".join(said[x] for x in wrong), " and ".join("M%s\u00d7%s" % (fnum(a), fnum(b)) for a, b in own if any(a == x[0] for x in wrong))), []).append(f)
        out += [(k + 1, s, "its %s %s %s, but its screws are %s" % (" and its ".join(fs), "says" if len(fs) == 1 else "say", a, b)) for (a, b), fs in odd.items()]
    return out


def fastener_info(file_name, prof, over=None, guessed_head=None, drawn=(), named=()):
    """Size, readable label and tool of a screw, from its file name and its mesh. Everything is inferred,
    except what the owner's rules say: `over` is a "screw" rule for this file (thread, length, head, tool,
    or as: "measured" / "named"), `guessed_head` replaces a head type that was only guessed from the head's
    height, `drawn` lists the named threads the owner says are really what the model draws, `named` those
    the owner says are right as named."""
    n = clean_name(file_name).lower()
    over = over or {}
    doubts = []
    m = re.match(r"^m(\d+)(?:_(\d))?_(\d+)mm$", n)
    model_dia = round(2 * prof["r_shank"] * 2) / 2
    model_len = prof["length"]
    named_dia = None
    if m:
        dia = float(m.group(1) + ("." + m.group(2) if m.group(2) else ""))
        if dia >= 20:                                   # "M35" can only be M3.5
            dia = dia / 10
            doubts.append("size read as M%s from the file name '%s'" % (fnum(dia), clean_name(file_name)))
        length = float(m.group(3))
        named_dia = dia
        if abs(model_dia - dia) > 0.3:
            doubts.append("the name says M%s but the modelled shank is %s mm" % (fnum(dia), fnum(2 * prof["r_shank"])))
        if abs(model_len - length) > 0.6:
            doubts.append("the name says %s mm but the model measures %s mm under the head" % (fnum(length), fnum(model_len)))
    else:
        dia, length = model_dia, float(round(model_len))
        lib = named_size(clean_name(file_name))
        if lib is not None:
            # a library screw is often drawn with its core diameter: only a shank that cannot be that thread is a doubt
            named_dia = dia = lib[0]
            if not 0.72 * dia <= 2 * prof["r_shank"] <= dia + 0.3:
                doubts.append("the name says M%s but the modelled shank is %s mm" % (fnum(dia), fnum(2 * prof["r_shank"])))
            else:
                model_dia = dia
            if lib[1] is not None:
                length = lib[1]
                if min(abs(model_len - length), abs(model_len + prof["head_height"] - length)) > 0.6:
                    doubts.append("the name says %s mm but the model measures %s mm under the head" % (fnum(length), fnum(model_len)))
    said = []                                           # what the owner settled: no doubt left about it
    if named_dia is not None and named_dia in drawn and abs(model_dia - named_dia) > 0.3:
        dia = model_dia
        said.append("thread")
    if named_dia is not None and named_dia in named:
        said.append("thread")
    if over.get("as") == "measured":
        dia, length = model_dia, float(round(model_len))
        said += ["thread", "length"]
    if over.get("as") == "named":
        said += ["thread", "length"]
    if over.get("thread") is not None:
        dia = float(over["thread"])
        said.append("thread")
    if over.get("length") is not None:
        length = float(over["length"])
        said.append("length")
    if "thread" in said:
        doubts = [d for d in doubts if "shank" not in d and "size read" not in d]
    if "length" in said:
        doubts = [d for d in doubts if "under the head" not in d]
    head, tool, assumed = None, None, False
    if over.get("head"):
        head = str(over["head"])
        tool = tool_for(head, dia)
    elif re.search(r"socket head thin|low head", n):
        head = "low-head socket cap"
        tool = tool_for(head, dia)
    elif re.search(r"socket head cap|4762|912", n):
        head = "socket head cap"
        tool = tool_for(head, dia)
    elif re.search(r"cross recess|phillips", n):
        head = "pan head, cross recess" if "pan" in n else "cross recess"
        tool = tool_for(head, dia)
    elif re.search(r"button|countersunk|flat head", n):
        head = "button head" if "button" in n else "countersunk"
        tool = tool_for(head, dia)
    elif HEAD_NORMS.search(n):
        head = next(h for h, pat in HEADS if re.search(pat, n))
        tool = tool_for(head, dia)
    else:
        k = prof["head_height"] / max(dia, 0.1)
        assumed = True
        if prof["headless"]:
            head = "headless"
            doubts.append("no head found on the model")
        elif guessed_head:
            head = guessed_head
            tool = tool_for(head, dia)
        elif 0.8 <= k <= 1.15:
            head = "socket head cap"
            tool = tool_for(head, dia)
            doubts.append("head type is not in the name%s; assumed socket head cap from the head height (%s mm)" % (
                " and no recess is modelled" if prof["recess"] is None else "", fnum(prof["head_height"])))
        else:
            doubts.append("head type unknown: not in the name, %shead %s mm high on a %s mm thread; tool not proposed"
                          % ("no recess modelled, " if prof["recess"] is None else "", fnum(prof["head_height"]), fnum(dia)))
    if "tool" in over:
        tool = over["tool"] or None
        doubts = [d for d in doubts if "head type" not in d]
    size = "M%s\u00d7%s" % (fnum(dia), fnum(length))
    label = "%s %s screw" % (size, re.sub(r" screw$", "", head)) if head and not m and head != "headless" else "%s screw" % size
    return {"size": size, "label": label, "head": head, "tool": tool, "dia": dia, "length": length, "doubts": doubts,
            "named_dia": named_dia, "model_dia": model_dia, "model_len": float(round(model_len)),
            "assumed": assumed and "tool" not in over}


HEAD_WORD = {"socket head cap": "", "low-head socket cap": "low-head", "button head": "button-head", "countersunk": "countersunk",
             "pan head, cross recess": "pan-head", "cross recess": "cross-recess", "headless": "headless",
             "countersunk, cross recess": "countersunk", "hex head": "hex-head", "set screw": "set"}


def tell_apart(keys, facts):
    """Different things that would be shown under one name (two screw files that both read "M3\u00d78"): what to add to
    each name so that they differ. facts: key -> list of words, the most telling first ("" where there is nothing
    to say), all lists equally long. The first fact that splits a group is added, and each part that is still not
    alone is split by the facts after it. -> key -> the words to add ("" when nothing tells it apart)."""
    out = {k: "" for k in keys}

    def refine(group, start):
        for i in range(start, len(facts[group[0]])):
            parts = defaultdict(list)
            for k in group:
                parts[facts[k][i]].append(k)
            if len(parts) > 1:
                for word, ks in parts.items():
                    for k in ks:
                        out[k] += word
                    if len(ks) > 1:
                        refine(ks, i + 1)
                return
    if len(keys) > 1:
        refine(list(keys), 0)
    return out


# Words the designer's file names carry that are not part of what a reader calls the part.
COPY_OF = re.compile(r"^(copy of|kopie von)[ _]+|[ _]*-[ _]*(copy|kopie)( ?\(\d+\))?$", re.I)      # what an explorer adds to a copied file
STOCK_NUMBER = re.compile(r"(?<![a-z0-9])(\da\d\dm(\d{3})[a-z]{2}\d{4})(?![a-z0-9])")       # of a timing pulley with its teeth, "6a99m020df0605": 20 teeth
REVISION_WORDS = ("rework", "reworked", "new", "old", "final", "copy", "v2", "v3", "rev")
KEEP_CASE = re.compile(r"\d|^[A-Z]{2,}$")              # X1, NEMA, GT2, PCB, 17HS4401: written as the designer wrote them
WORDS = {"pcb": "PCB", "foc": "FOC", "nema": "NEMA", "htd": "HTD", "linearguide": "linear guide rail",
         "bldc": "BLDC", "led": "LED", "usb": "USB", "can": "CAN", "btn": "button", "estop": "E-stop"}
DEFAULT_NAME = re.compile(r"^(part|assem|body|import(ed)?)\d*$", re.I)       # names SolidWorks gives by itself
# ... and what other programs and STEP converters write when nobody gave a name: "SOLID-3", "Body12", "NAUO7", "=>[0:1:1:2]"
GIVEN_NAME = re.compile(r"^(solid|compound|comp?solid|shell|surface|open ?cascade.*|=>.*|\[?0(:\d+)+\]?|shape|brep|manifold.*|mesh|nauo|none|null|noname|"
                        r"unnamed|untitled|unknown|component|default|item|object|new ?part|assembly|bod(y|ies)|k\u00f6rper|teil|bauteil|baugruppe|corps|"
                        r"pi\u00e8ce|pieza|part ?feature|feature|extru(de|sion)|boss|revol(ve|ution)|fillet)?[ .:-]*[\d:]*$", re.I)


def words(file_name):
    """The file name as a list of readable words: separators and camelCase split, units spaced ("8mm" ->
    "8 mm"), revision marks dropped, ordinary words in lower case, codes as written."""
    n = clean_name(file_name)
    n = COPY_OF.sub("", n) or n
    n = re.sub(r"([a-z])([A-Z])", r"\1 \2", n)                    # motorBracketLeft
    out = []
    split = [w for w in re.split(r"[_\s]+", n) if re.search(r"\w", w)]
    if len(split) > 1 and split[-1].lower() in ("asm", "assem"):
        split.pop()                                               # "motor_unit_asm": the reader sees that it is assembled
    for w in split:
        if w.lower() in REVISION_WORDS or (len(split) > 1 and re.match(r"^v\d{1,2}$", w, re.I)):
            continue
        m = re.match(r"^(\d+(?:\.\d+)?)mm$", w, re.I)
        if m:
            out += [m.group(1), "mm"]
            continue
        m = re.match(r"^([A-Za-z]{3,})(\d)$", w)                  # "bracket2", "plate2": a revision digit glued to a word
        if m and not DEFAULT_NAME.match(w) and m.group(1).lower() not in ("htd", "nema", "mgn", "axk", "gbm"):
            w = m.group(1)
        if w.lower() in WORDS:
            out.append(WORDS[w.lower()])
        elif len(w) >= 4 and w.isalpha() and re.search(r"[AEIOU]", w) and len(split) > 1 and n.isupper():
            out.append(w.lower())                                 # "ABC 20-16 BODY": all of the name is written large, so this is a word, not a code
        elif KEEP_CASE.search(w):
            out.append(w)
        else:
            out.append(w.lower())
    return out


def pretty(file_name):
    return " ".join(words(file_name)) or clean_name(file_name)


def is_default_name(file_name):
    n = clean_name(file_name)
    return DEFAULT_NAME.match(n.replace("_", "")) is not None or GIVEN_NAME.match(n.replace("_", " ").strip()) is not None


def unit_label(file_name, kind):
    """A readable name for a non-screw unit, built from the file name only."""
    raw = clean_name(file_name)
    n = raw.lower()
    if is_default_name(file_name):
        return "%s (unnamed in the CAD)" % raw
    if kind == "bearing":
        m = re.match(r"^(hr3\d+\w*)", n)
        if m:
            return "tapered roller bearing %s" % m.group(1).upper()
        m = re.match(r"^(axk\d+)", n)
        if m:
            return "needle thrust bearing %s" % m.group(1).upper()
        m = re.match(r"^(mgn\d+\w*)", n)
        if m:
            return "linear guide carriage %s" % m.group(1).upper()
        return pretty(raw) if re.search(r"\bbearing\b", pretty(raw), re.I) else "bearing %s" % pretty(raw)
    if kind == "motor":
        m = re.match(r"^nema\s*(\d+)\s*x\s*(\d+)", n)
        if m:
            return "NEMA %s stepper motor (%s mm)" % (m.group(1), m.group(2))
        if "planetary" in n:
            m = re.search(r"nema\s*(\d+)", n)
            m2 = re.search(r"_l(\d+)", n)
            bits = [x for x in ("NEMA %s" % m.group(1) if m else "", "L%s" % m2.group(1) if m2 else "") if x]
            return "planetary gearbox%s" % (" (%s)" % ", ".join(bits) if bits else "")
        if re.match(r"^\d{2}hs\d", n):
            return "stepper motor %s" % raw
        if re.search(r"\bmotor\b", pretty(raw), re.I):
            return pretty(raw)                              # "NEMA17 stepper motor": the name says what it is
        return "motor %s" % (raw.replace("_", "-") if re.match(r"^[a-z]+\d", n) else pretty(raw))
    if kind == "pcb":
        p = pretty(raw)
        return p if re.search(r"pcb|board", p, re.I) else "%s board" % p
    if kind == "pulley":
        m = STOCK_NUMBER.search(n)
        if m:
            return "%d-tooth timing pulley" % int(m.group(2))
        ws = [w for w in words(raw) if w.lower() not in ("pulley", "teeth", "tooth")]
        teeth = None
        for i, w in enumerate(ws):
            m = re.match(r"^(\d+)(teeth|t)?$", w, re.I)
            if m and 8 <= int(m.group(1)) <= 200:
                teeth = int(m.group(1))
                ws.pop(i)
                break
        rest = " ".join(ws)
        return ("%d-tooth %s pulley" % (teeth, rest) if teeth else "%s pulley" % rest).replace("  ", " ").strip()
    if kind == "insert":
        return "heat-set insert"
    if kind in ("nut", "washer", "shim"):
        m = re.search(r"(?<![a-z0-9])m(\d{1,2}(?:[._,]\d(?!\d))?)(?!\d)", n)
        word = "washer" if "washer" in n or kind != "nut" else "nut"
        if word == "nut" and re.search(r"lock|nyloc|stop|(?<!\d)(985|982|7040|7042|10511)(?!\d)", n):
            word = "lock nut"
        elif word == "nut" and "square" in n:
            word = "square nut"
        if m and (kind != "shim" or "washer" in n):
            return "M%s %s" % (re.sub(r"[_,]", ".", m.group(1)), word)
    return pretty(raw)


def part_number(file_name, kind):
    """The stock number when the file name holds one, for the step text; None otherwise."""
    m = STOCK_NUMBER.search(clean_name(file_name).lower())
    return m.group(1).upper() if m else None


def slug(s):
    """A name as the start of an id. Letters of every script stay ("\u5e95\u5ea7"): a chapter whose name has no Latin letter must not
    be called by a number alone, which another chapter gets when the order changes."""
    return cc.slug_of(re.sub(r"^assem_", "", clean_name(s), flags=re.I)) or "chapter"


def chapter_title(s):
    s = COPY_OF.sub("", re.sub(r"^assem_", "", clean_name(s), flags=re.I))
    s = re.sub(r"[ _-]+(assembly|assem|asm)$", "", s, flags=re.I)              # "MOTOR_ASSEM", "Gearbox_assembly"
    s = s.replace("_", " ").strip()
    return s[:1].upper() + s[1:]


def short_label(label, room=24):
    """A part's name as the name of what is built around it: without the remark in brackets at its end when the
    name is long ("NEMA 17 stepper motor (40 mm)" -> "NEMA 17 stepper motor"); a part the CAD left unnamed keeps
    its file name only."""
    label = re.sub(r" \(unnamed in the CAD\)$", "", label)
    if len(label) > room:
        cut = re.sub(r"\s*\([^()]*\)$", "", label)
        if cut:
            label = cut
    return label


def plural(name):
    """"M3 standoff 6 mm" -> "M3 standoffs 6 mm"; None for a name without a plain word ("608ZZ")."""
    head = re.split(r" \(| of the ", name)[0]
    ws = head.split(" ")
    at = [i for i, w in enumerate(ws) if re.match(r"^[A-Za-z][a-z]{2,}$", w)]
    if not at:
        return None
    w = ws[at[-1]]
    if re.search(r"foot$", w, re.I):
        ws[at[-1]] = w[:-3] + "eet"
    elif not re.search(r"[^s]s$|feet$", w, re.I):
        ws[at[-1]] = w[:-1] + "ies" if re.search(r"[^aeiou]y$", w) else w + "es" if re.search(r"(ss|x|z|ch|sh)$", w) else w + "s"
    return " ".join(ws) + name[len(head):]


def several(name, n):
    """The name of n equal parts: "4 M3 standoffs 6 mm", "4 \u00d7 608ZZ"."""
    return name if n == 1 else "%d %s" % (n, plural(name) or "\u00d7 " + name)


def count_phrase(n, word):
    return "%d × %s" % (n, word)


def the(name):
    """The name with its article; a default CAD name ("Part1") is a proper name and takes none."""
    if re.match(r"^(the|a|an) ", name) or re.search(r"\(unnamed in the CAD\)( \([^()]*\))?$", name):
        return name
    return "the " + name


def join_names(names):
    names = list(dict.fromkeys(names))
    if len(names) <= 1:
        return "".join(names)
    return ", ".join(names[:-1]) + " and " + names[-1]


# ====================================================================== the owner's rules and answers
# Question topics (the part of a question id before the colon) and what each option means, in the order the
# options are written. The order is fixed here so that an answer's option index can be read before planning.
TOPICS = {
    "chapters": ("keep", "text"),
    "bench": ("bench", "in place", "other"),
    "preassembly": ("yes", "no", "other"),
    "belt": ("after pulleys", "with motor", "before driven pulley", "before housing"),
    "inserts": ("with part", "preparation", "fitted"),
    "heads": ("socket", "button", "mixed", "no tools"),
    "thread": ("named", "drawn", "mixed"),
    "screwsize": ("named", "measured", "other"),
    "blocked": ("meant", "order", "side", "cad"),
    "reach": ("keep", "join", "order"),
    "omitted": ("add", "leave out", "some"),
    "held": ("other", "missing", "later"),
    "loose": ("other", "later", "earlier"),
    "names": ("keep", "text", "cad"),
    "order": ("keep", "reverse", "one step"),
    "sides": ("one", "split"),
    # asked when a model is planned for the first time only (see FIRST PLAN)
    "start": ("keep", "text"),
    "groups": ("keep", "text"),
    "motors": ("keep", "bench", "first"),
    "covers": ("keep", "last"),
    "calibrate": ("no", "text"),
}
BELT_WHEN = TOPICS["belt"]
INSERT_WHERE = TOPICS["inserts"]
RULE_KINDS = ("before", "name", "chapter order", "screw", "build", "pre-assembly", "accept", "overlap meant", "step", "chapter",
              "belt", "inserts", "tools", "screw heads", "thread as drawn", "thread as named", "no lesson", "sides",
              "module", "action", "last", "optional", "start", "motors", "covers last", "cable", "cover", "temporary")
# What a rule of each kind can say besides "rule", "why" and "by". A new field has to stand here too, or odd_fields calls it a mistake.
SHOWN = ("title", "text", "tools", "note", "warning", "pictures", "links", "cables", "view", "look_at", "turn", "closeup")
RULE_FIELDS = {
    "before": ("first", "then"), "name": ("file", "unit", "part", "name"), "chapter order": ("order",), "screw": ("file", "thread", "length", "head", "tool", "as"),
    "build": ("group", "unit", "part", "where", "name"), "pre-assembly": ("part", "unit", "allow"), "accept": ("part", "unit", "flag", "show"),
    "overlap meant": ("part", "unit", "flag", "show"), "step": ("part", "unit", "units", "from", "away", "path", "held off") + SHOWN,
    "chapter": ("units", "after", "title", "condition", "instead of"), "belt": ("part", "when"), "inserts": ("where",), "tools": ("show",),
    "screw heads": ("head",), "thread as drawn": ("named",), "thread as named": ("named",), "no lesson": ("then",), "sides": ("split",),
    "module": ("name", "base", "units", "when", "title", "holds"), "action": ("when", "after", "mounted", "show", "arrange") + SHOWN, "last": ("part", "unit"),
    "optional": ("units", "after", "title", "condition", "instead of"), "start": ("part", "unit"), "motors": ("calibrate",), "covers last": (),
    "cable": ("id", "name", "label", "label at", "colour", "d", "points", "on", "continues", "instead of", "new part", "held", "pair", "twist", "plug at start",
              "plug at end", "plug colour", "side at start", "side at end"),
    "cover": ("links", "tips", "view", "note"), "temporary": ("units", "part", "on", "out", "in", "from", "away", "spin", "name")}
# Rules that do not say how the thing is built: with only these in rules.json the general questions of a first plan are still open.
NOT_THE_ORDER = ("name", "screw", "screw heads", "thread as drawn", "thread as named", "tools", "step", "sides", "overlap meant", "accept", "cable", "cover")
BACKWARDS = re.compile(r"^\W*(no\W+)?((in )?the )?(other way (a)?round|reversed?|reversed? order|backwards|opposite( order)?|from the other end)\W*$", re.I)
START_WORDS = re.compile(r"\b(no|i|we|the|a|start|starts|begin|begins|build|first|with|at|from|chapter|it|is|comes|goes|and|then|rest)\b", re.I)
TEXT_RULE = ("the planner cannot read free text. Write it as a rule into review/rules.json "
             "(for an order: {\"rule\": \"before\", \"first\": \"<part>\", \"then\": \"<part>\"})")
SCREW_RULE = ("list them as rules in review/rules.json, one per screw file: "
              "{\"rule\": \"screw\", \"file\": \"M3_8mm\", \"thread\": 3, \"length\": 8, \"head\": \"button head\", \"tool\": \"hex-2\"}")
AGAIN = {"SolidWorks": "run the extraction and build_model.py", "the CAD": "export it again and make the model from the new file"}
REBUILD = ("the model has to be built again for this: change it in SolidWorks, then run the extraction and build_model.py; "
           "the planner cannot add or rename parts in the model")


def odd_fields(said, known, what):
    """The fields of a rule, or of something in it, that nobody reads: a sentence for each, with the nearest name that is read. What
    starts with "_" or "//", and "why", is a remark of whoever wrote it."""
    plain, out = {k.replace("_", " "): k for k in (*known, "why")}, []
    for f in said:
        if f not in known and f != "why" and not f.startswith(("_", "//")):
            near = difflib.get_close_matches(f.lower().replace("_", " "), list(plain), 1)
            out.append("\"%s\" is no field of %s%s" % (f, what, " (did you mean \"%s\"?)" % plain[near[0]] if near else ""))
    return out


def odd_inside(said, known, what):
    """The same for what a rule holds: the start of the sentence that refuses it, empty when nothing is odd."""
    odd = [x for d in said if isinstance(d, dict) for x in odd_fields(d, known, what)]
    return odd[0] + ". " if odd else ""


def rebuild(cad):
    """The same for a model that came from a STEP file: nobody has to have SolidWorks for it."""
    return REBUILD if cad == "SolidWorks" else REBUILD.replace("SolidWorks", cad).replace(AGAIN["SolidWorks"], AGAIN["the CAD"])


def read_json(path):
    """-> (document or None, error text or None). A missing file is (None, None)."""
    if not os.path.exists(path):
        return None, None
    try:
        with open(path, encoding="utf-8-sig") as f:
            return json.load(f), None
    except (OSError, ValueError) as e:
        return None, str(e)


def read_review(path, holds):
    """review/rules.json or review/answers.json -> its document, None when there is none. Refused when it is there but cannot be
    used, with the line: a plan without what the owner said looks right and is wrong. `holds`: the field that must be there, and
    its type."""
    if not os.path.exists(path):
        return None
    name = "review/" + os.path.basename(path)
    try:
        with open(path, "rb") as f:
            data = f.read()
    except OSError as e:
        raise Refused("NOTHING WAS WRITTEN: %s is there but cannot be read (%s)." % (name, e))
    where = None
    try:
        text = data.decode("utf-8-sig")
        doc = json.loads(text)
    except UnicodeDecodeError as e:
        text = data.decode("utf-8", "replace")
        where, what = data[:e.start].count(b"\n") + 1, "a letter that is not UTF-8 (save the file as UTF-8)"
    except json.JSONDecodeError as e:
        where, what = e.lineno, "%s, at column %d" % (e.msg, e.colno)
        before = text[:e.pos].rstrip()
        if "delimiter" in e.msg and before.count("\n") + 1 < where:
            where, what = before.count("\n") + 1, "%s after the end of this line" % e.msg      # the comma is missing there, not where the reader noticed
    if where is not None:
        rows = text.split("\n")
        shown = "\n".join("    %5d%s %s" % (k, ">" if k == where else " ", rows[k - 1].rstrip()[:150]) for k in range(max(1, where - 2), min(len(rows), where + 2) + 1))
        raise Refused("NOTHING WAS WRITTEN: %s is not valid JSON, so none of what it says could be followed.\n  line %d: %s\n%s\n"
                      "  Repair the line and plan again. The file: %s" % (name, where, what, shown, os.path.abspath(path)))
    field, kind = holds
    if not isinstance(doc, dict) or not isinstance(doc.get(field, kind()), kind):
        raise Refused("NOTHING WAS WRITTEN: %s must be { \"version\": 1, \"%s\": %s }, so none of what it says could be followed. The file: %s" % (
            name, field, "[ ... ]" if kind is list else "{ ... }", os.path.abspath(path)))
    return doc


def names_in_lines(text):
    """The answer to the gathered question about names, "Body3: base plate", one per line -> name rules."""
    out = []
    for line in re.split(r"[\n;]+", text):
        m = re.match(r"^\s*[\"']?(.+?)[\"']?\s*(?::\s|=|->|\u2192)\s*[\"']?(.+?)[\"']?\s*$", line)
        if m:
            out.append({"rule": "name", "file": re.sub(r"\s*\(unnamed in the CAD\).*$", "", m.group(1)), "name": m.group(2)})
    return out


def rules_from_answer(qid, ans, cad="SolidWorks"):
    """One answer of review/answers.json -> (rules to plan with, state, note). `state` is set when the answer
    needs no rule ("applied": it is what the plan shows anyway) or cannot become one ("not applied", with a
    reason the owner can act on). None when the question id is not one the planner writes."""
    topic, _, subject = qid.partition(":")
    keys = TOPICS.get(topic)
    if keys is None:
        return None
    opt, text = ans.get("option"), str(ans.get("text") or "").strip()
    if opt is None:
        if topic == "chapters" and text:
            return [{"rule": "chapter order", "order": text}], None, ""
        if topic == "names" and text:
            return rules_from_answer(qid, dict(ans, option=keys.index("text")), cad)
        if topic in ("start", "calibrate") and text:
            return rules_from_answer(qid, dict(ans, option=1), cad)
        if text:
            return [], "not applied", "only a text was given, and " + TEXT_RULE
        return [], "not applied", "no option was chosen"
    if isinstance(opt, bool) or not isinstance(opt, int) or not 0 <= opt < len(keys):
        return [], "not applied", "option %r does not exist: this question has options 0 to %d" % (opt, len(keys) - 1)
    k = keys[opt]
    said = " (%s)" % text if text else ""
    if topic == "chapters":
        if k == "keep":
            return [], "applied", "the order shown is kept"
        if text:
            return [{"rule": "chapter order", "order": text}], None, ""
        return [], "not applied", "write the chapter names in the order you build them into the text field, separated by commas"
    if topic == "bench":
        if k == "other":
            return [], "not applied", "the point where it is mounted has to be given as an order of parts: " + TEXT_RULE
        return [{"rule": "build", "group": subject, "where": k}], None, ""
    if topic == "preassembly":
        if k == "other":
            return [], "not applied", TEXT_RULE
        return [{"rule": "pre-assembly", "part": subject, "allow": k == "yes"}], None, ""
    if topic == "belt":
        return [{"rule": "belt", "part": subject, "when": k}], None, ""
    if topic == "inserts":
        return [{"rule": "inserts", "where": k}], None, ""
    if topic == "heads":
        if k == "mixed":
            return [], "not applied", SCREW_RULE
        if k == "no tools":
            return [{"rule": "tools", "show": False}], None, ""
        return [{"rule": "screw heads", "head": "button head" if k == "button" else "socket head cap"}], None, ""
    if topic == "thread":
        if k == "mixed":
            return [], "not applied", SCREW_RULE
        m = re.match(r"^M([\d.]+)-", subject)
        if not m:
            return [], "not applied", "the question id carries no thread"
        return [{"rule": "thread as drawn" if k == "drawn" else "thread as named", "named": float(m.group(1))}], None, ""
    if topic == "screwsize":
        if k == "other":
            return [], "not applied", SCREW_RULE
        return [{"rule": "screw", "file": subject, "as": k}], None, ""
    if topic == "blocked":
        if k in ("order", "side"):
            return [], "not applied", TEXT_RULE
        why = "the owner says the overlap is meant: it is pressed, screwed, tilted or turned in" if k == "meant" else "the owner says the CAD is wrong at this place"
        return [{"rule": "accept", "part": subject, "flag": "BLOCKED", "why": why + said}], None, ""
    if topic == "reach":
        if k == "keep":
            return [{"rule": "accept", "part": subject, "flag": "CANNOT REACH",
                     "why": "the owner says the screws are reached through an opening or with a long key" + said}], None, ""
        return [], "not applied", TEXT_RULE
    if topic == "omitted":
        if k == "leave out":
            return [], "applied", "they stay out of the manual"
        return [], "not applied", "they are hidden or suppressed in the CAD, so they are not in the model: show them in %s, then %s; the planner cannot add or rename parts in the model" % (
            cad, AGAIN[cad])
    if topic == "held":
        if k == "other":
            return [{"rule": "accept", "part": subject, "flag": "NOT HELD",
                     "why": "the owner says it is held by something that is not in the CAD" + said}], None, ""
        if k == "missing":
            return [], "not applied", "add the screws in %s; " % cad + rebuild(cad)
        return [], "not applied", TEXT_RULE
    if topic == "loose":
        if k == "other":
            return [{"rule": "accept", "part": subject, "flag": "NOT HELD",
                     "why": "the owner says something that is not in the CAD holds it meanwhile" + said}], None, ""
        if k == "later":
            return [{"rule": "build", "unit": subject, "where": "in place"}], None, ""
        return [], "not applied", TEXT_RULE
    if topic == "names":
        if k == "keep":
            return [], "applied", "the CAD name is kept"
        if k == "cad":
            return [], "not applied", "rename it in %s; " % cad + rebuild(cad) + ". Until then the manual keeps the CAD name"
        if text and subject == "*":                          # the gathered question: several names in one text
            rules = names_in_lines(text)
            return (rules, None, "") if rules else ([], "not applied", "write one name per line into the text field, as in \"Body3: base plate\"")
        if text:
            return [{"rule": "name", "file": subject, "name": text}], None, ""
        return [], "not applied", "write the name into the text field"
    if topic == "order":
        if k == "keep":
            return [], "applied", "the order shown is kept"
        if k == "reverse":
            return [{"rule": "no lesson", "then": subject}], None, ""
        return [], "not applied", "the planner makes one step per part: merge the two steps by hand in review mode and approve the result"
    if topic == "sides":
        if k == "one":
            return [], "applied", "one step per cover is kept"
        return [{"rule": "sides", "split": True}], None, ""
    # ---- the questions of a first plan
    if topic == "start":
        if k == "keep":
            return [], "applied", "the build starts as shown"
        if text:
            return [{"rule": "start", "part": text}], None, ""
        return [], "not applied", "write the name of the part you begin with into the text field"
    if topic == "groups":
        if k == "keep":
            return [], "applied", "the parts go on one by one, as shown"
        return [], "not applied", ("the planner cannot read from a text which parts belong together. Write each piece as a rule into "
                                   "review/rules.json: {\"rule\": \"module\", \"name\": \"...\", \"base\": \"<part>\", \"units\": [...]}")
    if topic == "motors":
        if k == "keep":
            return [], "applied", "the motors are built in as shown"
        return [{"rule": "motors", "calibrate": k == "first"}], None, ""
    if topic == "covers":
        if k == "keep":
            return [], "applied", "the covers stay where they are"
        return [{"rule": "covers last"}], None, ""
    if topic == "calibrate":
        if k == "no":
            return [], "applied", "no step is added"
        if not text:
            return [], "not applied", "write what is done, and after which part, into the text field"
        words_ = re.split(r"(?<=[.!?])\s+", text)
        title = words_[0].rstrip(".!") if len(words_[0]) <= 60 else "Calibrate and test"
        return [{"rule": "action", "title": cap(title), "text": cap(text) + ("" if re.search(r"[.!?]$", text) else "."), "after": text}], None, ""
    return None


PICTURES = "pictures"                                    # the folder of the work folder that holds the owner's own pictures
PICTURE_TYPES = (".png", ".jpg", ".jpeg", ".webp")
VIEW_RULE = "\"view\" is a direction, three numbers in CAD axes: with [1, 0, 0] the reader looks from the +x side"
NOTE_RULE = "\"note\" of a cover rule is a text, one or two sentences: the notice at the top of the first page"


def is_picture(path):
    """By what is in the file, not by its name: a phone photo (HEIC) that was only renamed shows nowhere."""
    with open(path, "rb") as f:
        head = f.read(12)
    return head.startswith((b"\x89PNG\r\n\x1a\n", b"\xff\xd8\xff")) or (head[:4] == b"RIFF" and head[8:12] == b"WEBP")


def pictures_of(said, work):
    """The owner's own pictures as a rule names them -> (the list for the steps file, None) or (None, why not). A name must be
    written as the file is: most web servers tell capitals from small letters."""
    how = "\"pictures\" is a list: [{\"file\": \"%s/<name>.jpg\", \"text\": \"what it shows\"}]" % PICTURES
    if not isinstance(said, list) or not said:
        return None, how
    odd, out = odd_inside(said, ("file", "text"), "a picture"), []
    for x in said:
        if odd or not isinstance(x, dict) or not isinstance(x.get("file"), str) or not isinstance(x.get("text", ""), str):
            return None, odd + how
        name = x["file"].replace("\\", "/")
        way = name.split("/")
        if len(way) < 2 or way[0] != PICTURES or any(w in ("", ".", "..") for w in way) or re.search(r"[\x00-\x1f:]", name) or not name.lower().endswith(PICTURE_TYPES):
            return None, "%r: a picture is a png, jpg or webp file in the folder \"%s\" of the work folder, written as \"%s/<name>.jpg\"" % (x["file"], PICTURES, PICTURES)
        at = work
        for w in way if work else ():
            if not os.path.isdir(at) or w not in os.listdir(at):
                return None, "there is no picture %s in the work folder" % name
            at = os.path.join(at, w)
        if work and not os.path.isfile(at):
            return None, "%s is not a file" % name
        if work and not is_picture(at):
            return None, "%s is no png, jpg or webp inside, whatever its name says: open it and save it as jpg" % name
        out.append({"file": name, "text": x.get("text", "").strip()})
    return out, None


def links_of(said):
    """The web pages a rule names -> (the list for the steps file, None) or (None, why not)."""
    odd = odd_inside(said, ("url", "text"), "a link") if isinstance(said, list) else ""
    if odd or not isinstance(said, list) or not said or any(not isinstance(x, dict) or not isinstance(x.get("url"), str) or not isinstance(x.get("text", ""), str) for x in said):
        return None, odd + "\"links\" is a list: [{\"url\": \"https://...\", \"text\": \"what opens\"}]"
    for x in said:
        if not re.fullmatch(r"https?://[^\s/\"<>\\]+(/[^\s\"<>\\]*)?", x["url"].strip()):
            return None, "%r: a link is a whole web address without spaces, with https:// in front" % x["url"]
    return [{"url": x["url"].strip(), "text": x.get("text", "").strip()} for x in said], None


def cable_of(r, units):
    """A cable a rule draws -> (its record for the steps file, None) or (None, why not)."""
    num = lambda x: isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x)
    odd = odd_fields(r, ("rule", "by") + RULE_FIELDS["cable"], "a cable rule")
    if odd:
        return None, "; ".join(odd)
    if not isinstance(r.get("id"), str) or not re.fullmatch(r"[a-z0-9][a-z0-9-]*", r["id"]):
        return None, "a cable needs an \"id\" of small letters, digits and hyphens (\"j5-to-j4-power\"): the steps name it by that"
    if not str(r.get("name") or "").strip():
        return None, "a cable needs a \"name\": what the parts list calls it"
    if r.get("on") not in units:
        return None, "\"on\" is the unit id of the part the cable starts at (%r is none): the cable is in the picture wherever that part is" % r.get("on")
    pts = r.get("points")
    if not isinstance(pts, list) or not 2 <= len(pts) <= 400 or not all(isinstance(q, list) and len(q) == 3 and all(num(x) for x in q) for q in pts):
        return None, "\"points\" is the way of the cable: 2 to 400 points, each three numbers in mm, CAD axes, from the part it starts at to its end"
    if any(float(np.linalg.norm(np.subtract(a, b))) < 0.01 for a, b in zip(pts, pts[1:])):
        return None, "two neighbours in \"points\" are the same place"
    if not num(r.get("d", 3)) or not 0.3 <= r.get("d", 3) <= 60:
        return None, "\"d\" is the thickness of the cable in mm, 0.3 to 60"
    for f in ("colour", "pair", "plug colour"):
        if not re.fullmatch(r"#[0-9a-fA-F]{6}", str(r.get(f) or "#3b4048")):
            return None, "\"%s\" is written like \"#d0342c\"" % f
    if "twist" in r and not (num(r["twist"]) and 2 <= r["twist"] <= 1000 and r.get("pair")):
        return None, "\"twist\" is the length in mm, 2 to 1000, in which the two wires of a \"pair\" wind around each other once"
    for f in ("plug at start", "plug at end"):
        if f in r and not (isinstance(r[f], list) and len(r[f]) == 3 and all(num(x) and 0.5 <= x <= 200 for x in r[f])):
            return None, "\"%s\" is the housing at that end of the way: [width, thickness, length] in mm, each 0.5 to 200" % f
    if r.get("plug colour") and not ("plug at start" in r or "plug at end" in r):
        return None, "\"plug colour\" is the colour of a plug: say \"plug at start\" or \"plug at end\" too"
    for f, plug, a, b in (("side at start", "plug at start", pts[0], pts[1]), ("side at end", "plug at end", pts[-1], pts[-2])):
        if f not in r:
            continue
        if not (isinstance(r[f], list) and len(r[f]) == 3 and all(num(x) for x in r[f]) and float(np.linalg.norm(r[f])) > 0.01):
            return None, "\"%s\" is a direction [x, y, z]: the side of the cable on which the first wire of a \"pair\" lies at that end, and along which the width of a plug runs" % f
        if not (r.get("pair") or plug in r):
            return None, "\"%s\" turns the two wires of a \"pair\" or the plug at that end: the cable has neither" % f
        along = np.subtract(b, a) / float(np.linalg.norm(np.subtract(b, a)))
        if abs(float(np.dot(along, r[f])) / float(np.linalg.norm(r[f]))) > 0.98:
            return None, "\"%s\" runs along the cable at that end: give a direction across it" % f
    if "label at" in r and not (num(r["label at"]) and 0 <= r["label at"] <= 1):
        return None, "\"label at\" says where along the cable the label points: 0 is its start, 1 its end"
    for f, what in (("new part", "a piece that leads another on and is a part of its own all the same"), ("held", "a cable whose other end stays where it is while the part it starts at comes in")):
        if f in r and r[f] is not True:
            return None, "\"%s\" is true for %s; else leave it out" % (f, what)
    out = {"id": r["id"], "name": str(r["name"]).strip(), "d": r.get("d", 3), "colour": str(r.get("colour") or "#3b4048"), "on": r["on"]}
    for f in ("label", "label at", "continues", "instead of", "pair", "twist", "plug at start", "plug at end", "plug colour", "side at start", "side at end"):
        if r.get(f) not in (None, ""):
            out[f] = r[f].strip() if isinstance(r[f], str) else r[f]
    out.update((f, True) for f in ("new part", "held") if r.get(f))
    out["points"] = [[round(float(x), 2) + 0.0 for x in q] for q in pts]
    return out, None


PATH_POINTS = 6         # corners a way in may have, its start included


def is_path(v):
    """The points of a way in: lists of three numbers in mm, no two neighbours the same, the last one not the part's place."""
    if not isinstance(v, list) or not 1 <= len(v) <= PATH_POINTS:
        return False
    if not all(isinstance(q, list) and len(q) == 3 and all(isinstance(x, (int, float)) and not isinstance(x, bool) and abs(x) <= 2000 for x in q) for q in v):
        return False
    ends = [np.array(q, dtype=np.float64) for q in v] + [np.zeros(3)]
    return all(float(np.linalg.norm(a - b)) > 0.01 for a, b in zip(ends, ends[1:]))


def held_off(r, units):
    """What is wrong with the "held off" of a step rule for these units, or None."""
    h = r["held off"]
    odd = odd_inside([h], ("units", "by"), "\"held off\"")
    if odd or not isinstance(h, dict) or not isinstance(h.get("units"), list) or not h["units"] or not is_path([h.get("by")]):
        return odd + "\"held off\" names some units of the step and how far they are held beside their place, in mm: {\"units\": [\"shaft-1\"], \"by\": [0, 0, 5]}"
    if "from" not in r:
        return "\"held off\" goes with \"from\": the side that all parts of the step come from"
    if not set(h["units"]) < set(units):
        return "\"held off\" names units of this step, and not all of them: the others go straight to their place"
    return None


def is_direction(v):
    return (isinstance(v, list) and len(v) == 3 and all(isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x) for x in v) and any(v))


def said_by(rule):
    """Whose word a rule is: the owner's, unless "by" names a document, a measurement or somebody else. Only the owner's is confirmed."""
    by = rule.get("by")
    return {"source": by.strip(), "confirmed": False} if isinstance(by, str) and by.strip() else {"source": "owner", "confirmed": True}


def notes_said(rule):
    """What a rule adds to the notes of a step: the warning first."""
    return [dict({"kind": kind, "text": str(rule[key])}, **said_by(rule)) for key, kind in (("warning", "warning"), ("note", "info")) if rule.get(key)]


class Rules:
    """What the owner decided: review/rules.json (written by hand)
    and review/answers.json (written by the player). Both become the same rule records; every record ends
    with a state, "applied" or "not applied" with the reason, in plan_report.json under "rules"."""

    def __init__(self, parts):
        self.items = []
        self.answers = {}
        self.settled = {}            # question id -> (state, note): answers that need no rule or cannot become one
        self.unknown = []            # answers whose question id is not one the planner writes
        self.problems = []
        self.units = {u["id"]: u for u in parts["units"]}
        self.by_file, self.by_clean = defaultdict(set), defaultdict(set)
        for u in parts["units"]:
            self.by_file[u["file"].lower()].add(u["id"])
            self.by_clean[clean_name(u["file"]).lower()].add(u["id"])
        self.groups = list(parts["groups"])
        self.chapters = list(parts["chapters"])
        self.cad = cad_of(parts)
        self.temporary = dict(parts.get("temporary") or {})      # unit id -> unit: set aside, see set_aside_temporary
        self.work = None             # the work folder (the owner's pictures are looked up in it)

    def add(self, rule, source, qid=None):
        it = {"source": source, "question": qid, "rule": rule, "error": None, "state": None, "note": "", "odd": []}
        self.items.append(it)
        return it

    def load(self, review_dir, skip=()):
        """`skip`: question ids whose answers are left out, for the plan that shows what an answer changed. A file that cannot be
        read stops the plan (Refused); one entry of it that is no rule or no answer is reported and the others are followed."""
        self.work = os.path.dirname(os.path.abspath(review_dir))
        doc = read_review(os.path.join(review_dir, "rules.json"), ("rules", list)) or {}
        by = {"by": doc["by"]} if doc.get("by") else {}         # whose word the rules of this file are, where a rule does not say
        for i, r in enumerate(doc.get("rules", [])):
            if isinstance(r, dict) and isinstance(r.get("rule"), str):
                k, it = r["rule"], self.add(dict(by, **r), "rules.json #%d" % (i + 1))
                if k in RULE_FIELDS and k != "cable":           # one on a cable refuses it, see cable_of
                    it["odd"] = odd_fields(r, ("rule", "by") + RULE_FIELDS[k], "a%s %s rule" % ("n" if k[0] in "aeiou" else "", k))
            else:
                self.problems.append("rules.json #%d is not a rule: it must be an object with \"rule\": one of %s" % (i + 1, ", ".join(RULE_KINDS)))
        for qid, ans in (read_review(os.path.join(review_dir, "answers.json"), ("answers", dict)) or {}).get("answers", {}).items():
            if not isinstance(ans, dict):
                self.problems.append("answers.json: the answer to %s is not an object" % qid)
                continue
            if qid in skip:
                continue
            self.answers[qid] = ans
            res = rules_from_answer(qid, ans, self.cad)
            if res is None:
                self.unknown.append(qid)
                continue
            rules, state, note = res
            for r in rules:
                self.add(r, "answer to %s" % qid, qid)
            if state:
                self.settled[qid] = (state, note)
        self.prepare()

    def look_at(self, r):
        """The parts a rule wants in the picture -> (unit ids, what is wrong or None)."""
        names = r["look_at"] if isinstance(r["look_at"], list) else [r["look_at"]]
        if "view" not in r or not names or not all(isinstance(x, str) and x.strip() for x in names):
            return None, "\"look_at\" goes with \"view\": a part, or a list of parts, that the picture frames"
        out = []
        for x in names:
            found = self.units_of(x)
            if not found:
                return None, "\"look_at\" names %r, and the model has no such part" % x
            out += [u for u in found if u not in out]
        return out, None

    def for_the_page(self, r):
        """What a rule says about turning the assembly over and about the close-up -> (fields of the step, what is wrong or None)."""
        out = {}
        if "turn" in r:
            if r["turn"] is not False and not (isinstance(r["turn"], str) and r["turn"].strip()):
                return None, "\"turn\" is one sentence about turning the assembly over, or false for none"
            out["turn"] = r["turn"] and r["turn"].strip()
        if "closeup" in r:
            c = r["closeup"]
            if not isinstance(c, bool):
                names, odd = c.get("units") if isinstance(c, dict) else None, odd_inside([c], ("units",), "\"closeup\"")
                if odd or not isinstance(names, list) or not names or not all(isinstance(x, str) and x.strip() for x in names):
                    return None, odd + "\"closeup\" is true, false, or {\"units\": [the parts it shows]}"
                lost = [x for x in names if not self.units_of(x)]
                if lost:
                    return None, "\"closeup\" names %r, and the model has no such part" % lost[0]
                c = {"units": list(dict.fromkeys(u for x in names for u in self.units_of(x)))}
            out["closeup"] = c
        return out, None

    def temporary_of(self, r):
        """What a "temporary" rule says -> (its record, what is wrong or None)."""
        names = temporary_names(r)
        units = [u for ref in names for u in units_called(self.temporary, ref)]
        lost = [ref for ref in names if not units_called(self.temporary, ref)]
        on = self.units_of(r.get("on"))
        text = lambda f: isinstance(r.get(f), str) and bool(r[f].strip())
        if not names or lost:
            return None, ("a temporary rule needs \"units\": the parts that are put in and taken out again, by unit id or CAD file name"
                          if not names else "the model has no unit and no part file called %r" % lost[0])
        if len(on) != 1:
            return None, ("\"on\" names the part they sit on and travel with: one part of the model%s" % (
                "; %r is %d parts, name one by its unit id" % (r.get("on"), len(on)) if on else ""))
        if not text("out") or ("in" in r and not text("in")):
            return None, "\"out\" is the title of the step in which they are taken out%s" % (", \"in\" the title of the step in which they go in" if "in" in r else "")
        if not is_direction(r.get("from")):
            return None, "\"from\" is the side they come from and leave to: a direction [x, y, z] in CAD axes"
        away = r.get("away")
        if away is not None and not (isinstance(away, (int, float)) and not isinstance(away, bool) and math.isfinite(away) and away > 0):
            return None, "\"away\" is how far out they start and end, in mm"
        if "spin" in r and not isinstance(r["spin"], bool):
            return None, "\"spin\" is true or false"
        if "name" in r and not text("name"):
            return None, "\"name\" is what the parts list calls them"
        units = list(dict.fromkeys(units))
        return {"units": units, "on": on[0], "out": r["out"].strip(), "in": r["in"].strip() if "in" in r else None,
                "from": [float(v) for v in r["from"]], "away": float(away) if away is not None else None,
                "spin": r["spin"] if "spin" in r else all(self.temporary[u].get("kind") == "fastener" for u in units),
                "name": r["name"].strip() if "name" in r else None}, None

    def units_of(self, ref):
        if not isinstance(ref, str) or not ref:
            return []
        if ref in self.units:
            return [ref]
        return sorted(self.by_file.get(ref.lower()) or self.by_clean.get(ref.lower()) or self.by_clean.get(clean_name(ref).lower()) or [])

    def find_part(self, text):
        """The part a sentence of the owner names, by its CAD file name or by what the manual calls it: the longest name
        that stands in the text. -> (its units, None) or ([], why not)"""
        if not isinstance(text, str) or not text.strip():
            return [], "no part is named"
        if self.units_of(text.strip()):
            return self.units_of(text.strip()), None
        plain = lambda x: " ".join(re.sub(r"[_\-]+", " ", str(x).lower()).split())
        named = defaultdict(set)
        own = {u: str(it["rule"]["name"]) for it in self.items if it["rule"]["rule"] == "name" and not it["error"] for u in it.get("units") or []}
        for u in self.units.values():
            if u["kind"] in ("fastener", "insert", "nut", "washer"):
                continue
            for n in (clean_name(u["file"]), pretty(u["file"]), unit_label(u["file"], u["kind"]).replace(" (unnamed in the CAD)", ""), own.get(u["id"], "")):
                if len(plain(n)) > 1:
                    named[plain(n)].add(u["id"])
        said = " " + plain(text) + " "
        for n in sorted(named, key=lambda n: (-len(n), n)):
            if re.search(r"(?<![a-z0-9])%s(?![a-z0-9])" % re.escape(n), said):
                files = sorted({clean_name(self.units[u]["file"]) for u in named[n]})
                if len(files) > 1:
                    return [], "%r can be several parts of the model (%s): write the one you mean" % (n, ", ".join(files[:4]))
                return sorted(named[n]), None
        return [], "no part of the model is called what the text says; write the name of a part as the steps show it. A screw, nut, washer or insert cannot be named here"

    def hardware_in(self, text):
        """The CAD file of the screw, nut, washer or insert a sentence names, by that name or by its size ("the M3\u00d75 screws"), or None."""
        plain, sizes = (lambda x: " %s " % " ".join(re.sub(r"[_\-]+", " ", str(x).lower()).split())), sizes_in(text)
        files = sorted({clean_name(u["file"]) for u in self.units.values() if u["kind"] in ("fastener", "insert", "nut", "washer")})
        return next((f for f in files if plain(f) in plain(text)), None) or next((f for f in files if named_size(f) in sizes), None)

    def group_of(self, ref):
        if not isinstance(ref, str):
            return None
        want = ref.lower()
        for g in self.groups:
            if want in (g["id"].lower(), g["file"].lower(), clean_name(g["file"]).lower(), slug(g["file"]),
                        chapter_title(g["file"]).lower(), chapter_title(g.get("chapter") or g["file"]).lower()):
                return g["id"]
        return None

    def chapters_in(self, order):
        """Chapter names in the owner's order, from a list or from free text. -> (designer chapters, unknown words)"""
        names = {}
        for c in self.chapters:
            for n in {c.lower(), chapter_title(c).lower(), slug(c), c.lower().replace("_", " ")}:
                names[n] = c
        if isinstance(order, (list, tuple)):
            out, bad = [], []
            for x in order:
                c = names.get(str(x).strip().lower()) or names.get(slug(str(x)))
                if c is None:
                    bad.append(x)
                elif c not in out:
                    out.append(c)
            return out, bad
        text = " " + re.sub(r"[_\-]+", " ", str(order).lower()) + " "
        found = []
        for n in sorted(names, key=len, reverse=True):          # the longest name first: "upper slide" before "slide"
            pat = r"(?<![a-z0-9])%s(?![a-z0-9])" % re.escape(n.replace("-", " ").replace("_", " "))
            for m in re.finditer(pat, text):
                found.append((m.start(), names[n]))
                text = text[:m.start()] + "#" * (m.end() - m.start()) + text[m.end():]
        out = []
        for _, c in sorted(found):
            if c not in out:
                out.append(c)
        return out, []

    def prepare(self):
        """Check every rule against the model: what it names must exist."""
        for it in self.items:
            r, k = it["rule"], it["rule"]["rule"]
            none = "the model has no unit and no part file called %r"
            if k == "before":
                f, t = self.units_of(r.get("first")), self.units_of(r.get("then"))
                if not f or not t:
                    it["error"] = none % (r.get("first") if not f else r.get("then"))
                elif set(f) & set(t):
                    it["error"] = "\"first\" and \"then\" name the same part"
                else:
                    it["first"], it["then"] = f, t
            elif k == "name":
                ref = r.get("unit") or r.get("file") or r.get("part")
                it["units"] = self.units_of(ref)
                it["by_unit"] = isinstance(r.get("unit"), str) and r["unit"] in self.units
                if not it["units"]:
                    it["error"] = none % ref
                elif not str(r.get("name") or "").strip():
                    it["error"] = "no name given"
            elif k == "chapter order":
                found, bad = self.chapters_in(r.get("order"))
                alone = isinstance(r.get("order"), str) and len(self.chapters) > 1
                rest = str(r.get("order")).lower()
                for c in found:
                    for n in sorted({c.lower(), chapter_title(c).lower(), c.lower().replace("_", " ")}, key=len, reverse=True):
                        rest = rest.replace(n, " ")
                if alone and not found and BACKWARDS.match(r["order"]):
                    it["order"], it["backwards"] = [], True                 # "the other way round"
                elif alone and len(found) == 1 and not re.search(r"\w", START_WORDS.sub(" ", rest)):
                    it["order"], it["start"] = [], found[0]                 # one name and nothing else: start there
                elif bad:
                    it["error"] = "these are not chapters of the model: %s (it has: %s)" % (", ".join(map(str, bad)), ", ".join(chapter_title(c) for c in self.chapters))
                elif len(found) < 2:
                    it["error"] = "fewer than two chapter names found; the chapters are: %s" % ", ".join(chapter_title(c) for c in self.chapters)
                else:
                    it["order"] = found
            elif k == "screw":
                us = [u for u in self.units_of(r.get("file")) if self.units[u]["kind"] == "fastener"]
                if not us:
                    it["error"] = "the model has no screw file called %r" % r.get("file")
                it["units"] = us
            elif k == "build":
                where = r.get("where")
                if where not in ("bench", "in place"):
                    it["error"] = "\"where\" must be \"bench\" or \"in place\""
                elif r.get("group") is not None:
                    it["group"] = self.group_of(r["group"])
                    if it["group"] is None:
                        it["error"] = "the model has no sub-assembly called %r (it has: %s)" % (r["group"], ", ".join(g["id"] for g in self.groups))
                else:
                    it["units"] = self.units_of(r.get("unit") or r.get("part"))
                    if not it["units"]:
                        it["error"] = none % (r.get("unit") or r.get("part"))
                    elif where != "in place":
                        it["error"] = "a single part can only be told \"in place\" (left out of the bench build and fitted afterwards)"
            elif k in ("pre-assembly", "accept", "overlap meant", "no lesson"):
                ref = r.get("then") if k == "no lesson" else (r.get("part") or r.get("unit"))
                it["units"] = self.units_of(ref)
                if not it["units"]:
                    it["error"] = none % ref
                if k == "overlap meant":
                    r.setdefault("flag", "BLOCKED")
                    r.setdefault("why", "the owner says the overlap is meant")
                if k in ("accept", "overlap meant") and r.get("flag") is not None and str(r["flag"]).rstrip(":") + ":" not in SERIOUS:
                    it["error"] = "\"flag\" must be one of BLOCKED, CANNOT REACH, CLOSED IN, NOT HELD"
            elif k == "step":
                us = r.get("units") if isinstance(r.get("units"), list) else self.units_of(r.get("part") or r.get("unit"))
                gone = [u for u in us if u not in self.units]
                it["units"] = us
                if not us or gone:
                    it["error"] = none % (gone[0] if gone else (r.get("part") or r.get("unit")))
                elif not any(f in r for f in ("title", "text", "tools", "note", "warning", "pictures", "links", "from", "path", "view", "cables", "turn", "closeup")):
                    it["error"] = "a step rule needs at least one of \"title\", \"text\", \"tools\", \"note\", \"warning\", \"pictures\", \"links\", \"cables\", \"from\", \"path\", \"view\", \"turn\", \"closeup\""
                elif "path" in r and ("from" in r or "away" in r):
                    it["error"] = "\"path\" says the whole way in: leave out \"from\" and \"away\""
                elif "path" in r and not is_path(r["path"]):
                    it["error"] = "\"path\" is a list of 1 to %d points, start first, each three numbers in mm from the part's place, CAD axes, for example [[0, 70, -2], [0, 0, -2]]" % PATH_POINTS
                elif "from" in r and not is_direction(r["from"]):
                    it["error"] = "\"from\" is a direction, three numbers in CAD axes: [1, 0, 0] is from the +x side"
                elif "away" in r and ("from" not in r or isinstance(r["away"], bool) or not isinstance(r["away"], (int, float)) or not 0 < r["away"] <= 2000):
                    it["error"] = "\"away\" goes with \"from\": how far out the part starts, in millimetres, for example 40"
                elif "held off" in r and held_off(r, us):
                    it["error"] = held_off(r, us)
                elif "view" in r and not is_direction(r["view"]):
                    it["error"] = VIEW_RULE
                elif "pictures" in r:
                    it["pictures"], it["error"] = pictures_of(r["pictures"], self.work)
                if "links" in r and not it["error"]:
                    it["links"], it["error"] = links_of(r["links"])
                if "look_at" in r and not it["error"]:
                    it["look_at"], it["error"] = self.look_at(r)
                if ("turn" in r or "closeup" in r) and not it["error"]:
                    it["page"], it["error"] = self.for_the_page(r)
            elif k == "belt":
                if r.get("when") not in BELT_WHEN:
                    it["error"] = "\"when\" must be one of: %s" % ", ".join(BELT_WHEN)
                elif r.get("part"):
                    it["units"] = [u for u in self.units_of(r["part"])]
                    if not it["units"]:
                        it["error"] = none % r["part"]
                else:
                    it["units"] = None                 # every belt
            elif k == "inserts":
                if r.get("where") not in INSERT_WHERE:
                    it["error"] = "\"where\" must be one of: %s" % ", ".join(INSERT_WHERE)
            elif k == "screw heads":
                if not r.get("head"):
                    it["error"] = "no \"head\" given"
            elif k in ("thread as drawn", "thread as named"):
                if not isinstance(r.get("named"), (int, float)):
                    it["error"] = "\"named\" must be the thread in the file names, as a number"
            elif k in ("tools", "sides"):
                pass
            elif k == "module":
                name = str(r.get("name") or "").strip()
                if not name:
                    it["error"] = "a module needs a \"name\": what the manual calls the finished piece (\"Drive motor\")"
                elif not isinstance(r.get("base"), str) or not r["base"].strip():
                    it["error"] = "a module needs a \"base\": the unit id of the part it starts with, or the name of the module it continues"
                elif "holds" in r and not (isinstance(r["holds"], list) and r["holds"] and all(isinstance(x, str) and x.strip() for x in r["holds"])):
                    it["error"] = "\"holds\" must be a list of names of other modules that go into this one as finished pieces"
                elif not isinstance(r.get("units", [] if r.get("holds") else None), list) or not (r.get("units") or r.get("holds")):
                    it["error"] = "a module needs \"units\": the unit ids of the parts and screws that are joined to its base"
                elif r.get("when") not in (None, "first"):
                    it["error"] = ("\"when\" can only be \"first\" (built in the preparation phase at the start of the manual); "
                                   "without it the module is built directly before the chapter that mounts it")
                else:
                    it["name"], it["units"] = name, []
                    it["holds"] = list(dict.fromkeys(x.strip() for x in r.get("holds") or []))
                    for x in r.get("units") or []:
                        found = self.units_of(x)
                        if not found:
                            it["error"] = none % x
                            break
                        it["units"] += [u for u in found if u not in it["units"]]
            elif k == "action":
                if not str(r.get("title") or "").strip():
                    it["error"] = "an action needs a \"title\": what the step is called (\"Calibrate the motors\")"
                elif (r.get("when") == "first") == ("after" in r) or r.get("when") not in (None, "first"):
                    it["error"] = ("an action needs either \"when\": \"first\" (a step of its own in the preparation phase) "
                                   "or \"after\": \"<part>\" (directly after the step that places that part)")
                elif "show" in r and not (isinstance(r["show"], list) and all(isinstance(x, str) for x in r["show"])):
                    it["error"] = "\"show\" must be a list of module names"
                elif "tools" in r and not isinstance(r["tools"], list):
                    it["error"] = "\"tools\" must be a list"
                elif "arrange" in r and (r["arrange"] != "row" or not r.get("show") or "view" not in r):
                    it["error"] = "\"arrange\" can only be \"row\" (what \"show\" names stands side by side); it goes with \"show\" and \"view\""
                elif "mounted" in r and (not isinstance(r["mounted"], bool) or "after" not in r):
                    it["error"] = "\"mounted\" is true or false, and goes with \"after\""
                elif "after" in r:
                    it["units"] = self.units_of(r.get("after"))
                    if not it["units"] and it["question"]:          # the owner's own words: the part is named somewhere in them
                        it["units"], why = self.find_part(r["after"])
                        it["error"] = why and "the planner does not know after which part this comes: %s%s" % (why, ": for that write an action rule with \"after\": \"%s\"" % (
                            self.hardware_in(r["after"]) or "<its CAD file name>") if "cannot be named here" in why else "")
                    elif not it["units"]:
                        it["error"] = none % r.get("after")
                if "view" in r and not it["error"] and not is_direction(r["view"]):
                    it["error"] = VIEW_RULE
                if "pictures" in r and not it["error"]:
                    it["pictures"], it["error"] = pictures_of(r["pictures"], self.work)
                if "links" in r and not it["error"]:
                    it["links"], it["error"] = links_of(r["links"])
                if "look_at" in r and not it["error"]:
                    it["look_at"], it["error"] = self.look_at(r)
                if ("turn" in r or "closeup" in r) and not it["error"]:
                    it["page"], it["error"] = self.for_the_page(r)
            elif k == "start":
                it["units"], why = self.find_part(r.get("part") or r.get("unit"))
                if why:
                    it["error"] = "the planner does not know where to start: " + why
                else:                                               # several of one file: the first the CAD lists
                    it["units"] = sorted(it["units"], key=lambda u: (self.units[u]["treeOrder"], u))[:1]
            elif k in ("motors", "covers last"):
                pass
            elif k == "cable":
                it["cable"], it["error"] = cable_of(r, self.units)
            elif k == "cover":
                if "links" in r:
                    it["links"], it["error"] = links_of(r["links"])
                if "tips" in r and not it["error"] and not (isinstance(r["tips"], list) and r["tips"] and all(isinstance(x, str) and x.strip() for x in r["tips"])):
                    it["error"] = "\"tips\" is a list of sentences"
                if "view" in r and not it["error"] and not is_direction(r["view"]):
                    it["error"] = VIEW_RULE
                if "note" in r and not it["error"] and not (isinstance(r["note"], str) and r["note"].strip()):
                    it["error"] = NOTE_RULE
                if not it["error"] and not ("links" in r or "tips" in r or "view" in r or "note" in r):
                    it["error"] = "a cover rule needs \"links\", \"tips\", \"view\" or \"note\": what the first page of the manual shows"
            elif k == "temporary":
                it["temp"], it["error"] = self.temporary_of(r)
            elif k == "last":
                ref = r.get("part") or r.get("unit")
                it["units"] = self.units_of(ref)
                if not it["units"]:
                    it["error"] = none % ref
            elif k in ("optional", "chapter"):
                what = "an optional chapter" if k == "optional" else "a chapter of its own"
                us = [x for x in r["units"] if isinstance(x, str)] if isinstance(r.get("units"), list) else []
                gone = [u for u in us if u not in self.units]
                found, bad = self.chapters_in([r.get("after")]) if isinstance(r.get("after"), str) else ([], [r.get("after")])
                if not us or gone:
                    it["error"] = ("%s needs \"units\": the unit ids of its parts and screws" % what if not us else none % gone[0])
                elif bad or not found:
                    it["error"] = "\"after\" must name the chapter it follows; the chapters of the model are: %s" % ", ".join(chapter_title(c) for c in self.chapters)
                elif not str(r.get("title") or "").strip():
                    it["error"] = "%s needs a \"title\" (\"Tool flange\")" % what
                elif k == "optional" and not str(r.get("condition") or "").strip():
                    it["error"] = "an optional chapter needs a \"condition\": one sentence that says when it is built (\"Only if you build the machine without the tool.\")"
                elif k == "chapter" and ("condition" in r or "instead of" in r):
                    it["error"] = ("everybody builds a \"chapter\": it has no \"%s\". A chapter that is built only then is {\"rule\": \"optional\", ...}"
                                   % ("condition" if "condition" in r else "instead of"))
                elif "instead of" in r and not (isinstance(r["instead of"], str) and r["instead of"].strip()):
                    it["error"] = "\"instead of\" is the title of a \"chapter\" rule: the chapter whose parts this one takes the place of"
                else:
                    it["units"], it["after"] = list(dict.fromkeys(us)), found[0]
            else:
                it["error"] = "unknown rule %r; the planner knows: %s" % (k, ", ".join(RULE_KINDS))
        self.link_cables()
        self.link_modules()

    def link_cables(self):
        """The cables against each other, and the steps and actions that lay them."""
        ways = {}
        for it in self.items:
            if it["rule"]["rule"] == "cable" and not it["error"]:
                if it["cable"]["id"] in ways:
                    it["error"] = "another cable has the id %r already" % it["cable"]["id"]
                else:
                    ways[it["cable"]["id"]] = it
        for it in ways.values():
            for f in ("continues", "instead of"):
                other = it["cable"].get(f)
                if other is not None and (other not in ways or other == it["cable"]["id"]):
                    it["error"] = "\"%s\" names %r, which is no other cable of the rules" % (f, other)
        for it in self.items:
            r = it["rule"]
            if r["rule"] not in ("step", "action") or "cables" not in r or it["error"]:
                continue
            if not isinstance(r["cables"], list) or not r["cables"] or not all(isinstance(x, str) for x in r["cables"]):
                it["error"] = "\"cables\" is a list of the ids of cable rules: the ones that are laid in this step"
            else:
                bad = next((x for x in r["cables"] if x not in ways or ways[x]["error"]), None)
                if bad is not None:
                    it["error"] = "\"cables\" names %r, %s" % (bad, "which is no cable of the rules" if bad not in ways else "and that cable cannot be drawn: " + ways[bad]["error"])

    def link_modules(self):
        """The "module" rules against each other: every module has its own name, starts with a unit of the model or
        continues another module, and no unit is in two of them. A rule that fails is not applied, and so is every
        module that continues it. Sets for each good one: base_unit or base_module, own (its units with the base unit)."""
        mods = [it for it in self.items if it["rule"]["rule"] == "module" and not it["error"]]
        by_name = {}
        for it in mods:
            key = it["name"].lower()
            if key in by_name:
                it["error"] = "another module rule is already called %r (%s): every module needs its own name" % (it["name"], by_name[key]["source"])
            else:
                by_name[key] = it
        for it in mods:
            if it["error"]:
                continue
            b = it["rule"]["base"]
            other = by_name.get(b.strip().lower())
            if b in self.units:
                it["base_unit"], it["base_module"] = b, None
            elif other is not None and other is not it:
                it["base_unit"], it["base_module"] = None, other["name"]
            else:
                it["error"] = "the base %r is neither a unit id of the model nor the name of another module rule (the modules are: %s)" % (
                    b, ", ".join(x["name"] for x in mods if x is not it and not x["error"]) or "none")
        for _ in range(len(mods) + 2):                          # until nothing changes: a failure takes what continues it along
            changed = False
            owner, cont = {}, {}
            for it in mods:
                if it["error"]:
                    continue
                bm = it.get("base_module")
                if bm:
                    seen, x = [it["name"]], by_name[bm.lower()]
                    while x is not None and not x["error"] and x.get("base_module") and x["name"] not in seen:
                        seen.append(x["name"])
                        x = by_name.get(x["base_module"].lower())
                    if x is None or x["error"]:
                        it["error"] = "the module it continues, %r, is not applied: %s" % (bm, (x or {}).get("error") or "no such module")
                    elif x["name"] in seen:
                        it["error"] = "the modules %s continue each other in a circle: one of them must start with a unit" % " > ".join(seen + [x["name"]])
                    elif bm.lower() in cont:
                        it["error"] = "the module %r is already continued by the module %r: only one module can continue another" % (bm, cont[bm.lower()])
                    else:
                        cont[bm.lower()] = it["name"]
                for h in ([] if it["error"] else it["holds"]):
                    x = by_name.get(h.lower())
                    if x is it:
                        it["error"] = "the module cannot hold itself"
                    elif x is None or x["error"]:
                        it["error"] = "the module it holds, %r, is not applied: %s" % (h, (x or {}).get("error") or "no such module")
                    elif h.lower() in cont:
                        it["error"] = "the module %r already goes into the module %r: a module goes into one other module only" % (h, cont[h.lower()])
                    else:
                        cont[h.lower()] = it["name"]
                        continue
                    break
                if not it["error"]:
                    it["own"] = ([it["base_unit"]] if it.get("base_unit") else []) + [u for u in it["units"] if u != it.get("base_unit")]
                    twice = next((u for u in it["own"] if u in owner), None)
                    if twice is not None:
                        it["error"] = ("%s is already in the module %r: a unit can be in one module only (a module that builds on another "
                                       "names that module as its \"base\" and lists only what is added)" % (twice, owner[twice]))
                    else:
                        for u in it["own"]:
                            owner[u] = it["name"]
                changed = changed or bool(it["error"])
            for it in mods:                                     # a module that goes into itself by way of others
                if it["error"]:
                    continue
                seen, x = [it["name"]], cont.get(it["name"].lower())
                while x is not None and x not in seen:
                    seen.append(x)
                    x = cont.get(x.lower())
                if x == it["name"]:
                    it["error"] = "the modules %s go into each other in a circle: take one of them out" % " > ".join(seen + [x])
                    changed = True
            if not changed:
                break
        in_module = {u: it["name"] for it in mods if not it["error"] for u in it["own"]}
        # A module may lie inside an optional chapter, whole (a tool flange that is finished on the bench and then
        # mounted): every module of a chain with all its units. A module that is only partly inside, or one that is
        # to be built "first", cannot be followed: the optional chapter is then not applied and says why.
        chain_of = {}
        for it in mods:
            if not it["error"]:
                x, units, names = it, [], []
                while x is not None:
                    units += x["own"]
                    names.append(x["name"])
                    x = by_name.get(x["base_module"].lower()) if x.get("base_module") else None
                chain_of[it["name"]] = (units, names)
        taken = {}
        for it in self.items:
            k = it["rule"]["rule"]
            if it["error"]:
                continue
            if k in ("optional", "chapter"):
                mine = set(it["units"])
                this = "this optional chapter" if k == "optional" else "this chapter"
                inside = []
                for m in mods:
                    if m["error"] or not mine & set(m["own"]):
                        continue
                    units, names = chain_of[m["name"]]
                    out = [u for u in units if u not in mine]
                    cont = next((x["name"] for x in mods if not x["error"] and (x.get("base_module") or "").lower() == m["name"].lower()
                                 and not set(x["own"]) <= mine), None)
                    if out or cont:
                        it["error"] = ("the module %r is only partly in %s (%s is not in \"units\"): a module is built in one "
                                       "place, so list all of its units here, with the module it continues, or none" % (
                                           m["name"], this, out[0] if out else "the module %r that continues it" % cont))
                    elif m["rule"].get("when") == "first":
                        it["error"] = ("the module %r is to be built first (\"when\": \"first\"), but its parts belong to %s: "
                                       "take \"when\" out of the module rule; it is then built directly before this chapter" % (m["name"], this))
                    else:
                        inside.append(m)
                    if it["error"]:
                        break
                clash = next((u for u in it["units"] if u in taken), None)
                if it["error"]:
                    pass
                elif clash is not None:
                    it["error"] = "%s is already in the %schapter %r: a part is built in one place only" % (clash, taken[clash][1], taken[clash][0])
                else:
                    it["modules"] = [m["name"] for m in inside]
                    for u in it["units"]:
                        taken[u] = (str(it["rule"]["title"]).strip(), "optional " if k == "optional" else "")
            elif k == "action" and it["rule"].get("show"):
                names = {x["name"].lower() for x in mods}
                wrong = [x for x in it["rule"]["show"] if x.strip().lower() not in names]
                if wrong:
                    it["error"] = "\"show\" names %s, which is not the name of a module rule (the modules are: %s)" % (
                        ", ".join(repr(x) for x in wrong), ", ".join(x["name"] for x in mods) or "none")
        # "instead of": the optional chapter takes the place of a chapter that everybody builds, named by its title
        kept = {str(it["rule"]["title"]).strip().lower(): it for it in self.items if it["rule"]["rule"] == "chapter" and not it["error"]}
        for it in self.items:
            if it["rule"]["rule"] == "optional" and not it["error"] and "instead of" in it["rule"]:
                it["instead"] = kept.get(it["rule"]["instead of"].strip().lower())
                if it["instead"] is None:
                    it["error"] = "\"instead of\" names %r, which is not the title of a \"chapter\" rule (%s)" % (it["rule"]["instead of"], ", ".join(
                        repr(str(x["rule"]["title"]).strip()) for x in kept.values()) or "there is none")

    def of(self, *kinds):
        return [it for it in self.items if it["rule"]["rule"] in kinds and not it["error"]]

    def reset(self):
        for it in self.items:
            it["state"], it["note"] = None, ""

    @staticmethod
    def mark(it, ok, note=""):
        """A rule was followed (ok) or could not be; a failure is never overwritten by a later success."""
        if it is None or it["state"] == "not applied":
            return
        it["state"], it["note"] = ("applied" if ok else "not applied"), note


# ====================================================================== the planner
FAR_TEXT = "free over its own length only; no tried direction is free all the way out. Further out the way in passes through "
CLASS_OF = {"bearing": 0, "part": 1, "belt": 3, "pcb": 4}
CLASS_NAME = {0: "bearing", 1: "structure", 2: "mechanics", 3: "belt", 4: "board", 5: "cover"}


def unit3(v):
    v = np.asarray(v, dtype=np.float64)
    n = np.linalg.norm(v)
    return v / n if n > 0 else v


class Planner:
    def __init__(self, geo, parts, cache, rules=None):
        self.g = geo
        self.parts = parts
        self.U = geo.units
        self.up = unit3(parts["cadUp"])
        self.cad = cad_of(parts)
        self.cache = cache
        self.rules = rules or Rules(parts)
        self.start_rule = (self.rules.of("start") or [None])[-1]
        self.start_unit = self.start_rule["units"][0] if self.start_rule else None
        # ---- kinds
        self.kind, self.kind_fixes = {}, []
        for uid, u in self.U.items():
            fill = geo.fill(uid) if u["kind"] in ("motor", "coupler") else None
            k, why = correct_kind(u, fill, np.ptp(geo.raw[u["_mesh"]][0], axis=0).tolist() if u["kind"] == "pcb" else None)
            self.kind[uid] = k
            if why:
                self.kind_fixes.append({"unit": uid, "was": u["kind"], "now": k, "why": why})
        self.hard = {uid for uid in self.U if self.kind[uid] in HARDWARE}
        self.cover = {uid for uid, u in self.U.items() if is_cover(dict(u, kind=self.kind[uid]))}
        self.ids = sorted(self.U)
        self.idx = {uid: i for i, uid in enumerate(self.ids)}
        self.lo = np.array([geo.box[i][0] for i in self.ids])
        self.hi = np.array([geo.box[i][1] for i in self.ids])
        # ---- contacts
        if "contacts" in cache:
            self.contacts = {tuple(k.split("|")): v for k, v in cache["contacts"].items()}
        else:
            self.contacts = geo.contacts()
            cache["contacts"] = {"|".join(k): v for k, v in self.contacts.items()}
        self.touch = defaultdict(dict)
        for (a, b), (gap, shared) in self.contacts.items():
            self.touch[a][b] = (gap, shared)
            self.touch[b][a] = (gap, shared)
        # ---- a pulley or a coupler drawn with clearance on a motor's shaft sits on it: a concentric mate says so
        self.loose_bores = []
        for m in parts["mates"]:
            a, b = m["a"]["unit"], m["b"]["unit"]
            if m["type"] != 1 or a not in self.U or b not in self.U or b in self.touch[a]:
                continue
            if {self.kind[a], self.kind[b]} not in ({"motor", "pulley"}, {"motor", "coupler"}):
                continue
            gap = float(geo.man[a].min_gap(geo.man[b], 2.0 * LOOSE_BORE))
            if gap <= LOOSE_BORE:
                self.touch[a][b] = self.touch[b][a] = (gap, 0.0)
                self.loose_bores.append([a, b, round(gap, 3)])
        # ---- mates
        self.mates_of = defaultdict(list)
        for m in parts["mates"]:
            a, b = m["a"]["unit"], m["b"]["unit"]
            if a in self.U and b in self.U:
                self.mates_of[a].append((m, "a", b))
                self.mates_of[b].append((m, "b", a))
        # ---- fasteners
        self.fast = analyse_fasteners(geo, self.kind)
        self._dirs = {}
        self._companions()
        # the parts of an optional chapter are not there when the rest is built: a screw of the normal build that is
        # drawn through such a part too (a cover plate drawn where the tool sits) is grouped, planned and named by
        # the other parts of its stack alone. A screw that passes through nothing else is left as it is.
        opt = {u for it in self.rules.of("optional", "chapter") for u in it["units"]}
        for uid, f in (self.fast.items() if opt else ()):
            rest = [e for e in f["stack"] if e["unit"] not in opt]
            if uid in opt or not rest or len(rest) == len(f["stack"]):
                continue
            f["stack"] = rest
            if f["seat"] in opt:
                f["seat"] = rest[0]["unit"]
        # ... and the other way round, for the screws OF an optional chapter. Such a chapter is built against what is
        # there at its place in the manual. A part of a LATER chapter that is drawn where a part of the optional chapter
        # lies (the two share volume: the tool's coupler where the cover plate's coupler sits) is not there then and
        # never will be together with it: one or the other is built. The screw is grouped, planned and named without
        # it, and so it is without the parts of another optional chapter. A later part that shares no volume with the
        # chapter stays in the stack: the screw then waits for it in vain and the step says so.
        if opt:
            pos = {c: i for i, c in enumerate(self.chapter_order())}
            for it in self.rules.of("optional", "chapter"):
                mine = set(it["units"])
                solid = [u for u in it["units"] if u not in self.hard]

                def never_there(b):
                    if b in mine or b is None:
                        return False
                    return b in opt or (pos.get(self.U[b]["chapter"], -1) > pos.get(it["after"], len(pos))
                                        and any(self.touch[b].get(a, (1.0, 0.0))[1] > SAME_PLACE for a in solid))
                for uid in it["units"]:
                    f = self.fast.get(uid)
                    if f is None or self.kind[uid] != "fastener":
                        continue
                    rest = [e for e in f["stack"] if not never_there(e["unit"])]
                    if rest and len(rest) < len(f["stack"]):
                        f["stack"] = rest
                        if never_there(f["seat"]):
                            f["seat"] = rest[0]["unit"]
        self._same_screws()
        self.finfo, self.finfo_plain = {}, {}
        R = self.rules
        screw_rule = {}
        for it in R.of("screw"):
            for u in it["units"]:
                screw_rule.setdefault(clean_name(self.U[u]["file"]).lower(), it)
        head_rule = (R.of("screw heads") or [None])[-1]
        drawn = {float(it["rule"]["named"]): it for it in R.of("thread as drawn")}
        as_named = {float(it["rule"]["named"]): it for it in R.of("thread as named") if float(it["rule"]["named"]) not in drawn}
        self.fixed_rules = []                               # (rule record, followed?, note): settled when the model was read
        used_head, used_drawn = False, set()
        for uid, f in self.fast.items():
            if self.kind[uid] == "fastener" and f["mesh"] not in self.finfo:
                it = screw_rule.get(clean_name(self.U[uid]["file"]).lower())
                info = fastener_info(self.U[uid]["file"], f, it["rule"] if it else None,
                                     head_rule["rule"]["head"] if head_rule else None, tuple(drawn), tuple(as_named))
                self.finfo[f["mesh"]] = info
                self.finfo_plain[f["mesh"]] = fastener_info(self.U[uid]["file"], f)      # what the CAD alone says: for the questions
                used_head = used_head or (info["assumed"] and info["head"] is not None)
                if info["named_dia"] in drawn and abs(info["model_dia"] - info["named_dia"]) > 0.3:
                    used_drawn.add(info["named_dia"])
        for it in R.of("screw"):
            self.fixed_rules.append((it, True, ""))
        if head_rule:
            self.fixed_rules.append((head_rule, used_head, "" if used_head else "no screw in the model has a head type that was only guessed"))
        for named, it in drawn.items():
            self.fixed_rules.append((it, named in used_drawn, "" if named in used_drawn else
                                     "no screw file is named M%s and drawn with another shank" % fnum(named)))
        for it in R.of("thread as named"):
            named = float(it["rule"]["named"])
            self.fixed_rules.append((it, named in as_named, "" if named in as_named else "another rule says the M%s screws are what the model draws" % fnum(named)))
        self._insert_groups()
        self._screw_groups()
        # a "cover" that something else is clamped onto is a plate in a sandwich, not what closes the housing
        for uid in sorted(self.cover):
            for gi in self.stacks_with.get(uid, []):
                order = [m for m in self.sgroups[gi]["order"] if m not in self.hard]
                if uid in order and 0 < order.index(uid) < len(order) - 1:
                    self.cover.discard(uid)
                    self.kind_fixes.append({"unit": uid, "was": "cover (by its name)", "now": "plate in a screw stack",
                                            "why": "it is clamped between %s and %s by one set of screws, so it does not close anything" % (order[0], order[-1])})
                    break
        self._wrapped = {}
        self.after, self.lessons = {}, []
        # the parts of its own folder a bearing sits in or on: a housing that touches the rest of the assembly
        # only through its bearings reaches it through them (see supported, cluster_for)
        self.homes = {}
        for uid in self.ids:
            if self.kind[uid] == "bearing":
                own = [b for b in sorted(self.touch[uid]) if b not in self.hard and b not in self.cover and self.kind[b] not in ("belt", "bearing")
                       and self.U[b]["chapter"] == self.U[uid]["chapter"]]
                if own:
                    self.homes[uid] = own
        # ---- the owner's rules, as the planner uses them
        self.rule_after = defaultdict(set)                  # unit -> units that go on before it
        self.rule_after_item = {}
        for it in R.of("before"):
            for t in it["then"]:
                self.rule_after[t].update(it["first"])
                for f in it["first"]:
                    self.rule_after_item[(f, t)] = it
        self.rule_bench = {it["group"]: it for it in R.of("build") if it.get("group")}
        self.rule_leave = {u: it for it in R.of("build") if not it.get("group") for u in it["units"]}
        self.rule_pre = {u: it for it in R.of("pre-assembly") for u in it["units"]}
        self.rule_nolesson = {u: it for it in R.of("no lesson") for u in it["units"]}
        self.rule_belt = {}
        for it in R.of("belt"):
            for u in (it["units"] if it["units"] is not None else [x for x in self.U if self.kind[x] == "belt"]):
                if self.kind[u] == "belt":
                    self.rule_belt[u] = it
        self.rule_accept = defaultdict(list)
        for it in R.of("accept", "overlap meant"):
            for u in it["units"]:
                self.rule_accept[u].append(it)
        self.rule_name_unit, self.rule_name_file = {}, {}
        for it in R.of("name"):
            for u in it["units"]:
                (self.rule_name_unit if it["by_unit"] else self.rule_name_file)[u] = it
        self._screw_names()
        self.pinned = []                                    # Pin: unit sets of the mount steps the owner keeps: these stay bench builds
        self.early, self.belt_tries, self.belt_given_up = {}, Counter(), {}
        self.hold, self.belt_off = {}, {}                   # screw group -> belt it waits for; belts whose rule cannot be followed
        self.split_sides = any(it["rule"].get("split") for it in R.of("sides"))
        self._labels = None
        self.cluster_depth = 0
        self.sub_count = Counter()
        self.cluster_log = []
        self.reason_about = {}                              # reason of a pre-assembly -> (kind, the parts it names as joined)
        # ---- state
        self.mask = np.zeros(len(self.ids), dtype=bool)     # what is physically there in the current view
        self.todo = set()
        self.placed = {}                                    # uid -> index of the step record that placed it
        self.records = []
        self.shut_said = defaultdict(list)      # the warnings of shut_flag: text -> [(the units placed, the units it is about)]
        self.version = 0
        self._free_memo = {}
        self._dirs = {}
        self.log = []                                       # decisions worth reporting
        self.deferred_log = []
        self._general_rules()
        self._belt_holds()
        self._modules()
        self._sits = {}
        self.mod_open, self.mod_done, self.prep_chapters, self.opt_done = dict(self.mod_unit), {}, [], set()
        self.late_phase, self.late_wait, self.late_hit = True, set(), False

    # ------------------------------------------------------------------ nuts and washers
    def _companions(self):
        """Every nut and washer belongs to the screw whose axis runs through it, and goes on in the step of that screw: washers
        under the head travel with the screw, nuts (and washers) at its end come from the other side. They are taken out of the
        clamp stacks, which then hold the parts that are joined. Three exceptions: a washer BETWEEN two parts, or one round
        something that is not a screw, is a part like any other (kind "shim"); a nut that has no way in once the parts of its
        screw are together (a pocket that the next part closes) goes into its part like a heat-set insert (self.captive).
        Sets with_screw: nut or washer -> (screw, "head" | "end")."""
        self.with_screw, self.captive, self.pocket = {}, {}, set()
        small = sorted(u for u in self.U if self.kind[u] in ("nut", "washer"))
        if not small:
            return
        screws = [u for u in sorted(self.fast) if self.kind[u] == "fastener"]
        for u in small:
            c = (self.g.box[u][0] + self.g.box[u][1]) / 2
            best = None
            for sid in screws:
                f = self.fast[sid]
                v = c - f["under"]
                t = float(v @ f["axis"])
                off = float(np.linalg.norm(v - t * f["axis"]))
                if off < 0.7 and -2.0 <= t <= f["length"] + 4.0 and (best is None or off < best[0] - 1e-3):
                    best = (off, sid, t)
            if best is None:
                if self.kind[u] == "washer":
                    self.kind[u] = "shim"
                continue
            _, sid, t = best
            solid = [e for e in self.fast[sid]["stack"] if self.kind[e["unit"]] not in ("nut", "washer", "insert")]
            side = "end" if self.kind[u] == "nut" else "head"
            if solid and side == "head":
                first, last = min(solid, key=lambda e: e["t0"]), max(solid, key=lambda e: e["t1"])
                if t > first["t0"] + 0.2 and first is not last or t > last["t1"] - 0.2:
                    side = "end" if t > last["t1"] - 0.2 or (first is not last and t > last["t0"] + 0.2) else "head" if t < first["t1"] - 0.2 else None
            if side is None:
                self.kind[u] = "shim"                       # between two parts: it is one of the parts that are joined
                continue
            self.with_screw[u] = (sid, side)
        self.hard -= {u for u in small if self.kind[u] == "shim"}
        for sid in screws:
            f = self.fast[sid]
            rest = [e for e in f["stack"] if e["unit"] not in self.with_screw and self.kind[e["unit"]] != "nut"]
            if len(rest) < len(f["stack"]):
                f["stack"] = rest
            if f["seat"] is not None and f["seat"] not in [e["unit"] for e in rest]:
                f["seat"] = rest[0]["unit"] if rest else None
        for u, (sid, side) in sorted(self.with_screw.items()):
            solid = [e["unit"] for e in self.fast[sid]["stack"] if e["unit"] not in self.hard]
            if side == "head" or not solid:
                continue
            axis = self.fast[sid]["axis"]
            away = [d for d, _ in self.cand_dirs(u) if abs(float(d @ axis)) < 0.3]
            there = self._mask_of(solid)
            if away and all(self.first_blocker([u], d, there) is not None for d in away):
                self.pocket.add(u)                          # it cannot turn or fall sideways: no spanner
            if any(self.first_blocker([u], d, there) is None for d in [axis] + away):
                continue
            for b in sorted(solid, key=lambda x: (x not in self.touch[u], -self.touch[u].get(x, (0, 0.0))[1], x)):
                d = next((d for d, _ in [(axis, 0), (-axis, 0)] + [(a, 0) for a in away] if self.first_blocker([u], d, self._mask_of([b])) is None), None)
                if d is not None:
                    self.captive[u] = (b, d)
                    break
        for u in self.captive:
            del self.with_screw[u]

    def _mask_of(self, units):
        m = np.zeros(len(self.ids), dtype=bool)
        for u in units:
            m[self.idx[u]] = True
        return m

    def goes_along(self, u, inside):
        """Whether a piece of hardware that is not a screw goes along with a set of units: an insert (and a nut in its pocket)
        with its part, a nut or a washer with its screw."""
        return self.with_screw[u][0] in inside if u in self.with_screw else self.insert_host.get(u) in inside

    def _same_screws(self):
        """A file that holds every screw as a part of its own ("M3x8-1", "M3x8-2") has many meshes of one screw. Those of one
        name, apart from the number at its end, and of one measured shape count as one screw file."""
        seen = {}
        for uid in sorted(self.fast):
            f = self.fast[uid]
            if self.kind[uid] != "fastener":
                continue
            name = clean_name(self.U[uid]["file"]).lower()
            stem = re.sub(r"[ _.:()-]*\d*\)?$", "", name)
            key = (stem if named_size(name) is None else "%s %s" % (named_size(name), re.sub(r"\d", "", stem)), round(f["length"], 1), round(f["r_shank"], 2), round(f["r_head"], 2), round(f["head_height"], 2), f["headless"], f["recess"])
            f["mesh"] = seen.setdefault(key, f["mesh"])

    # ------------------------------------------------------------------ the owner's modules
    def closers(self):
        """The covers and the sleeves: what closes something, by its name."""
        return [u for u in self.ids if u not in self.hard and (u in self.cover or (
            self.kind[u] == "part" and re.search(r"(?<![a-z])(sleeve|shroud)", clean_name(self.U[u]["file"]), re.I)))]

    def motor_sets(self):
        """The motors that carry their own board: [{"motor", "units", "label"}]. What is screwed on such a motor through the
        board belongs to it (the board, a spacer or a sensor between them, the screws), and small parts that touch nothing
        else (a magnet on its shaft). Not a motor whose stack holds something of the housing: that one cannot be prepared."""
        found, opt = {}, {u for it in self.rules.of("optional", "chapter", "module") for u in list(it.get("units") or []) + [it.get("base_unit")]}
        for gr in self.sgroups:
            order = [m for m in gr["order"] if m not in self.hard]
            motors = [m for m in gr["members"] if self.kind.get(m) == "motor"]
            rest = [m for m in gr["members"] if m not in self.hard and m not in motors]
            if len(motors) != 1 or not rest or order[:1] != motors:
                continue
            m = motors[0]
            small = lambda u: self.kind[u] in ("pcb", "device", "sensor", "shim") or (self.kind[u] == "part" and u not in self.cover and self.g.vol[u] < self.g.vol[m])
            if any(self.kind[u] in ("pcb", "sensor") for u in rest) and all(small(u) for u in rest) and not opt & set(gr["members"]):
                e = found.setdefault(m, {"motor": m, "units": []})
                e["units"] += [u for u in rest + list(gr["units"]) if u not in e["units"]]
        out = []
        for m in sorted(found, key=lambda u: (self.U[u]["treeOrder"], u)):
            e = found[m]
            have = set(e["units"]) | {m}
            if any(len([x for x in found if u in found[x]["units"]]) > 1 for u in e["units"]) or any(
                    not set(self.sgroups[gi]["members"]) <= have | self.hard for u in e["units"] if u not in self.hard for gi in self.stacks_with.get(u, [])):
                continue                                    # a board that is screwed to something else too stays where that is
            for u in sorted(self.touch[m]):
                near = {b for b in self.touch[u] if b not in self.hard}
                if u not in have and u not in self.hard and u not in self.cover and self.kind[u] in ("part", "sensor") and near <= have and self.g.vol[u] < 0.05 * self.g.vol[m]:
                    e["units"].append(u)
            e["units"] += [u for u, h in sorted(self.insert_host.items()) if h in set(e["units"])]
            holds = [x for gi in self.stacks_with.get(m, []) for x in self.sgroups[gi]["order"] if x not in have and x not in self.hard]
            holds = holds or [x for x in sorted(self.touch[m], key=lambda x: -self.g.vol[x]) if x not in have and x not in self.hard]
            e["label"] = "%s%s" % (re.sub(r" \(unnamed in the CAD\)", "", self.label(m)), " for %s" % the(re.sub(r" \(unnamed in the CAD\)", "", self.label(holds[0]))) if holds else "")
            out.append(e)
        n = Counter(e["label"] for e in out)
        seen = Counter()
        for e in out:
            if n[e["label"]] > 1:
                seen[e["label"]] += 1
                e["label"] += " (%d of %d)" % (seen[e["label"]], n[e["label"]])
        return out

    def _general_rules(self):
        """The rules "motors" and "covers last" (mostly from the answers to the questions of a first plan) as the rules they
        stand for: a module per motor that carries its own board, an action, a "last" per cover or sleeve."""
        R = self.rules
        R.items = [it for it in R.items if not it.get("stands_for")]
        self.general = []                                   # (the general rule, what it became)
        for it in R.of("motors")[-1:]:
            sets, made = self.motor_sets(), []
            first = bool(it["rule"].get("calibrate"))
            for e in sets:
                made.append(R.add(dict({"rule": "module", "name": e["label"], "base": e["motor"], "units": e["units"]}, **({"when": "first"} if first else {})), it["source"], it["question"]))
            if first and sets:
                one = len(sets) == 1
                made.append(R.add({"rule": "action", "title": "Calibrate the motor%s" % ("" if one else "s"), "when": "first", "show": [e["label"] for e in sets],
                                   "text": "Connect %s to its driver board and calibrate it as the maker of the board describes. Do it now: nothing is attached to the shaft yet." % (
                                       "the motor" if one else "each motor")}, it["source"], it["question"]))
            for x in made:
                x["stands_for"] = it
            self.general.append((it, made, "the model has no motor that carries its own board"))
        for it in R.of("covers last")[-1:]:
            told = {u for x in R.of("module", "optional", "chapter") for u in list(x.get("units") or []) + [x.get("base_unit")]} | {u for x, made, _ in self.general for y in made for u in y["rule"].get("units", ())}
            told |= {u for x in R.of("last") for u in x["units"]}
            made = [R.add({"rule": "last", "part": u}, it["source"], it["question"]) for u in self.closers() if u not in told]
            for x in made:
                x["stands_for"] = it
            self.general.append((it, made, "the model has no cover or sleeve that could wait"))
        if any(made for _, made, _ in self.general):
            R.prepare()

    def _modules(self):
        """The owner's modules ("module" rules), action steps, parts that go on last and optional chapters, as the
        planner uses them. A module is checked against the geometry here; one that cannot be built as told is
        reported as not applied (with every module that continues it) and the plan stays as it was."""
        R = self.rules
        self.rule_last = {u: it for it in R.of("last") for u in it["units"]}
        self.rule_optional = R.of("optional", "chapter")      # the chapters of their own: optional ones, and those that everybody builds ("chapter")
        self.opt_units = {u: it for it in self.rule_optional for u in it["units"]}
        self.opt_only = {u for u, it in self.opt_units.items() if it["rule"]["rule"] == "optional"}     # not there for the rest of the manual
        self.opt_members = {}                               # screw group -> its stack without the optional parts
        for gi, gr in enumerate(self.sgroups if self.opt_units else []):
            if not any(u in self.opt_units for u in gr["units"]) and any(m in self.opt_units for m in gr["members"]):
                rest = {m for m in gr["members"] if m not in self.opt_units}
                if rest:
                    self.opt_members[gi] = rest
        self.module_fixed = []                              # (rule record, followed?, note): settled when the model was read
        self.mod_unit, self.tops, self.mod_named, self.actions = {}, [], {}, []
        self.nested = []                                      # modules that go into another module as a finished piece ("holds")
        rank = {id(it): i for i, it in enumerate(R.items)}
        reserved = {slug(c) for c in self.parts["chapters"]} | {slug(c) + "-mount" for c in self.parts["chapters"]} | {
            slug(g["file"]) for g in self.parts["groups"]}

        def chapter_id(name, prefix=""):
            cid = prefix + slug(name)
            if not prefix and (cid in reserved or re.search(r"-sub\d+$", cid) or cid.startswith(("prep-", "optional-", "chapter-", "module-"))):
                cid = "module-" + cid
            base, n = cid, 1
            while cid in reserved:
                n += 1
                cid = "%s-%d" % (base, n)
            reserved.add(cid)
            return cid
        todo, made = list(R.of("module")), {}
        while todo:
            progress = False
            for it in list(todo):
                bm = (it.get("base_module") or "").lower()
                if (bm and bm not in made) or any(h.lower() not in made for h in it["holds"]):
                    continue                                # the module it continues or holds comes later in the file
                todo.remove(it)
                progress = True
                inner = made.get(bm) if bm else None
                own = set(it["own"])
                own |= {u for u, (sid, _) in self.with_screw.items() if sid in own}      # the nuts and washers of its screws
                own = [u for u in self.ids if u in own]
                held = [made.get(h.lower()) for h in it["holds"]]
                gone = next((h for h, m in zip(it["holds"], held) if m is None), None)
                why = (("the module it continues, %r, is not applied" % it["base_module"]) if bm and inner is None
                       else ("the module it holds, %r, is not applied" % gone) if gone is not None else self._module_problem(it, own, inner, held))
                if why:
                    self.module_fixed.append((it, False, why))
                    made[it["name"].lower()] = None
                    continue
                units = set(own) | set(inner["all"] if inner else ()) | {u for m in held for u in m["all"]}
                title = str(it["rule"].get("title") or "").strip() or ("Build %s" if inner else "Prepare %s") % the(low_first(it["name"]))
                made[it["name"].lower()] = {
                    "name": it["name"], "it": it, "rank": rank[id(it)], "first": it["rule"].get("when") == "first", "title": title,
                    "inner": inner, "held": held, "own": own, "all": [u for u in self.ids if u in units], "base": it.get("base_unit"),
                    "chapter": chapter_id(it["name"])}
            if not progress:
                break
        good = [m for m in made.values() if m]
        continued = {id(m["inner"]) for m in good if m["inner"]}
        inside = {id(h) for m in good for h in m["held"]}
        self.mod_named = {m["name"].lower(): m for m in good}
        for m in sorted(good, key=lambda m: m["rank"]):
            if id(m) in continued:
                continue
            chain, x = [], m
            while x:
                chain.insert(0, x)
                x = x["inner"]
            m.update(chain=chain, set=set(m["all"]), solid=[u for u in m["all"] if u not in self.hard], rep=chain[0]["base"])
            if id(m) in inside:
                self.nested.append(m)
                continue
            self.tops.append(m)
            for u in m["all"]:
                self.mod_unit[u] = m
        for u, it in sorted(self.rule_last.items()):
            if u in self.mod_unit or u in self.opt_units:
                self.module_fixed.append((it, False, "%s is part of %s: it goes on where that is built, in the order found there" % (
                    u, "the module %r" % self.mod_unit[u]["name"] if u in self.mod_unit else "an optional chapter")))
                del self.rule_last[u]
        for it in R.of("action"):
            self.actions.append({"it": it, "rank": rank[id(it)], "chapter": None if "after" in it["rule"] else chapter_id(str(it["rule"]["title"]))})
        self.opt_chapter = {id(it): chapter_id(str(it["rule"]["title"]), it["rule"]["rule"] + "-") for it in self.rule_optional}

    def _module_problem(self, it, own, inner, held=()):
        """Why the units of a module rule cannot be built and moved as one body, in words the owner can act on; or None."""
        units = set(own) | set(inner["all"] if inner else ()) | {u for m in held for u in m["all"]}
        base = it.get("base_unit")
        if base is not None and base in self.hard:
            return "the base %s is a screw or an insert: a module starts with a part" % base
        for u in own:
            if self.kind[u] == "belt":
                return "%s is a belt: a belt goes on where its pulleys are, it cannot be part of a module" % u
            if self.kind[u] == "fastener":
                gr = self.sgroups[self.sgroup_of[u]]
                out = sorted(m for m in gr["members"] if m not in units)
                if not gr["members"]:
                    return "nothing was found around the shank of the screw %s, so the planner cannot tell what it holds: take it out of the module" % u
                if out:
                    return ("the screw %s also goes through %s, which is not in the module: add that to \"units\", or take the screw out "
                            "(it is then fitted where the module is mounted)" % (u, ", ".join(out[:3])))
            elif u in self.with_screw and not self.goes_along(u, units):
                return "%s goes on with the screw %s, which is not in the module" % (u, self.with_screw[u][0])
            elif u in self.hard and not self.goes_along(u, units):
                return "%s sits in %s, which is not in the module" % (u, self.insert_host.get(u) or "no part the planner could find")
        solid = [u for u in sorted(units) if u not in self.hard]
        comp, stack = {solid[0]}, [solid[0]]
        while stack:
            for b in self.touch[stack.pop()]:
                if b in units and b not in comp:
                    comp.add(b)
                    stack.append(b)
        loose = [u for u in solid if u not in comp]
        if loose:
            return ("%s %s nothing else of the module, so the planner cannot move the module as one body: add the part that joins "
                    "%s to the rest, or take %s out" % (", ".join(loose[:3]), "touches" if len(loose) == 1 else "touch",
                                                       "it" if len(loose) == 1 else "them", "it" if len(loose) == 1 else "them"))
        return None

    def sits_on_last(self, uid):
        """A cover or a board that sits on a part the owner wants on last ("last" rule) and that is still to come in this
        chapter: it touches it, or is drawn with a clearance of up to SITS_GAP to it (the lid at the end of a sleeve).
        It goes on after that part."""
        for b in sorted(self.rule_last):
            if b == uid or b not in self.todo:
                continue
            if b in self.touch[uid]:
                return True
            key = (uid, b)
            if key not in self._sits:
                (alo, ahi), (blo, bhi) = self.g.box[uid], self.g.box[b]
                near = not (np.any(alo > bhi + SITS_GAP) or np.any(ahi < blo - SITS_GAP))
                self._sits[key] = near and float(self.g.man[uid].min_gap(self.g.man[b], 2.0 * SITS_GAP)) <= SITS_GAP
            if self._sits[key]:
                return True
        return False

    def has_way(self, uid):
        """A free way in right now: for a part of a module that is not mounted yet, of the module as one body."""
        top = self.mod_open.get(uid)
        return bool(self.body_free(top) if top is not None else self.free_dirs(uid))

    def body_dirs(self, top):
        dirs = list(self.group_dirs(top["all"]))
        for d, src in self.cand_dirs(top["rep"]):
            if all(float(d @ e) <= 0.99 for e, _ in dirs):
                dirs.append((d, src))
        return dirs

    def body_free(self, top):
        """Candidate directions along which the whole module is free in the current view (memo per view state)."""
        key = ("module", top["name"], self.version)
        if key not in self._free_memo:
            self._free_memo[key] = [(d, src) for d, src in self.body_dirs(top) if self.first_blocker(top["all"], d, self.mask) is None]
        return self._free_memo[key]

    def whole(self, units):
        """The units, with every module one of them belongs to complete: a module is never torn apart."""
        inside = set(units)
        for u in units:
            t = self.mod_open.get(u)
            if t is not None:
                inside |= t["set"]
        return [u for u in self.ids if u in inside] if len(inside) != len(set(units)) else units

    def keep_modules(self, bset, add):
        """A bench build holds a module whole or not at all: complete the ones it holds a part of (add), or leave them
        out with the screws that depend on them."""
        inside = set(bset)
        for t in self.tops + self.nested:
            if self.mod_open.get(t["rep"]) is t and inside & t["set"] and not t["set"] <= inside:
                inside = inside | t["set"] if add else inside - t["set"]
        if inside == set(bset):
            return bset
        if not add:
            inside = self.hardware_of(inside)
        return [u for u in self.ids if u in inside]

    def want_module(self, chap, top, uid, why, depth, chain):
        """want() for a part of a module of the owner: the module arrives as one piece where the first of its parts
        would have gone. The part asked for must have something to rest on; the way in, what would be trapped and
        what has to go on first are judged for the whole body."""
        body, inside = top["all"], top["set"]
        chain2 = chain + tuple(u for u in top["solid"] if u not in chain)
        first = sorted({b for u in body for b in self.after.get(u, ()) if b not in inside})
        for b in [b for b in first if b not in self.hard]:
            if b not in self.placed and (b in chain or depth >= 5 or not self.want(
                    chap, b, why="placed before the %s, which would close its way in (the owner's rule, or found by the first planning pass)" % top["name"],
                    depth=depth + 1, chain=chain2)):
                return False
        if any(b in self.hard and b not in self.placed for b in first):
            return False
        if uid not in self.mod_open:
            return uid in self.placed
        if not self.supported(uid) or not self.body_free(top):
            return False
        for _ in range(6):
            captive = []
            trapped = self.would_trap(body, self.scope, captive)
            for x in captive:
                # (not a cover or a board: against a whole body those are "captive" because they close it; they go on after it)
                if x in self.todo and x not in chain2 and depth < 5 and self.klass(x) < 4:
                    self.want(chap, x, why="placed before the %s, which holds it captive" % top["name"], depth=depth + 1, chain=chain2)
            if not trapped:
                break
            x = trapped[0]
            if depth >= 5 or x in chain2:
                return False
            if x in self.hard:
                missing = [m for m in self.sgroups[self.sgroup_of[x]]["members"] if m not in self.hard and m not in self.placed]
                if not missing or any(m in chain2 or m not in self.todo for m in missing):
                    return False
                for m in missing:
                    if not self.want(chap, m, why="placed before the %s, which would close the way in of the screws that hold it" % top["name"],
                                     depth=depth + 1, chain=chain2):
                        return False
                if x not in self.placed:
                    return False
                continue
            if not self.want(chap, x, why="pulled in before the %s, which would shut it in" % top["name"], depth=depth + 1, chain=chain2):
                return False
        else:
            return False
        if uid not in self.mod_open:
            return uid in self.placed
        if not self.body_free(top):
            return False
        base = why or "%s%s, designer's tree position %d" % (
            "overdue from an earlier chapter; " if uid in self.overdue else "", CLASS_NAME[self.klass(uid)], self.U[uid]["treeOrder"])
        done = self.pre_assemble(chap, uid, base)
        if done is None:
            return False
        if done or uid not in self.mod_open:
            return True
        self.mount_module(chap, top, uid, base)
        return True

    def mount_module(self, chap, top, uid, why, forced=None, first=False):
        """Build the chapters of a module (each on an empty bench, the one that continues another on what that one
        built) and mount the result in `chap` as one rigid body, where the part `uid` of it was wanted."""
        body = top["all"]
        for u in body:
            self.mod_open.pop(u, None)
        saved = (self.mask, self.todo, self.eligible, self.scope, self.bench_now)
        self.cluster_depth += 1                             # no pre-assembly chapters inside a module
        view, prev, ids = np.zeros(len(self.ids), dtype=bool), None, []
        host = next(c for c in self.chapters + self.prep_chapters if c["id"] == chap)
        for lvl in top["chain"]:
            cid = lvl["chapter"]
            ch = {"id": cid, "title": lvl["title"], "context": [prev["chapter"]] if prev else [], "bench": True, "module": lvl["name"],
                  "designer": self.U[top["rep"]]["chapter"], "result": lvl["name"], "rank": lvl["rank"]}
            if host.get("optional"):                        # built for an optional chapter only: optional with it, on the same condition
                ch["optional"] = host["optional"]
            if any(c is host for c in self.prep_chapters):  # it goes into a module of the preparation phase: before that one
                ch["rank"] = min(lvl["rank"], host["rank"] - 0.5)
                self.prep_chapters.append(ch)
            elif lvl["first"]:
                self.prep_chapters.append(ch)
            else:
                self.chapters.insert(next(i for i, c in enumerate(self.chapters) if c["id"] == chap), ch)
            self.reset_view(view.copy())
            self.bench_now = True
            mine = list(lvl["own"])
            for h in lvl["held"]:                           # finished pieces that go into this one: each arrives whole
                for u in h["all"]:
                    self.mod_open[u] = h
                mine += h["all"]
            self.eligible = set(mine)
            self.scope = list(mine)
            solid = [u for u in mine if u not in self.hard]
            if prev is None:
                self.run_chapter(cid, solid, can_defer=False, root=lvl["base"], root_why="the module %s starts with it (the owner's rule)" % lvl["name"])
            else:
                self.record(cid, "start", prev["all"], None, 0.0, "appear", False,
                            "the module %s continues the %s (the owner's rule)" % (lvl["name"], prev["name"]), [], [], None, move=True,
                            extra={"group": None, "bench": prev["chapter"], "name": prev["name"], "module": prev["name"]})
                self.run_chapter(cid, solid, can_defer=False)
            view = self.mask.copy()
            for u in mine:
                view[self.idx[u]] = view[self.idx[u]] or u in self.placed
            prev = lvl
            ids.append(cid)
        self.cluster_depth -= 1
        mask, todo, self.eligible, self.scope, self.bench_now = saved
        self.reset_view(mask)
        self.todo = {u for u in todo if u not in self.placed}
        built = [u for u in body if u in self.placed]
        ctx = host["context"]
        ctx.extend(c for c in ids if c not in ctx)
        self.mod_done[top["name"]] = {"chapters": ids, "mounted_in": chap}
        extra = {"group": None, "bench": ids[-1], "name": top["name"], "module": top["name"], "root": top["rep"]}
        flags = []
        if first or not self.mask.any():
            self.record(chap, "start", built, None, 0.0, "appear", False, why, flags, [], None, move=True, extra=extra)
        else:
            self.lay_belts_before(chap, built)
            attach = [b for b in self.partners(built) if b not in self.hard][:3]
            if forced == "unsupported":
                flags.append("UNSUPPORTED: touches nothing that is already placed")
            pick = self.pick_dir(built, self.body_dirs(top), self.mask)
            if pick["blockers"]:
                flags.append("BLOCKED in every tried direction; least bad shown: " + ", ".join(
                    "%s at %.0f mm" % kv for kv in sorted(pick["blockers"].items(), key=lambda kv: kv[1])[:4]))
            if forced == "traps":
                shut = self.would_trap(built, self.scope)[:6]
                if shut:
                    flags.append(self.shut_flag(built, shut))
            if pick["far"]:
                flags.append(FAR_TEXT + ", ".join("%s at %.0f mm" % kv for kv in sorted(pick["far"].items(), key=lambda kv: kv[1])[:4]))
            dist = self.travel(built, pick["d"], pick["engage"])
            dist, hit = self.clear_start(built, pick["d"], dist, self.mask)
            if hit:
                flags.append("start pose overlaps %s" % ", ".join(hit[:3]))
            self.record(chap, "mount", built, pick["d"], dist, "slide", False,
                        "%s; the %s is a module of the owner: prepared earlier and brought in as one rigid body; direction: %s" % (why, top["name"], pick["src"]),
                        flags, attach, pick["src"], move=True, extra=dict(extra, blockers=sorted(pick["blockers"])))
        self.todo -= set(built)
        self.flush(chap)
        solid = [u for u in built if u not in self.hard]
        if not first:
            self.tie(chap, solid)
        for u in solid:
            self.continue_stacks(chap, u)
        self.belts_now(chap)

    def link_contexts(self):
        """A step that moves parts built elsewhere must have every chapter that built or moved them in its chapter's
        context (the readers hide them there until that step). Modules nest: a module is mounted into a bench build,
        the bench build onto the rest; the chapter of the second mount needs the module's chapters too."""
        ch = {c["id"]: c for c in self.chapters}
        pos = {c["id"]: i for i, c in enumerate(self.chapters)}
        seen = defaultdict(list)
        for r in self.records:
            if r.get("move"):
                need = {c for u in r["units"] for c in seen[u] if c != r["chapter"]}
                ctx = ch[r["chapter"]]["context"]
                ctx.extend(sorted((c for c in need if c not in ctx), key=pos.get))
            for u in r["units"]:
                if r["chapter"] not in seen[u]:
                    seen[u].append(r["chapter"])

    def optional_after(self, dch):
        """The owner's chapters of their own that follow the designer chapter `dch`, built here against what is there now.
        An optional one is taken away again: no later chapter shows it or is checked against it. One that everybody
        builds ("chapter") stays. An optional one that is built "instead of" such a chapter is built without that
        chapter's parts: they are not there for its checks, and its context leaves out the chapters that list them."""
        for it in self.rule_optional:
            if it["after"] != dch or id(it) in self.opt_done:
                continue
            self.opt_done.add(id(it))
            r = it["rule"]
            keep, other = r["rule"] == "chapter", it.get("instead")
            if other is not None and id(other) not in self.opt_done:      # the chapter is built all the same, as any optional chapter is
                Rules.mark(it, False, "the chapter %r, whose place it takes, comes later in the manual: an optional chapter can only take the place "
                                      "of what is built before it. Nothing is taken away for it" % str(other["rule"]["title"]).strip())
                other = None
            units = [u for u in self.ids if u in set(it["units"]) and u not in self.placed]
            cid = self.opt_chapter[id(it)]
            away = set(other["units"]) if other is not None else set()
            without = list(dict.fromkeys(x["chapter"] for x in self.records if away.intersection(x["units"])))
            ch = {"id": cid, "title": str(r["title"]).strip(), "context": [c["id"] for c in self.chapters if not c.get("optional") and c["id"] not in without],
                  "designer": dch, "bench": False}
            if not keep:
                ch["optional"] = str(r["condition"]).strip()
            if without:
                ch["instead of"] = without
            self.chapters.append(ch)
            saved = (self.mask.copy(), self.eligible, self.scope, self.overdue, self.todo)
            if away:                                        # what it takes the place of is not there while it is built
                mask = self.mask.copy()
                mask[[self.idx[u] for u in away]] = False
                self.reset_view(mask)
            self.eligible, self.scope, self.overdue, self.opt_now = set(units), list(units), set(), True
            self.run_chapter(cid, [u for u in units if u not in self.hard], can_defer=False)
            self.opt_now = False
            for u in units:
                if u in self.placed or self.kind[u] != "fastener":
                    continue
                gi = self.sgroup_of[u]
                self.place_screws(cid, gi, [x for x in self.sgroups[gi]["units"] if x not in self.placed and x in self.eligible])
                self.records[-1]["flags"].append("FORCED: not everything these screws go through is there in this optional chapter (missing: %s)" % ", ".join(
                    m for m in sorted(self.sgroups[gi]["members"]) if not self.mask[self.idx[m]]))
            mask, self.eligible, self.scope, self.overdue, self.todo = saved
            self.reset_view(self.mask.copy() if keep else mask)       # everybody builds it: its parts stay
            Rules.mark(it, True)

    # ------------------------------------------------------------------ names
    def _screw_names(self):
        """What each screw file is called in the steps and in the parts list: finfo[mesh]["shown"]. It is the size
        ("M3\u00d78"), unless another screw file with other geometry reads as the same size: then the two are told apart
        by what was measured, in this order: the head type, the head's height, the head's diameter, the length and
        the diameter as drawn; the CAD file name only when none of these differs. A "name" rule of the owner wins."""
        one, named = {}, {}
        for uid, f in self.fast.items():
            if self.kind[uid] != "fastener":
                continue
            one.setdefault(f["mesh"], uid)
            if uid in self.rule_name_file:
                named[f["mesh"]] = str(self.rule_name_file[uid]["rule"]["name"]).strip()
        groups = defaultdict(list)
        for m, info in self.finfo.items():
            info["shown"] = named.get(m) or info["size"] + (" set" if info["head"] == "set screw" else "")
            if m not in named and m in one:
                groups[info["size"]].append(m)
        self.names_told_apart = []
        for size, ms in sorted(groups.items()):
            if len(ms) < 2:
                continue
            facts = {}
            for m in ms:
                info, f = self.finfo[m], self.fast[one[m]]
                head = HEAD_WORD.get(info["head"] or "socket head cap", info["head"])
                facts[m] = [" " + head if head else "",
                            " (head %s mm high)" % fnum(round(f["head_height"], 1)),
                            " (head %s mm wide)" % fnum(round(2 * f["r_head"], 1)),
                            " (drawn %s mm long)" % fnum(round(f["length"], 1)),
                            " (drawn %s mm thick)" % fnum(round(2 * f["r_shank"], 1)),
                            " (%s)" % clean_name(self.U[one[m]]["file"])]
            add = tell_apart(ms, facts)
            for m in ms:
                add[m] = (" set" if self.finfo[m]["head"] == "set screw" and " set" not in add[m] else "") + add[m]
                self.finfo[m]["shown"] = size + add[m]
            self.names_told_apart.append({"name": size, "files": {clean_name(self.U[one[m]]["file"]): size + add[m] for m in ms}})

    def label(self, uid):
        """What the manual calls a unit: the owner's name for it (a "name" rule), else the readable form of
        its CAD file name. Two different files that would read the same are told apart by their chapter."""
        if self._labels is None:
            base, files = {}, defaultdict(set)
            for u in self.ids:
                f = self.U[u]["file"]
                if f in base:
                    continue
                if u in self.rule_name_file:
                    base[f] = str(self.rule_name_file[u]["rule"]["name"]).strip()
                    continue
                base[f] = (self.finfo[self.fast[u]["mesh"]]["label"] if self.kind[u] == "fastener" else unit_label(f, self.kind[u]))
                files[base[f]].add(f)
            for name, fs in files.items():
                if len(fs) < 2 or len(self.parts["chapters"]) < 2:
                    continue                                # with one chapter its name tells nothing apart
                for f in fs:                                # the same words for different files: say where each belongs
                    chaps = {self.U[u]["chapter"] for u in self.ids if self.U[u]["file"] == f}
                    if len(chaps) != 1:
                        continue
                    where = chapter_title(chaps.pop())
                    where = where if re.match(r"^[A-Z0-9]{2}", where) else where[:1].lower() + where[1:]
                    tail = " (unnamed in the CAD)"
                    base[f] = ("%s of the %s%s" % (name[:-len(tail)], where, tail) if name.endswith(tail) else "%s of the %s" % (name, where))
            # still one name for different geometry: told apart by what was measured (the longest side), else by the CAD file name
            again = defaultdict(list)
            for f in sorted(f for fs in files.values() for f in fs):        # the files the owner did not name
                again[base[f]].append(f)
            for name, fs in again.items():
                one = {f: next(u for u in self.ids if self.U[u]["file"] == f) for f in fs}
                if len(fs) < 2 or any(self.kind[u] == "fastener" for u in one.values()) or len({self.U[u]["_mesh"] for u in one.values()}) < 2:
                    continue
                side = lambda f: float(np.ptp(self.g.raw[self.U[one[f]]["_mesh"]][0], axis=0).max())
                facts = {f: [" (%s mm long)" % fnum(round(side(f))), " (%s)" % clean_name(f)] for f in fs}
                add = tell_apart(fs, facts)
                for f in fs:
                    base[f] = name + add[f]
                self.names_told_apart.append({"name": name, "files": {clean_name(f): base[f] for f in fs}})
            self._labels = base
        if uid in self.rule_name_unit:
            return str(self.rule_name_unit[uid]["rule"]["name"]).strip()
        return self._labels[self.U[uid]["file"]]

    def names(self, units, limit=3):
        """Readable names of some units, each once: "the housing, the motor holder and 2 more"."""
        seen = list(dict.fromkeys(the(self.label(u)) for u in units if u in self.U))
        if len(seen) > limit:
            seen = seen[:limit] + ["%d more" % (len(seen) - limit)]
        return join_names(seen)

    def cluster_name(self, units, root):
        """What a pre-assembly is called: its largest part with what is joined to it."""
        each = Counter(self.label(u) for u in units if u not in self.hard and u != root)
        others = list(each)
        if not others:
            return self.label(root)
        if len(others) <= 2:
            return "%s with %s" % (self.label(root), join_names([the(o) + (" (%d of them)" % each[o] if each[o] > 1 else "") for o in others]))
        return "%s with %d more parts" % (self.label(root), len(others))

    def readable(self, text):
        """A sentence the planner built with unit ids, with the ids replaced by what the manual calls them."""
        said = []
        for uid in sorted(self.U, key=len, reverse=True):
            if uid in text:
                text = text.replace(uid, the(self.label(uid)))
                said.append(the(self.label(uid)))
        for name in sorted(set(said), key=len, reverse=True):       # two units of one name: not "the bearing and the bearing"
            for n in range(min(said.count(name), 6), 1, -1):
                text = text.replace(" and ".join([name] * n), "%s (%d of them)" % (name, n))
        return text

    # ------------------------------------------------------------------ belts as rigid rings
    def belt_axis(self, uid):
        """The pulley axis of a belt: the direction in which its loop is thinnest."""
        pts = self.g.points(uid)
        _, v = np.linalg.eigh(np.cov((pts - pts.mean(0)).T))
        return unit3(v[:, 0])

    def belt_ring(self, uid, mask):
        """The belt as a rigid ring, slid along its pulley axis both ways over its own width plus the usual
        clearance, against what `mask` holds. -> [(direction, {blocker: distance})] for the two ways; a way
        is open when its dict is empty. The pulleys the belt runs round do not count: a slack belt goes over
        a flange."""
        axis = self.belt_axis(uid)
        own = {b for b in self.wrapped(uid) if self.kind[b] == "pulley"}
        out = []
        for sgn in (1.0, -1.0):
            d = axis * sgn
            reach = self.reach_of([uid], d)
            hits = {}
            for b in self.near([uid], d, reach, mask):
                if b in own:
                    continue
                t = self.g.blocked_at(uid, d, reach, b)
                if t is not None:
                    hits[b] = t
            out.append((d, hits))
        return out

    def belt_mode(self, uid):
        it = self.rule_belt.get(uid) if uid not in self.belt_off else None
        return it["rule"]["when"] if it else None

    def _belt_holds(self):
        """Belt rules that make screws wait for the belt: the motor's mounting screws ("with motor") or the
        screws of the driven pulley ("before driven pulley")."""
        self.hold, self.belt_fixed, self.belt_driven = {}, [], {}
        for b, it in sorted(self.rule_belt.items()):
            when = it["rule"]["when"]
            if when not in ("with motor", "before driven pulley") or b in self.belt_off:
                continue
            gis, why, driven = self.belt_screws(b, when)
            if driven is not None:
                self.belt_driven[b] = driven
            if not gis:
                self.belt_fixed.append((it, False, why))
            for gi in gis:
                self.hold[gi] = b

    def belt_screws(self, b, when):
        """The screw groups that would wait for belt b under "with motor" or "before driven pulley", and, when there
        are none, why the CAD does not allow that way of fitting it. -> (screw groups, reason, driven pulleys or None)"""
        wraps = self.wrapped(b)
        motors = [m for m in wraps if self.kind[m] == "motor"]
        if when == "with motor":
            gis = [gi for m in motors for gi in self.stacks_with.get(m, [])
                   if len([x for x in self.sgroups[gi]["members"] if x not in self.hard]) >= 2
                   and not any(self.klass(x) >= 4 for x in self.sgroups[gi]["members"] if x not in self.hard)]
            return gis, "no motor with mounting screws is among what %s runs round" % self.label(b), None
        on_shaft = {x for m in motors for x in self.touch[m]}
        driven = [x for x in wraps if self.kind[x] == "pulley" and x not in on_shaft]
        gis = [gi for x in driven for gi in self.stacks_with.get(x, [])]
        why = ("%s has no separate driven pulley in the CAD" % cap(self.label(b)) if not driven else
               "the driven pulley of %s (%s) has no screws in the CAD, so nothing is bolted down later" % (self.label(b), self.names(driven)))
        return gis, why, driven

    def belt_cannot(self, b, when):
        """Why belt b cannot be fitted "with motor" or "before driven pulley" in the plan as it stands, or None
        when nothing known speaks against it. Read from the CAD (belt_screws) and from where the plan puts the
        screws that would have to wait for the belt: screws of an earlier chapter (a bench build, a pre-assembly)
        go in before the belt can be there, so they cannot wait for it. The same test the rule is judged by."""
        gis, why, driven = self.belt_screws(b, when)
        if not gis:
            return why
        came, chap = {}, {}
        for i, r in enumerate(self.records):
            for u in r["units"]:
                if u not in came:
                    came[u], chap[u] = i, r["chapter"]
        if b not in came:
            return None

        def can_wait(gi):
            return all(u in came and (came[u] > came[b] or chap[u] == chap[b]) for u in self.sgroups[gi]["units"])
        if when == "with motor":
            if all(can_wait(gi) for gi in gis):
                return None
            return ("the motor that drives %s is screwed down in an earlier chapter (a bench build or a pre-assembly), where the belt's "
                    "other pulley does not exist yet" % self.label(b))
        bolted = False
        for x in driven or []:
            bolt = [gi for gi in self.stacks_with.get(x, []) if gi in gis
                    and max([came.get(m, -1) for m in self.sgroups[gi]["members"] if m not in self.hard] or [-1]) == came.get(x)]
            if bolt and all(can_wait(gi) for gi in bolt):
                return None
            bolted = bolted or bool(bolt)
        if not bolted:
            return ("no screws bolt the driven pulley of %s down by itself: the screws through it wait for another part that "
                    "comes later" % self.label(b))
        return ("the driven pulley of %s is bolted down in an earlier chapter (a bench build or a pre-assembly), before the belt's "
                "other pulley exists" % self.label(b))

    def lay_belts_before(self, chap, units, force=False):
        """Belts that would be closed in once `units` are on are laid loosely in place first."""
        inside = set(units)
        for b, x in sorted(self.early.items()):
            if x in inside and b not in self.placed and b not in inside and (force or b in self.eligible):
                mask0 = self.mask.copy()
                self.record(chap, "belt", [b], None, 0.0, "appear", False,
                            "laid in before %s arrives: after that the belt, as a rigid ring, has no way along its pulley axis" % x,
                            [], [a for a in self.partners([b]) if a not in self.hard][:3],
                            extra={"wraps": [w for w in self.wrapped(b) if self.kind[w] == "pulley"], "mask": mask0, "early": x})
                self.todo.discard(b)

    def learn_belts(self):
        """After a pass: every belt is tried as a rigid ring. One that is closed in both ways at its step is
        planned again, laid in before the part or sub-assembly that closes the way which closes last; when no
        earlier place is free either it goes back where it was and is flagged. -> True: plan again."""
        arrive, again = {}, False
        for i, r in enumerate(self.records):
            if r["kind"] == "belt":
                b = r["units"][0]
                sides = self.belt_ring(b, r["mask"])
                closed = all(hits for _, hits in sides)
                if closed and b not in self.belt_given_up and self.belt_mode(b) in (None, "before housing"):
                    best = None
                    for _, hits in sides:
                        first = min(hits, key=lambda x: (arrive.get(x, -1), hits[x], x))
                        if best is None or arrive.get(first, -1) > best[0]:
                            best = (arrive.get(first, -1), first)
                    t, x = best
                    if t >= 0 and self.records[t]["kind"] == "screws":      # before the part those screws hold
                        members = [m for m in self.sgroups[self.records[t]["sgroup"]]["members"] if m not in self.hard and m in arrive]
                        if members:
                            x = max(members, key=lambda m: (arrive[m], m))
                            t = arrive[x]
                    if t < 0 or self.records[t]["kind"] == "first" or self.early.get(b) == x or self.belt_tries[b] >= 3:
                        self.belt_given_up[b] = "no earlier step was found where it is free"
                        again = again or b in self.early
                        self.early.pop(b, None)
                    else:
                        self.early[b] = x
                        self.belt_tries[b] += 1
                        again = True
            for u in r["units"]:
                arrive[u] = i
        return again

    # ------------------------------------------------------------------ hardware groups
    def _screw_groups(self):
        groups = []
        for uid in sorted(self.fast, key=lambda x: (self.U[x]["treeOrder"], x)):
            f = self.fast[uid]
            if self.kind[uid] != "fastener":
                continue
            stack = [e["unit"] for e in f["stack"]]
            seat = f["seat"]
            anchor = max(f["stack"], key=lambda e: e["t1"])["unit"] if f["stack"] else None
            if anchor is not None and self.kind[anchor] == "insert" and self.insert_host.get(anchor):
                anchor = self.insert_host[anchor]            # screws into the inserts of one part belong together
            if seat is not None and self.kind[seat] == "insert" and self.insert_host.get(seat):
                seat = self.insert_host[seat]
            for gr in groups:
                if gr["mesh"] == f["mesh"] and gr["seat"] == seat and gr["anchor"] == anchor and float(gr["axis"] @ f["axis"]) > 0.985:
                    gr["units"].append(uid)
                    gr["members"].update(stack)
                    if len(stack) > len(gr["order"]):
                        gr["order"] = stack[::-1]
                    break
            else:
                groups.append({"units": [uid], "mesh": f["mesh"], "axis": f["axis"], "seat": seat, "anchor": anchor,
                               "members": set(stack), "order": stack[::-1]})
        self.sgroups = groups
        self.sgroup_of = {}
        self.stacks_with = defaultdict(list)
        for gi, gr in enumerate(groups):
            for uid in gr["units"]:
                self.sgroup_of[uid] = gi
            for mbr in gr["members"]:
                self.stacks_with[mbr].append(gi)

    def _insert_groups(self):
        self.insert_host, self.insert_out = {}, {}
        used_by = {}
        for sid, f in self.fast.items():
            for e in f["stack"]:
                if self.kind.get(e["unit"]) == "insert":
                    used_by[e["unit"]] = sid
        for uid in self.fast:
            if self.kind[uid] != "insert":
                continue
            best, score = None, (-1, 0)
            for b, (gap, shared) in self.touch[uid].items():
                if b in self.hard:
                    continue
                s = (shared, -gap)
                if s > score:
                    best, score = b, s
            self.insert_host[uid] = best
            if uid in used_by:
                self.insert_out[uid] = -self.fast[used_by[uid]]["axis"]       # it goes in the way its screw goes in
        self.insert_user = used_by
        for uid in sorted(u for u in self.U if self.kind[u] == "nut" and u not in self.with_screw):
            if uid in self.captive:
                self.insert_host[uid], self.insert_out[uid] = self.captive[uid]
            else:                                           # a nut without a screw: it goes with the part it touches most
                near = [b for b in self.touch[uid] if b not in self.hard]
                self.insert_host[uid] = max(near, key=lambda b: (self.touch[uid][b][1], -self.touch[uid][b][0], b)) if near else None

    # ------------------------------------------------------------------ directions
    def cand_dirs(self, uid):
        if uid in self._dirs:
            return self._dirs[uid]
        out = []

        def add(d, src):
            d = unit3(d)
            if not np.isfinite(d).all() or np.linalg.norm(d) < 0.5:
                return
            for e, _ in out:
                if float(e @ d) > 0.99:
                    return
            if len(out) < MAX_DIRS:
                out.append((d, src))
        for m, side, _ in self.mates_of[uid]:
            if m["type"] == 1:
                add(m[side]["dir"], "mate axis")
                add(-np.array(m[side]["dir"]), "mate axis")
        rot = self.g.mat[uid][:3, :3]
        axes = range(3)
        if self.kind[uid] == "shim":                        # a washer goes on along its hole, never from the side
            axes = [min(axes, key=lambda c: np.ptp(self.g.points(uid) @ rot[:, c]))]
        for c in axes:
            add(rot[:, c], "own axis")
            add(-rot[:, c], "own axis")
        if self.kind[uid] == "shim":
            self._dirs[uid] = out
            return out
        for m, side, _ in self.mates_of[uid]:
            if m["type"] in (0, 5):
                add(m[side]["dir"], "mate face")
                add(-np.array(m[side]["dir"]), "mate face")
        add(self.up, "up")
        add(-self.up, "down")
        self._dirs[uid] = out
        return out

    def group_dirs(self, units):
        inside = set(units)
        out = []

        def add(d, src):
            d = unit3(d)
            for e, _ in out:
                if float(e @ d) > 0.99:
                    return
            out.append((d, src))
        for uid in units:
            for m, side, other in self.mates_of[uid]:
                if other not in inside and m["type"] == 1:
                    add(m[side]["dir"], "mate axis")
                    add(-np.array(m[side]["dir"]), "mate axis")
        big = max(units, key=lambda x: self.g.vol[x])
        rot = self.g.mat[big][:3, :3]
        for c in range(3):
            add(rot[:, c], "own axis")
            add(-rot[:, c], "own axis")
        add(self.up, "up")
        return out[:MAX_DIRS]

    # ------------------------------------------------------------------ judge wrappers
    def near(self, units, d, reach, mask):
        lo = np.min([self.g.box[u][0] for u in units], axis=0)
        hi = np.max([self.g.box[u][1] for u in units], axis=0)
        s = d * reach
        sel = mask & np.all((self.lo <= np.maximum(hi, hi + s) + 0.01) & (self.hi >= np.minimum(lo, lo + s) - 0.01), axis=1)
        inside = set(units)
        ids = [self.ids[i] for i in np.nonzero(sel)[0] if self.ids[i] not in inside and self.kind[self.ids[i]] != "belt"]
        t = set()
        for u in units:
            t.update(self.touch[u])
        ids.sort(key=lambda b: (b not in t, b in self.hard))        # likely blockers first
        return ids

    def reach_of(self, units, d):
        lo, hi = self.g.extent(units, d)
        return float(hi - lo) + CLEAR_EXTRA

    def first_blocker(self, units, d, mask, only=None, extra=0.0):
        """(blocker, distance, moving unit) of the first present unit in the way, or None.
        `extra` lengthens the tested path beyond the unit's own length + CLEAR_EXTRA."""
        reach = self.reach_of(units, d) + extra
        for b in (only if only is not None else self.near(units, d, reach, mask)):
            for a in units:
                t = self.g.blocked_at(a, d, reach, b)
                if t is not None:
                    return b, t, a
        return None

    def all_blockers(self, units, d, mask):
        reach = self.reach_of(units, d)
        out = {}
        for b in self.near(units, d, reach, mask):
            for a in units:
                t = self.g.blocked_at(a, d, reach, b)
                if t is not None:
                    out[b] = min(t, out.get(b, 1e9))
        return out

    def free_dirs(self, uid):
        """Candidate directions of one unit that are free in the current view (memo per view state)."""
        key = (uid, self.version)
        if key not in self._free_memo:
            self._free_memo[key] = [(d, src) for d, src in self.cand_dirs(uid)
                                    if self.first_blocker([uid], d, self.mask) is None]
        return self._free_memo[key]

    def clear_ways(self, uid):
        """Free directions of one unit that are also free from there out to where it would start: (d, source, travel).
        What free_dirs calls free is free over the unit's own length; a way in is only one when the rest is free too."""
        key = ("clear", uid, self.version)
        if key not in self._free_memo:
            out = []
            for d, src in self.free_dirs(uid):
                dist = self.travel([uid], d, self.score_dir([uid], d, src, self.mask)[1])
                if not far_hits(self, [uid], d, min(self.reach_of([uid], d), dist), dist, self.mask):
                    out.append((d, src, dist))
            self._free_memo[key] = out
        return self._free_memo[key]

    def screw_blocked_by(self, sid, mask, only=None):
        f = self.fast[sid]
        return self.first_blocker([sid], -f["axis"], mask, only=only)

    # ------------------------------------------------------------------ support, trapping
    def supporters(self, uid):
        return [b for b in self.touch[uid] if self.mask[self.idx[b]]]

    def supported(self, uid):
        sup = self.supporters(uid)
        home = self.homes.get(uid)
        if home and not any(self.mask[self.idx[h]] for h in home) and any(h in self.todo for h in home):
            return False                    # a bearing goes into its own housing, not onto the neighbour it also touches
        return any(b not in self.hard for b in sup) or bool(sup) or bool(self.through_bearings(uid))

    def through_bearings(self, uid):
        """The bearings through which a part that touches nothing present would reach what is there: bearings still
        to come that sit in it (it is one of their homes) and that touch a present part. Links of a chain are joined
        like this: the housing of the next link meets the shaft of the last one only through its bearings."""
        if uid in self.hard or self.kind[uid] in ("belt", "bearing") or self.supporters(uid):
            return []
        return [b for b in sorted(self.touch[uid], key=lambda x: (self.U[x]["treeOrder"], x))
                if uid in self.homes.get(b, ()) and b in self.todo and b not in self.placed
                and any(self.mask[self.idx[c]] and c not in self.hard for c in self.touch[b])]

    def wrapped(self, uid):
        """What a belt runs round: pulleys and motor shafts that reach into the belt's convex hull (a pulley is
        wider than its belt, so any real overlap counts), and other units that lie mostly inside it."""
        if uid not in self._wrapped:
            hull = self.g.man[uid].hull()
            lo, hi = self.g.box[uid]
            out = []
            for b in self.ids:
                if b == uid or b in self.hard or self.kind[b] == "belt":
                    continue
                blo, bhi = self.g.box[b]
                if np.any(blo > hi) or np.any(bhi < lo):
                    continue
                v = (hull ^ self.g.light[b]).volume()
                if v >= 0.5 * self.g.vol[b] or (self.kind[b] in ("pulley", "motor") and v >= 20.0):
                    out.append(b)
            self._wrapped[uid] = out
        return self._wrapped[uid]

    def told_to_wait(self, sid, inside=()):
        """An owner's "before" rule puts this screw after something that is still to come. It then stays out of a bench build that
        does not hold that part, and waits for it over the end of a chapter too (a screw that tightens a belt goes in when both
        pulleys are there, not when the one part it is turned into is). A module keeps the screws its rule lists, an optional chapter
        its own. It does not wait for what can only come with it: a screw of the same step, or a nut or washer on one of them."""
        own = self.sgroup_of[sid]
        return any(b not in self.placed and b not in inside and (b in self.eligible or not (self.bench_now or self.opt_now))
                   and own not in (self.sgroup_of.get(b), self.sgroup_of.get(self.with_screw.get(b, (None,))[0])) for b in self.rule_after.get(sid, ()))

    def told_after(self, uid):
        """What the owner's "before" rules put on after this part; a part of a module stands for the whole module."""
        out = set()
        for f, t in self.rule_after_item:
            if f == uid:
                out.add(t)
                if t in self.mod_unit:
                    out |= self.mod_unit[t]["set"]
        return out

    def belt_needs(self, uid):
        later = self.told_after(uid)
        need = [b for b in self.touch[uid] if b not in self.hard and b not in self.cover and self.kind[b] != "belt" and b not in later]
        need += [b for b in self.wrapped(uid) if b not in need and b not in self.cover and (b in self.eligible or b in self.placed) and b not in later
                 and (self.kind[b] in ("pulley", "motor") or self.U[b]["chapter"] == self.U[uid]["chapter"])]
        return need

    def belt_ready(self, uid):
        need = self.belt_needs(uid)
        have = [b for b in need if self.mask[self.idx[b]]]
        return len(have) == len(need) and len(have) >= 1

    def shut_flag(self, placed, units):
        """The warning that a part shuts in others that come later. It is said before those are placed, so what it is about is
        kept: write_flags looks at how they came in and takes back what did not come true."""
        text = "placing this leaves no straight way in for %s, which still has to come" % self.names(units, 4)
        self.shut_said[text].append((set(placed), list(units)))      # two parts can have one name, and so one text
        return text

    def would_trap(self, units, scope, captive=None):
        """Units still to come (in `scope`) that have a way in now and would have none once `units` are in.

        A unit that `units` alone block in every direction is not trapped by the ORDER: it is held by the
        fit itself (or by an interference in the CAD). Those go to `captive` and do not veto anything."""
        inside = set(units)
        lo = np.min([self.g.box[u][0] for u in units], axis=0)
        hi = np.max([self.g.box[u][1] for u in units], axis=0)
        trapped = []
        # a cover closes a space: what goes under it must come from outside, so its way in is tested further out
        ext = COVER_REACH if any(u in self.cover for u in units) else 0.0
        judged = set()
        for x in scope:
            if x in inside or x in self.placed:
                continue
            t = self.mod_open.get(x)
            if t is not None:               # a part of a module that is still to come: judged once, as the body it arrives in
                if t["name"] in judged or inside & t["set"]:
                    continue
                judged.add(t["name"])
                body = t["all"]
                beside = any(u in self.touch[b] for b in t["solid"] for u in units)
                if beside and not any(self.supporters(b) for b in t["solid"]):
                    continue                # it rests on the arriving part: it cannot come first
                pad = self.g.diag(body) + CLEAR_EXTRA + ext
                blo = np.min([self.g.box[u][0] for u in body], axis=0)
                bhi = np.max([self.g.box[u][1] for u in body], axis=0)
                if np.any(blo - pad > hi) or np.any(bhi + pad < lo):
                    continue
                free = self.body_free(t)
                if free and all(self.first_blocker(body, d, self.mask, only=list(units), extra=ext) is not None for d, _ in free):
                    ask = next((b for b in t["solid"] if b in self.todo and self.supporters(b)), None) or next(
                        (b for b in t["solid"] if b in self.todo), t["rep"])
                    if all(self.first_blocker(body, d, self.mask, only=list(units)) is not None for d, _ in self.body_dirs(t)):
                        if captive is not None:
                            captive.append(ask)
                    else:
                        trapped.append(ask)
                continue
            if self.kind[x] == "belt":
                if any(u in self.cover and u in self.touch[x] for u in units):
                    trapped.append(x)
                continue
            if x in self.hard:
                # screws are not collision-planned; the one thing that must wait for a screw is a cover or a
                # board that would close its way in (anywhere over the screw's own length)
                if self.kind[x] != "fastener":
                    continue
                gr = self.sgroups[self.sgroup_of[x]]
                if inside & gr["members"]:
                    continue
                if not any(m in self.placed for m in gr["members"] if m not in self.hard):
                    continue                # none of its parts is on yet: they can still be joined on the bench
                # a cover or a board waits for any screw, also one of a later chapter; other parts only for
                # the screws whose parts are on the table now (or they would be pushed from chapter to chapter)
                if not any(self.klass(u) >= 4 for u in units) and any(
                        m not in self.placed and m not in self.todo for m in gr["members"] if m not in self.hard):
                    continue
                f = self.fast[x]
                reach = self.reach_of([x], -f["axis"])
                s = -f["axis"] * reach
                xlo, xhi = self.g.box[x]
                if np.any(np.minimum(xlo, xlo + s) > hi) or np.any(np.maximum(xhi, xhi + s) < lo):
                    continue
                if self.screw_blocked_by(x, self.mask) is not None:
                    continue
                hit = self.first_blocker([x], -f["axis"], self.mask, only=list(units))
                if hit is not None:
                    trapped.append(x)
                continue
            beside = any(u in self.touch[x] for u in units)
            if not ext and beside and (not self.supporters(x) or any(h in inside for h in self.homes.get(x, ()))):
                continue                    # it rests on the arriving part, or is a bearing that sits in it: it cannot come first
            pad = self.g.diag([x]) + CLEAR_EXTRA + ext
            xlo, xhi = self.g.box[x]
            if np.any(xlo - pad > hi) or np.any(xhi + pad < lo):
                continue
            free = self.free_dirs(x)
            if not free:
                continue
            ways = self.clear_ways(x) if beside and not ext else []
            if ways:
                # a neighbour of the arriving part: its way in is judged over its whole length, as the checks will
                # measure it (the plate that clamps a bearing closes the bearing's way in further out than the bearing is long)
                umask = np.zeros(len(self.ids), dtype=bool)
                for u in units:
                    umask[self.idx[u]] = True
                if all(self.first_blocker([x], d, self.mask, only=list(units)) is not None
                       or far_hits(self, [x], d, min(self.reach_of([x], d), dist), dist, umask) for d, _src, dist in ways):
                    if all(self.first_blocker([x], d, self.mask, only=list(units)) is not None for d, _ in self.cand_dirs(x)):
                        if captive is not None:
                            captive.append(x)
                    else:
                        trapped.append(x)
                continue
            if all(self.first_blocker([x], d, self.mask, only=list(units), extra=ext) is not None for d, _ in free):
                if all(self.first_blocker([x], d, self.mask, only=list(units)) is not None for d, _ in self.cand_dirs(x)):
                    if captive is not None:
                        captive.append(x)
                else:
                    trapped.append(x)
        return trapped

    # ------------------------------------------------------------------ choosing direction and distance
    def partners(self, units, mask=None):
        mask = self.mask if mask is None else mask
        inside = set(units)
        best = {}
        for u in units:
            for b, (gap, shared) in self.touch[u].items():
                if b in inside or not mask[self.idx[b]]:
                    continue
                key = (b in self.hard, -shared, gap, -self.g.vol[b])
                if b not in best or key < best[b]:
                    best[b] = key
        return [b for b, _ in sorted(best.items(), key=lambda kv: kv[1])]

    def screw_hint(self, uid):
        """Directions (home -> start) a part naturally takes because of the screws that will hold it."""
        hints = []
        for gi in self.stacks_with.get(uid, []):
            gr = self.sgroups[gi]
            order = gr["order"]                      # deep ... head
            if uid not in order:
                continue
            i = order.index(uid)
            for j, other in enumerate(order):
                if other != uid and self.mask[self.idx[other]]:
                    hints.append(-gr["axis"] if i > j else gr["axis"])
        return hints

    def score_dir(self, units, d, src, mask):
        prt = [b for b in self.partners(units, mask) if b not in self.hard]
        lo_a, hi_a = self.g.extent(units, d)
        engage, away = 0.0, 0.0
        if prt:
            engage = max(0.0, max(self.g.extent([b], d)[1] for b in prt) - lo_a)
            v = self.g.centre(units) - np.mean([self.g.centre([b]) for b in prt[:3]], axis=0)
            if np.linalg.norm(v) > 1.0:
                away = float(d @ unit3(v))
        s = (0.8 if src == "mate axis" else 0.0) + away + 0.3 * float(d @ self.up) - min(engage, 150.0) / 100.0
        if len(units) == 1:
            for h in self.screw_hint(units[0]):
                if float(d @ h) > 0.95:
                    s += 1.2
                    break
        return s, engage

    def pick_dir(self, units, dirs, mask, lo=40.0, hi=200.0):
        """-> dict(d, src, engage, blockers, far) for the best direction; blockers is {} when the way is free
        over the units' own length, far is {} when it is also free from there out to the start pose."""
        free = []
        for d, src in dirs:
            if self.first_blocker(units, d, mask) is None:
                s, engage = self.score_dir(units, d, src, mask)
                free.append((s, engage, d, src))
        if free:
            free.sort(key=lambda t: -t[0])
            first_far = None
            for s, engage, d, src in free:
                dist = self.travel(units, d, engage, lo, hi)
                far = far_hits(self, units, d, min(self.reach_of(units, d), dist), dist, mask)
                if first_far is None:
                    first_far = far
                if not far:
                    return {"d": d, "src": src, "engage": engage, "blockers": {}, "far": {}, "n_free": len(free)}
            s, engage, d, src = free[0]
            return {"d": d, "src": src, "engage": engage, "blockers": {}, "far": first_far, "n_free": len(free)}
        # nothing is free: the way with fewest parts in it; among those the way its own screws say it goes on
        hints = self.screw_hint(units[0]) if len(units) == 1 else []
        worst = []
        for d, src in dirs:
            bl = self.all_blockers(units, d, mask)
            s, engage = self.score_dir(units, d, src, mask)
            hinted = any(float(d @ h) > 0.95 for h in hints)
            worst.append((len(bl), not hinted, -min(bl.values()), -s, engage, d, src, bl))
        worst.sort(key=lambda t: t[:4])
        _, _, _, _, engage, d, src, bl = worst[0]
        return {"d": d, "src": src, "engage": engage, "blockers": bl, "far": {}, "n_free": 0}

    def travel(self, units, d, engage, lo=40.0, hi=200.0):
        dist = engage + 15.0 + 0.25 * self.g.diag(units)
        dist = min(hi, max(lo, dist))
        return float(5.0 * math.ceil(dist / 5.0))

    def clear_start(self, units, d, dist, mask, limit=280.0):
        """Push the start pose further out while it still overlaps something that is there. -> (dist, overlapping)"""
        hit = []
        for _ in range(5):
            hit = []
            off = d * dist
            lo = np.min([self.g.box[u][0] for u in units], axis=0) + off
            hi = np.max([self.g.box[u][1] for u in units], axis=0) + off
            sel = mask & np.all((self.lo <= hi) & (self.hi >= lo), axis=1)
            inside = set(units)
            for i in np.nonzero(sel)[0]:
                b = self.ids[i]
                if b in inside:
                    continue
                for a in units:
                    if self.g.overlap_at(a, off, b) > 1.0:
                        hit.append(b)
                        break
            if not hit or dist + 25.0 > limit:
                return dist, hit
            dist += 25.0
        return dist, hit

    # ------------------------------------------------------------------ placing
    def record(self, chap, kind, units, d, dist, motion, spin, why, flags=None, attach=None, src=None, move=False, extra=None):
        rec = {"chapter": chap, "kind": kind, "units": list(units), "dir": d, "dist": dist, "motion": motion, "spin": spin,
               "why": why, "flags": list(flags or []), "attach": list(attach or []), "src": src, "move": move}
        if extra:
            rec.update(extra)
        self.records.append(rec)
        for u in units:
            if not move:
                self.placed[u] = len(self.records) - 1
            self.mask[self.idx[u]] = True
        self.version += 1
        self._free_memo = {}
        return rec

    def place_part(self, chap, uid, why, forced=None, first=False):
        top = self.mod_open.get(uid)
        if top is not None:                 # a part of a module of the owner: the module arrives as one piece
            return self.mount_module(chap, top, uid, why, forced=forced, first=first)
        flags = []
        if not first:
            self.lay_belts_before(chap, [uid])
        attach = [b for b in self.partners([uid]) if b not in self.hard][:3]
        if forced == "unsupported":
            flags.append("UNSUPPORTED: touches nothing that is already placed")
        if self.kind[uid] == "belt":
            need = self.belt_needs(uid)
            if forced:
                flags.append("belt placed although not everything it runs round is in: missing %s" % self.names(
                    [b for b in need if not self.mask[self.idx[b]]]))
            self.record(chap, "belt", [uid], None, 0.0, "appear", False, why, flags, attach,
                        extra={"wraps": [b for b in self.wrapped(uid) if self.kind[b] == "pulley"], "mask": self.mask.copy()})
        elif first:
            self.record(chap, "first", [uid], None, 0.0, "appear", False, why, flags, attach)
        else:
            pick = self.pick_dir([uid], self.cand_dirs(uid), self.mask)
            d = pick["d"]
            if pick["blockers"]:
                flags.append("BLOCKED in every tried direction; least bad shown: " + ", ".join(
                    "%s at %.0f mm" % (b, t) for b, t in sorted(pick["blockers"].items(), key=lambda kv: kv[1])[:4]))
            if forced == "traps":
                shut = self.would_trap([uid], self.scope)[:6]
                if shut:
                    flags.append(self.shut_flag([uid], shut))
                mid = [m for m in self.between(uid) if m in self.todo]
                if mid:
                    flags.append("placed before %s, which is clamped between it and a part already there" % self.names(mid, 4))
            if pick["far"]:
                flags.append(FAR_TEXT + ", ".join("%s at %.0f mm" % kv for kv in sorted(pick["far"].items(), key=lambda kv: kv[1])[:4]))
            dist = self.travel([uid], d, pick["engage"])
            dist, hit = self.clear_start([uid], d, dist, self.mask)
            if hit:
                flags.append("start pose overlaps %s" % ", ".join(hit[:3]))
            how = ("free over own length + %g mm (%d of %d tried directions free)" % (CLEAR_EXTRA, pick["n_free"], len(self.cand_dirs(uid)))
                   if not pick["blockers"] else "not free")
            self.record(chap, "part", [uid], d, dist, "slide", False, "%s; direction: %s, %s" % (why, pick["src"], how),
                        flags, attach, pick["src"], extra={"blockers": sorted(pick["blockers"])})
        self.todo.discard(uid)
        self.flush(chap)
        if not first:
            self.tie(chap, [uid])
        self.continue_stacks(chap, uid)
        if self.kind[uid] != "belt":
            self.belts_now(chap)

    def continue_stacks(self, chap, uid):
        for gi in self.stacks_with.get(uid, []):
            order = [m for m in self.sgroups[gi]["order"] if m not in self.hard]
            if len(order) < 3 or uid not in order:
                continue
            i = order.index(uid)
            if any(o not in self.placed for o in order[:i]) or i + 1 >= len(order):
                continue
            if i == 0 and self.kind[uid] == "part":
                continue
            nxt = order[i + 1]
            if nxt in self.todo:
                self.want(chap, nxt, why="next in the sandwich held by the %s screws" % self.finfo[self.sgroups[gi]["mesh"]]["shown"])

    def between(self, uid):
        """Parts clamped between this one and a part that is already there, in one screw stack."""
        out, orders = [], []
        for gi in self.stacks_with.get(uid, []):
            gr = self.sgroups[gi]
            orders.append(gr["order"])
            rest = gr["members"].difference(gr["order"])    # screws of one kind, each through a washer or a spacer of its own
            if rest:
                orders += [o for o in ([e["unit"] for e in self.fast[x]["stack"]][::-1] for x in gr["units"]) if rest & set(o)]
        for order in orders:
            order = [m for m in order if m not in self.hard]
            if uid not in order:
                continue
            i = order.index(uid)
            for j, o in enumerate(order):
                if o in self.placed and o not in self.opt_units and abs(i - j) > 1:
                    out.extend(m for m in order[min(i, j) + 1:max(i, j)] if m not in self.placed and m not in out)
        return out

    def want(self, chap, uid, why=None, depth=0, chain=()):
        """Place the unit now if the rules allow it, pulling in first whatever it would trap."""
        if uid in self.placed:
            return True
        if uid not in self.todo:
            return False
        if not self.late_phase and (uid in self.rule_last or (self.klass(uid) >= 4 and self.sits_on_last(uid))):
            self.late_hit = True            # the owner wants it on last: it waits until the rest of the chapter is on,
            return False                    # and so does the cover or the board that sits on it or closes its way in
        top = self.mod_open.get(uid)
        if top is not None:
            return self.want_module(chap, top, uid, why, depth, chain)
        if uid in self.early and self.early[uid] not in self.placed:
            return False                    # it is laid in just before the part that would close it in
        first = sorted(self.after.get(uid, ()))
        for b in [b for b in first if b not in self.hard]:
            if b not in self.placed and (b in chain or depth >= 5 or not self.want(
                    chap, b, why="placed before %s, which would close its way in (found by the first planning pass)" % uid,
                    depth=depth + 1, chain=chain + (uid,))):
                return False
        if any(b in self.hard and b not in self.placed for b in first):
            return False                    # the screws it would close in are not in yet (their parts are not all there)
        # the middle of a sandwich goes in before the sandwich is closed
        for m in self.between(uid):
            if m in self.todo and m not in chain:
                if depth >= 5 or not self.want(chap, m, why="clamped between %s and a part already there by one set of screws" % uid,
                                               depth=depth + 1, chain=chain + (uid,)):
                    return False
        if not self.supported(uid):
            return False
        belt = self.kind[uid] == "belt"
        if belt:
            if not self.belt_ready(uid):
                return False
        elif not self.free_dirs(uid):
            return False
        for _ in range(6):
            captive = []
            trapped = [] if belt else self.would_trap([uid], self.scope, captive)
            for x in captive:
                if x in self.todo and x not in chain and depth < 5:
                    self.want(chap, x, why="placed before %s, which holds it captive" % uid, depth=depth + 1, chain=chain + (uid,))
            if not trapped:
                break
            x = trapped[0]
            if depth >= 5 or x in chain:
                return False
            if x in self.hard:
                # the screw cannot come before its parts: bring in what its stack still misses
                missing = [m for m in self.sgroups[self.sgroup_of[x]]["members"] if m not in self.hard and m not in self.placed]
                if not missing or any(m in chain or m not in self.todo for m in missing):
                    return False
                for m in missing:
                    if not self.want(chap, m, why="placed before %s, which would close the way in of the screws that hold it" % uid,
                                     depth=depth + 1, chain=chain + (uid,)):
                        return False
                if x not in self.placed:
                    return False
                continue
            if not self.want(chap, x, why="pulled in before %s, which would shut it in" % uid, depth=depth + 1, chain=chain + (uid,)):
                return False
        else:
            return False
        if uid in self.placed:
            return True
        if not belt and not self.free_dirs(uid):
            return False
        cls = self.klass(uid)
        base = why or "%s%s, designer's tree position %d" % (
            "overdue from an earlier chapter; " if uid in self.overdue else "", CLASS_NAME[cls], self.U[uid]["treeOrder"])
        if not belt:
            done = self.pre_assemble(chap, uid, base)
            if done is None:
                return False
            if done or uid in self.placed:
                return True
        self.place_part(chap, uid, base)
        return True

    def cluster_held(self, uid):
        found = self.cluster_for(uid)
        return bool(found) and any(self.held(c) for c in found[0])

    def held(self, uid):
        """It has to wait for a unit that is not on the table in this chapter. A screw is on the table when every
        part of its stack is, unless it waits itself."""
        top = self.mod_open.get(uid)
        for u in (top["all"] if top is not None else (uid,)):
            for b in self.after.get(u, ()):
                if b in self.placed or b in self.todo or (top is not None and b in top["set"]):
                    continue
                if b in self.hard and self.kind[b] == "fastener" and b in self.eligible and all(
                        m in self.placed or m in self.todo for m in self.sgroups[self.sgroup_of[b]]["members"] if m not in self.hard) and not self.told_to_wait(b, self.todo):
                    continue
                return True
        return False

    def waits_here(self, uid):
        """A unit that must go on before this one (a "before" rule, or found by the first pass) is still to come in this chapter.
        A screw is still to come when parts of its stack are, and this one is none of them."""
        top = self.mod_open.get(uid)
        mine = top["all"] if top is not None else (uid,)

        def to_come(b):
            if b in self.placed or (top is not None and b in top["set"]):
                return False
            if b in self.todo:
                return True
            if b not in self.hard or self.kind[b] != "fastener":
                return False
            stack = [m for m in self.sgroups[self.sgroup_of[b]]["members"] if m not in self.hard and m not in self.placed]
            return bool(stack) and all(m in self.todo and m not in mine for m in stack)
        return any(to_come(b) for u in mine for b in self.after.get(u, ()))

    # ------------------------------------------------------------------ pre-assembly on the bench
    def cluster_for(self, uid):
        """Parts that have to be joined to `uid` BEFORE it goes where it belongs, because afterwards there is
        no way to do it: (a) parts held to it by screws whose way in is closed by what is already there (a
        motor holder screwed on from below, where the base will be), (b) parts that rest on it and have no way
        in once it is in place, but have one while it lies on the bench. -> (units, reasons) or None."""
        if self.cluster_depth or not self.mask.any() or uid in self.hard or self.kind[uid] == "belt":
            return None
        mask0 = self.mask
        link = self.through_bearings(uid)
        top = self.mod_open.get(uid)
        body = [uid] + ([u for u in top["solid"] if u != uid] if top is not None else [])     # a module goes whole
        link = [u for u in link if u not in body]           # bearings the module holds already are joined to it
        cl, by_screw, reasons, i = body + link, set(body) | set(link), [], 0
        # what each reason is about: its kind and the parts it names as joined. When the pre-assembly ends up smaller
        # than what was found here, the reasons about parts that are left out are not told (reason_about)
        if link:
            reasons.append("%s touches what is there only through %s, which %s in it: pressed in on the bench, it is carried there with %s" % (
                uid, " and ".join(link), "sits" if len(link) == 1 else "sit", "it" if len(link) == 1 else "them"))
            self.reason_about[reasons[-1]] = ("pressed", frozenset([uid] + link))
        while i < len(cl):
            a = cl[i]
            i += 1
            for gi in self.stacks_with.get(a, []):
                gr = self.sgroups[gi]
                if any(u in self.placed or u not in self.eligible for u in gr["units"]):
                    continue
                others = sorted((m for m in gr["members"] if m not in self.hard and m not in cl), key=lambda m: (self.U[m]["treeOrder"], m))
                for o in (list(others) if self.mod_open else ()):
                    t = self.mod_open.get(o)
                    if t is not None:
                        others += [u for u in t["solid"] if u not in cl and u not in others]
                if not others or any(m not in self.todo for m in others):
                    continue
                hit = None
                for sid in gr["units"]:
                    hit = self.first_blocker([sid], -self.fast[sid]["axis"], mask0)
                    if hit is not None:
                        break
                if hit is None:
                    continue
                cl.extend(others)
                if a in by_screw:                   # "joined by screws" runs from the part asked about: a part that only
                    by_screw.update(others)         # rests on it does not make its own screw partners part of that set
                reasons.append("the %s screws that join %s would be blocked by %s once it is in place" % (
                    self.finfo[gr["mesh"]]["shown"], " and ".join([a] + others), hit[0]))
                self.reason_about[reasons[-1]] = ("screws", frozenset([a] + others))
            for b in sorted(self.touch[a], key=lambda x: (self.U[x]["treeOrder"], x)):
                if b in cl or b not in self.todo or b in self.hard or self.kind[b] == "belt" or b in self.mod_open or b in self.rule_last:
                    continue
                on_arm = mask0.copy()
                bench = np.zeros(len(self.ids), dtype=bool)
                for c in cl:
                    on_arm[self.idx[c]] = True
                    bench[self.idx[c]] = True
                dirs = self.cand_dirs(b)
                if any(self.first_blocker([b], d, on_arm) is None for d, _ in dirs):
                    continue
                if not any(self.first_blocker([b], d, bench) is None for d, _ in dirs):
                    continue
                keep = self.mask
                self.reset_view(on_arm)
                shut = self.would_trap([b], [x for x in self.scope if x not in cl])
                self.reset_view(keep)
                if shut:
                    continue
                cl.append(b)
                reasons.append("%s has no way in once %s is in place, but goes on freely while it is on the bench" % (b, a))
                self.reason_about[reasons[-1]] = ("way in", frozenset([a, b]))
        if len(cl) == len(body):
            return None                         # nothing has to be joined to it first (a module alone is mounted as it is)
        return cl, by_screw, reasons, link

    def with_hardware(self, units):
        """The units plus the screws whose whole stack is among them and the inserts they host."""
        inside = set(units)
        changed = True
        while changed:
            changed = False
            for u in self.hard:
                if u in inside or u in self.placed or u not in self.eligible:
                    continue
                if self.kind[u] == "fastener":
                    members = self.sgroups[self.sgroup_of[u]]["members"]
                    if members and members <= inside and not self.told_to_wait(u, inside):
                        inside.add(u)
                        changed = True
                elif self.goes_along(u, inside):
                    inside.add(u)
                    changed = True
        return [u for u in self.ids if u in inside]

    def pre_assemble(self, chap, uid, why):
        found = self.cluster_for(uid)
        if not found:
            return False
        cl, by_screw, reasons, link = found
        root0 = max([u for u in cl if u not in self.cover] or cl, key=lambda u: (self.g.vol[u], u))
        veto = next((self.rule_pre[u] for u in [root0] + cl if u in self.rule_pre and not self.rule_pre[u]["rule"].get("allow", True)), None)
        if veto is not None:
            held = next((pin for pin in self.pinned if len(set(cl) & pin) >= 0.5 * len([u for u in pin if u not in self.hard])), None)
            if held is not None:
                Rules.mark(veto, False, held.why % "this pre-assembly")
            else:
                Rules.mark(veto, True)
                if not any(c.get("owner") and c["root"] == root0 for c in self.cluster_log):
                    self.cluster_log.append({"root": root0, "trigger": uid, "units": cl, "decision": "not pre-assembled", "owner": True,
                                             "why": "the owner's rule: these parts go on one by one", "reasons": reasons})
                return False
        for c in cl:                                # what one of its parts has to wait for goes on first
            for b in sorted(self.after.get(c, ())):
                if b in self.hard and b not in self.placed and self.kind[b] == "fastener" and self.sgroups[self.sgroup_of[b]]["members"] <= set(cl):
                    continue                        # screws of the pre-assembly itself: they go in on the bench
                if b not in self.placed and not (b in self.todo and b not in cl and self.want(chap, b)):
                    return None
        dirs = None
        # all of it; else without the parts found last, one by one (a part was found through one found before it, so
        # what is left still hangs together); else only what the screws and the bearings tie to it
        core = [u for u in cl if u in by_screw]
        cands = [cl] + [cl[:k] for k in range(len(cl) - 1, len(core), -1) if all(c in cl[:k] for c in core)] + [core]
        for cand in cands:
            if len(cand) < 2:
                continue
            units = self.with_hardware(cand)
            if self.mod_open:
                units = self.whole(units)
            dirs = self.group_dirs(units)
            for d, src in self.cand_dirs(uid):
                if all(float(d @ e) <= 0.99 for e, _ in dirs):
                    dirs.append((d, src))
            pick = self.pick_dir(units, dirs, self.mask)
            if not pick["blockers"] or not self.has_way(uid):
                break                       # it travels as one piece, or the part alone has no way in either
        else:
            if not link:
                self.cluster_log.append({"root": root0, "trigger": uid, "units": cl, "decision": "not pre-assembled",
                                         "why": "joined, it cannot travel to its place in any tried direction; alone it can", "reasons": reasons})
                return False
            # alone it would hang in the air: it goes with the bearings that carry it, and the mount step says what is in the way
        cl = cand
        # only the reasons that are about parts of what is really joined: a part that was found but left out
        # (the piece would not travel with it) is fitted on its own, and its reason belongs to no one
        told = [x for x in reasons if x not in self.reason_about or self.reason_about[x][1] <= set(cl)]
        reasons = told or reasons[:1]
        self.lay_belts_before(chap, units)
        # ---- the bench chapter, before the chapter that mounts it
        root = max([u for u in cl if u not in self.cover] or cl, key=lambda u: (self.g.vol[u], u))
        ci = next(i for i, c in enumerate(self.chapters) if c["id"] == chap)
        self.sub_count[chap] += 1
        bench_id = "%s-sub%d" % (chap, self.sub_count[chap])
        name = self.label(root)
        full = self.cluster_name(cl, root)
        # the title and the result name are set at the end of plan(), when all chapters are known: name_results()
        self.chapters.insert(ci, {"id": bench_id, "title": "Pre-assemble %s" % the(name), "context": [], "designer": self.designer_chapter,
                                  "bench": True, "sub": True, "parent": chap, "root": root, "members": full})
        self.chapters[ci + 1]["context"].append(bench_id)
        saved = (self.mask, self.todo, self.eligible, self.scope, self.bench_now)
        self.cluster_depth += 1
        self.reset_view(np.zeros(len(self.ids), dtype=bool))
        self.bench_now = True
        self.eligible = set(units)
        self.scope = list(units)
        self.run_chapter(bench_id, list(cl), can_defer=False, root=root)
        built = [u for u in units if u in self.placed]
        self.cluster_depth -= 1
        mask, todo, self.eligible, self.scope, self.bench_now = saved
        self.reset_view(mask)
        self.todo = {u for u in todo if u not in self.placed}
        # ---- the mount, where the first of its parts would have gone
        pick = self.pick_dir(built, dirs, self.mask)
        flags = ["pre-assembly proposed: " + "; ".join(self.readable(x) for x in reasons[:3])]
        if pick["far"]:
            flags.append(FAR_TEXT + ", ".join("%s at %.0f mm" % kv for kv in sorted(pick["far"].items(), key=lambda kv: kv[1])[:4]))
        if pick["blockers"]:
            flags.append("BLOCKED in every tried direction; least bad shown: " + ", ".join(
                "%s at %.0f mm" % kv for kv in sorted(pick["blockers"].items(), key=lambda kv: kv[1])[:4]))
        dist = self.travel(built, pick["d"], pick["engage"])
        dist, hit = self.clear_start(built, pick["d"], dist, self.mask)
        if hit:
            flags.append("start pose overlaps %s" % ", ".join(hit[:3]))
        self.record(chap, "mount", built, pick["d"], dist, "slide", False,
                    "%s; joined on the bench first (%s) and brought in as one rigid body; direction: %s" % (why, "; ".join(reasons[:2]), pick["src"]),
                    flags, [b for b in self.partners(built) if b not in self.hard][:3], pick["src"], move=True,
                    extra={"group": None, "bench": bench_id, "name": name, "full_name": full, "root": root, "blockers": sorted(pick["blockers"])})
        for u in [root] + cl:
            if u in self.rule_pre and self.rule_pre[u]["rule"].get("allow", True):
                Rules.mark(self.rule_pre[u], True)
        self.cluster_log.append({"root": root, "trigger": uid, "units": built, "decision": "pre-assembled", "chapter": bench_id, "mounted_in": chap,
                                 "travels_freely": not pick["blockers"], "reasons": reasons})
        self.cluster_log[-1]["joined_by"] = sorted({self.reason_about[x][0] for x in reasons if x in self.reason_about})
        self.flush(chap)
        solid = [u for u in built if u not in self.hard]
        self.tie(chap, solid)
        for u in solid:
            self.continue_stacks(chap, u)
        self.belts_now(chap)
        return True

    # ------------------------------------------------------------------ tie it down, then build on it
    def tied(self, units):
        inside = set(units)
        if any(self.U[u].get("fixed") for u in units):
            return True
        for u in units:
            for gi in self.stacks_with.get(u, []):
                gr = self.sgroups[gi]
                if any(m not in inside and m not in self.hard for m in gr["members"]) and any(x in self.placed for x in gr["units"]):
                    return True
        return False

    def tie(self, chap, units):
        """A part (or a mounted sub-assembly) that later parts are built on is first fastened to what is
        there: the shaft that bolts a housing to the bearings it turns in comes before anything else goes
        onto that housing."""
        units = [u for u in units if u not in self.hard and self.kind[u] not in ("belt", "bearing")]
        if not units or self.tied(units):
            return
        inside = set(units)
        cands, via = [], {}
        for u in units:
            for gi in self.stacks_with.get(u, []):
                for m in self.sgroups[gi]["members"]:
                    if m in self.hard or m in inside or m not in self.todo or m in cands or self.klass(m) >= 4:
                        continue
                    if any(b not in inside and b not in self.hard and self.mask[self.idx[b]] for b in self.touch[m]):
                        cands.append(m)
                        via[m] = u
        for m in sorted(cands, key=lambda x: (self.U[x]["treeOrder"], x)):
            if self.want(chap, m, why="fastens %s to what is already there, before anything else is built on it" % via[m]):
                if self.tied(units):
                    break

    def belts_now(self, chap):
        """A belt goes on as soon as everything it runs round is in."""
        for b in sorted(self.todo, key=lambda x: (self.U[x]["treeOrder"], x)):
            if b in self.todo and self.kind[b] == "belt" and self.supported(b) and self.belt_ready(b):
                self.want(chap, b)

    def klass(self, uid):
        if uid in self.cover:
            return 5
        return CLASS_OF.get(self.kind[uid], 2)

    def flush(self, chap, final=False):
        """Place every insert whose host is in and every screw group whose whole stack is in."""
        again = True
        while again:
            again = False
            groups = defaultdict(list)
            for uid, host in self.insert_host.items():
                if uid in self.placed or uid not in self.eligible:
                    continue
                if host is None:
                    if not final:
                        continue
                elif not self.mask[self.idx[host]]:
                    continue
                f = self.fast.get(uid)
                cands = [self.insert_out[uid]] if uid in self.insert_out else [-f["axis"], f["axis"]] if f else [d for d, _ in self.cand_dirs(uid)]
                d, blocker = cands[0], None
                for c in cands:
                    blocker = self.first_blocker([uid], c, self.mask)
                    if blocker is None:
                        d = c
                        break
                else:
                    d = cands[0]
                    blocker = self.first_blocker([uid], d, self.mask)
                groups[(host, tuple(np.round(d, 1)), self.kind[uid])].append((uid, d, blocker))
            for (host, _, what), items in sorted(groups.items(), key=lambda kv: min(self.U[i[0]]["treeOrder"] for i in kv[1])):
                units = sorted([i[0] for i in items])
                d = unit3(np.mean([i[1] for i in items], axis=0))
                flags = []
                if what == "nut":
                    self.record(chap, "nuts", units, d, 15.0, "slide", False, "nuts that have no way in later go into their part first" if units[0] in self.captive else
                                "nuts without a screw in the CAD go in with the part they touch", [] if host else ["no part found that these nuts touch"],
                                [host] if host else [], "nut", extra={"host": host})
                    again = True
                    continue
                guessed = [u for u in units if u not in self.insert_out]
                if guessed:
                    flags.append("no screw in the CAD uses %s; the side they are pressed in from is chosen by the free path only" % (
                        "these inserts" if len(guessed) == len(units) else "%d of these inserts" % len(guessed)))
                if host is None:
                    flags.append("no host found for these inserts")
                self.record(chap, "inserts", units, d, 15.0, "slide", False,
                            "inserts follow their host %s; they enter the way their screw enters" % host, flags,
                            [host] if host else [], "insert axis", extra={"host": host})
                again = True
            for gi, gr in enumerate(self.sgroups):
                todo = [u for u in gr["units"] if u not in self.placed and u in self.eligible]
                if not todo:
                    continue
                if not gr["members"]:
                    if not final or not (self.last or any(self.U[u]["chapter"] == self.designer_chapter for u in todo)):
                        continue
                elif not all(self.mask[self.idx[m]] for m in self.opt_members.get(gi, gr["members"])):
                    continue
                if gi in self.hold and not final and self.hold[gi] not in self.placed and self.hold[gi] in self.eligible:
                    continue                # the owner's belt rule: these screws are tightened once the belt is on
                if not (final and (self.last or self.bench_now)):
                    wait = [u for u in todo if self.told_to_wait(u)]
                    if not final and any(not self.told_to_wait(u, self.todo) for u in wait):
                        continue            # what they wait for comes in this chapter: the whole group goes in after it, as one step
                    todo = [u for u in todo if u not in wait]
                    if not todo:
                        continue            # a "before" rule: these screws go in after that part, also when the CAD draws them too short to reach it
                self.place_screws(chap, gi, todo)
                again = True

    def place_screws(self, chap, gi, units):
        gr = self.sgroups[gi]
        info = self.finfo[gr["mesh"]]
        d = -unit3(np.mean([self.fast[u]["axis"] for u in units], axis=0))
        f0 = self.fast[units[0]]
        total = f0["length"] + f0["head_height"]
        dist = float(min(75.0, max(15.0, math.ceil(total + 8.0))))
        flags, shut_by = [], set()
        if not gr["members"]:
            flags.append("EMPTY STACK: nothing found around the shank or under the head; placed at the end of its designer chapter")
        for u in units:
            b = self.first_blocker([u], -self.fast[u]["axis"], self.mask)
            if b is not None:
                shut_by.add(b[0])
        for dbt in info["doubts"]:
            flags.append("fastener: " + dbt)
        homes = {self.U[u]["chapter"] for u in units}
        if self.designer_chapter not in homes and not self.bench_now and self.parts["folders"]:      # without folders nobody filed them
            flags.append("filed by the designer under %s; placed here because its stack is complete only now" % ", ".join(sorted(homes)))
        stack = list(gr["order"])
        why = "stack %s complete; %d of one size, direction, seat and anchor" % (" > ".join(stack[::-1]) if stack else "(empty)", len(units))
        self.record(chap, "screws", sorted(units, key=lambda u: (self.U[u]["treeOrder"], u)), d, dist, "slide", True, why, flags,
                    [m for m in (gr["seat"], gr["anchor"]) if m], "screw axis", extra={"sgroup": gi, "shut_by": sorted(shut_by)})
        along = defaultdict(list)
        for w in [w for w, (sid, _) in sorted(self.with_screw.items()) if sid in set(units) and w not in self.placed]:
            if self.with_screw[w][1] == "head":
                along[("washer", tuple(np.round(d, 3)), dist, False)].append(w)
                continue
            axis = self.fast[self.with_screw[w][0]]["axis"]
            side = [e for e, _ in self.cand_dirs(w) if abs(float(e @ axis)) < 0.3]
            way = next((e for e in [axis] + side if self.first_blocker([w], e, self.mask) is None), axis)
            along[(self.kind[w], tuple(np.round(way, 3)), 20.0, bool(way is axis and w not in self.pocket))].append(w)
        self.records[-1]["with"] = [{"what": what, "units": ws, "dir": np.array(way), "dist": far, "spin": spin}
                                    for (what, way, far, spin), ws in sorted(along.items(), key=lambda kv: (kv[0][0] != "washer", kv[0]))]
        for w in [w for x in self.records[-1]["with"] for w in x["units"]]:
            self.placed[w] = len(self.records) - 1
            self.mask[self.idx[w]] = True

    def main_body(self, units):
        """The part a build starts with when nothing is there yet: the largest structural part that is not a cover
        (by its diagonal); without any, the largest part that is not hardware. Used for a bench build and for the
        chapter the whole build starts with, so the first part does not depend on where the build starts."""
        if self.start_unit in units:
            return self.start_unit
        frame = [u for u in units if self.kind[u] == "part" and u not in self.cover] or [u for u in units if u not in self.hard] or list(units)
        return max(frame, key=lambda u: self.g.diag([u]))

    def told_bench(self, group):
        """A rule of rules.json says that this sub-assembly is built on the bench: no hint and no question then. An answer to the
        question that agrees with the plan leaves the plan as it is, with its hint."""
        it = self.rule_bench.get(group)
        return bool(it) and it["question"] is None and it["rule"]["where"] == "bench"

    # ------------------------------------------------------------------ one chapter
    def run_chapter(self, chap, units, can_defer, root=None, root_why=None):
        self.todo = {u for u in units if u not in self.placed and u not in self.hard}
        # parts the owner wants on last ("last" rules) are held back until nothing else of the chapter can go on
        # without them; a chapter run inside another (a pre-assembly, a module) has its own state
        late_was = (self.late_phase, self.late_wait)
        self.late_phase, self.late_wait = not self.rule_last, set()
        if root is not None and root in self.todo:
            self.place_part(chap, root, root_why or "largest structural part of the sub-assembly: the bench build starts with it", first=True)
        guard = 0
        while self.todo and guard < 2000 + 4 * len(self.ids):
            guard += 1
            still("still planning: %d of %d parts and screws have a place" % (len(self.placed), len(self.ids)))
            order = sorted(self.todo, key=lambda a: (a not in self.overdue, self.klass(a), self.U[a]["treeOrder"], a))
            hold = not self.late_phase and self.mask.any() and any(a in self.rule_last for a in order)
            if hold:
                order = [a for a in order if a not in self.rule_last and a not in self.late_wait]
            if not self.mask.any():
                # nothing is there yet: the build starts with the fixed part when this chapter holds it, else with
                # the chapter's main body (the same choice a bench build makes), not with whatever the tree lists first
                first = [a for a in order if a == self.start_unit] or [a for a in order if self.U[a].get("fixed")] or [self.main_body(order)]
                self.place_part(chap, first[0], "the fixed part: everything is built on it" if self.U[first[0]].get("fixed")
                                else "largest structural part of the chapter: the build starts with it", first=True)
                continue
            done = False
            # structure and mechanics first, also when they have to be forced: a board or a cover placed
            # before them only adds obstacles
            for tier in ([a for a in order if self.klass(a) < 4], [a for a in order if self.klass(a) >= 4]):
                for a in tier:
                    self.late_hit = False
                    if self.want(chap, a):
                        done = True
                        break
                    if hold and self.late_hit:
                        self.late_wait.add(a)       # it would shut in a part that goes on last, or sits on it: it waits too
                if done:
                    break
                stuck = [a for a in tier if self.kind[a] != "belt" and self.supported(a) and not self.has_way(a)
                         and not (can_defer and self.held(a)) and a not in self.late_wait]
                waiting = [a for a in stuck if self.waits_here(a)]
                stuck = [a for a in stuck if a not in waiting]
                if not stuck and not any(self.supported(a) and a not in waiting and not self.waits_here(a) and self.kind[a] != "belt"
                                         and not (can_defer and self.held(a)) for a in order):
                    stuck = waiting                     # nothing else can go on: then a part that should have waited is put in after all
                for a in stuck:
                    why = "%s; forced: no free direction found" % CLASS_NAME[self.klass(a)]
                    res = self.pre_assemble(chap, a, why)
                    if res is None and can_defer:
                        continue                        # one of the parts it is joined to has to wait
                    if not res and a not in self.placed:
                        self.place_part(chap, a, why, forced="blocked")
                    done = True
                    break
                if done:
                    break
            if done:
                continue
            if hold:
                order = [a for a in order if a not in self.late_wait]      # what was found to wait for a part that goes on last
            ok = [a for a in order if self.supported(a) and (self.belt_ready(a) if self.kind[a] == "belt" else True)]
            if can_defer:
                # wait for a later chapter only when a later chapter can change something
                internal = []
                for a in ok:
                    waits = self.held(a) or self.cluster_held(a)
                    for x in ([] if self.kind[a] == "belt" else self.would_trap(self.whole([a]) if self.mod_open else [a], self.scope)):
                        members = [x] if x not in self.hard else [m for m in self.sgroups[self.sgroup_of[x]]["members"] if m not in self.placed]
                        if any(m not in self.todo for m in members) or (x in self.hard and self.kind[x] == "fastener" and self.told_to_wait(x, self.todo)):
                            waits = True
                    if not waits:
                        internal.append(a)
                if not internal:
                    if hold:                            # nothing else can go on: now the parts that go on last, and what waits for them
                        self.late_phase, self.late_wait = True, set()
                        continue
                    break
                ok = internal
            ok = [a for a in ok if not self.waits_here(a)] or ok
            if ok:
                self.place_part(chap, ok[0], "%s; forced: the rules found no order without a conflict here" % CLASS_NAME[self.klass(ok[0])], forced="traps")
            elif hold:
                self.late_phase, self.late_wait = True, set()
            else:
                a = order[0]
                belt = self.kind[a] == "belt" and self.supported(a)
                self.place_part(chap, a, "%s; forced: %s" % (CLASS_NAME[self.klass(a)], "not everything it wraps is in" if belt else "nothing to rest on yet"),
                                forced="belt" if belt else "unsupported")
        self.flush(chap, final=True)
        left = sorted(self.todo, key=lambda a: (self.U[a]["treeOrder"], a))
        for a in left:
            if self.held(a):
                why = "waits for %s, which must go on first" % ", ".join(sorted({b for u in self.whole([a]) for b in self.after.get(u, ()) if b not in self.placed and b not in self.whole([a])}))
            elif not self.supported(a):
                why = "touches nothing placed yet"
            elif self.kind[a] == "belt":
                why = "not everything it wraps is in"
            else:
                tr = self.would_trap([a], self.scope)
                why = "would shut in %s" % ", ".join(tr[:4]) if tr else "no free direction"
            self.deferred_log.append({"unit": a, "from": chap, "why": why})
        self.todo = set()
        self.late_phase, self.late_wait = late_was
        return left

    # ------------------------------------------------------------------ chapters
    def chapter_order(self):
        chapters = list(self.parts["chapters"])
        w = Counter()
        for m in self.parts["mates"]:
            a, b = m["a"]["unit"], m["b"]["unit"]
            if a in self.U and b in self.U and self.U[a]["chapter"] != self.U[b]["chapter"]:
                w[frozenset((self.U[a]["chapter"], self.U[b]["chapter"]))] += 1.0
        for (a, b) in self.contacts:
            if a not in self.hard and b not in self.hard and self.U[a]["chapter"] != self.U[b]["chapter"]:
                w[frozenset((self.U[a]["chapter"], self.U[b]["chapter"]))] += 0.01
        fixed = [uid for uid, u in self.U.items() if u.get("fixed")]
        start = self.U[fixed[0]]["chapter"] if fixed else chapters[0]
        told = [it for it in self.rules.of("chapter order")[-1:] if it.get("start")]
        if self.start_unit:
            start = self.U[self.start_unit]["chapter"]
        elif told:
            start = told[0]["start"]
        order, rest, links = [start], [c for c in chapters if c != start], []
        while rest:
            nxt = max(rest, key=lambda c: (w[frozenset((order[-1], c))], sum(w[frozenset((o, c))] for o in order), -chapters.index(c)))
            links.append({"from": order[-1], "to": nxt, "mates_to_previous": int(w[frozenset((order[-1], nxt))]),
                          "mates_to_all_earlier": int(sum(w[frozenset((o, nxt))] for o in order))})
            order.append(nxt)
            rest.remove(nxt)
        self.chapter_order_own = list(order)
        for it in self.rules.of("chapter order")[-1:]:
            if it.get("backwards") or it.get("start"):
                order = order[::-1] if it.get("backwards") else order
                Rules.mark(it, True, "the build now goes the other way round" if it.get("backwards") else "the build starts with %s; the rest follows what is joined to it" % chapter_title(order[0]))
                links = []
                continue
            given = [c for c in it["order"] if c in order]
            slots = sorted(order.index(c) for c in given)       # the chapters named change places among themselves
            for slot, c in zip(slots, given):
                order[slot] = c
            Rules.mark(it, True, "" if len(given) == len(order) else "chapters not named keep their place: %s" % ", ".join(
                chapter_title(c) for c in order if c not in given))
            links = [{"from": a, "to": b, "mates_to_previous": int(w[frozenset((a, b))]), "by": "the owner's rule"} for a, b in zip(order, order[1:])]
        self.chapter_links = links
        self.fixed = fixed
        return order

    def bench_set(self, members):
        inside = set(members)
        out = []
        for uid in members:
            if self.kind[uid] == "fastener":
                gr = self.sgroups[self.sgroup_of[uid]]
                if gr["members"] - inside:
                    continue                        # this screw also clamps something outside: it goes in after mounting
            out.append(uid)
        have = set(out)
        return [u for u in out if u not in self.with_screw or self.with_screw[u][0] in have]

    def bench_closure(self, bset, mine):
        """Add what the designer left outside the sub-assembly but which attaches to nothing else:
        loose parts whose every neighbour is in the set, screws whose whole stack is in the set."""
        inside = set(bset)
        own = len([u for u in bset if u not in self.hard])
        changed = True
        while changed:
            changed = False
            loose = [u for u in mine if u not in inside and u not in self.hard]
            seen = set()
            for u0 in loose:
                if u0 in seen:
                    continue
                comp, todo = {u0}, [u0]
                while todo:
                    u = todo.pop()
                    for b in self.touch[u]:
                        if b in loose and b not in comp:
                            comp.add(b)
                            todo.append(b)
                seen |= comp
                ext = {b for u in comp for b in self.touch[u] if b not in self.hard and b not in comp}
                if len(comp) > own or any(self.U[u].get("fixed") for u in comp):
                    continue                                # not something the designer left out: the thing the sub-assembly belongs to
                if ext and ext <= inside:
                    inside |= comp
                    changed = True
            for u in mine:
                if u in inside or u not in self.hard:
                    continue
                if self.kind[u] == "fastener":
                    members = self.sgroups[self.sgroup_of[u]]["members"]
                    if members and members <= inside and not self.told_to_wait(u, inside):
                        inside.add(u)
                        changed = True
                elif self.goes_along(u, inside):
                    inside.add(u)
                    changed = True
        return [u for u in self.ids if u in inside]

    def travelling(self, bset):
        """The largest part of a sub-assembly that reaches the rest as one rigid body: the units that hit
        something on the way are left out (with the screws and inserts that depend on them) and fitted on the
        spot afterwards. -> (units, left out) or (None, [])."""
        units, left = list(bset), []
        solid0 = len([u for u in bset if u not in self.hard])
        for _ in range(4):
            dirs = self.group_dirs(units)
            if not self.pick_dir(units, dirs, self.mask, lo=60.0, hi=250.0)["blockers"]:
                return units, left
            best = None
            for d, _src in dirs:
                reach = self.reach_of(units, d)
                hit = set()
                for b in self.near(units, d, reach, self.mask):
                    for a in units:
                        if a not in hit and self.g.blocked_at(a, d, reach, b) is not None:
                            hit.add(a)
                key = (len([a for a in hit if a not in self.hard]), len(hit))
                if best is None or key < best[0]:
                    best = (key, hit)
            drop = set(best[1])
            keep = set(units) - drop
            changed = True
            while changed:                               # hardware goes with what it holds
                changed = False
                for u in list(keep):
                    if u not in self.hard:
                        continue
                    if self.kind[u] == "fastener":
                        gone = not self.sgroups[self.sgroup_of[u]]["members"] <= keep
                    else:
                        gone = not self.goes_along(u, keep)
                    if gone:
                        keep.discard(u)
                        changed = True
            solid = [u for u in units if u in keep and u not in self.hard]
            if len(solid) < 2 or len(solid) < 0.5 * solid0:
                return None, []
            comp, todo = {solid[0]}, [solid[0]]          # what stays must still hold together
            while todo:
                u = todo.pop()
                for b in self.touch[u]:
                    if b in keep and b not in comp:
                        comp.add(b)
                        todo.append(b)
            if any(u not in comp for u in solid):
                return None, []
            left += [u for u in units if u not in keep]
            units = [u for u in units if u in keep]
        return None, []

    def hardware_of(self, keep):
        """`keep` without the screws and inserts whose parts are not all in it: hardware goes with what it holds."""
        keep = set(keep)
        changed = True
        while changed:
            changed = False
            for u in list(keep):
                if u not in self.hard:
                    continue
                if self.kind[u] == "fastener":
                    gone = not self.sgroups[self.sgroup_of[u]]["members"] <= keep
                else:
                    gone = not self.goes_along(u, keep)
                if gone:
                    keep.discard(u)
                    changed = True
        return keep

    def closing_in(self, bset):
        """The mirror of travelling(): parts of a sub-assembly that would close in parts which come LATER and which
        cannot come first, because they rest on the sub-assembly itself (the plate that clamps a bearing, when the
        bearing and its housing belong to a chapter that follows). Built on the bench with the rest they would leave
        those parts no way in; left out, they are fitted in place once what they close in is there. Whether the
        sub-assembly travels to what is there (travelling) or what is still to come travels to it (here) is the same
        relative motion: the choice of what is built on the bench must not depend on which side is built first.
        A part is only left out when, with it gone, the closed-in part has a free way in and the part itself still has
        one afterwards; a fit drawn as interference blocks both ways and leaves the sub-assembly as it is.
        -> (units that stay, units left out, {closed-in part: [parts left out for it]})"""
        units, left, why = list(bset), [], {}
        solid0 = len([u for u in bset if u not in self.hard])
        for _ in range(3):
            inside = set(units)
            bmask = np.zeros(len(self.ids), dtype=bool)
            for u in units:
                bmask[self.idx[u]] = True
            drop = set()
            later = sorted({x for u in units if u not in self.hard for x in self.touch[u]
                            if x not in inside and x not in self.placed and x not in self.hard and x not in left and self.kind[x] != "belt"
                            and not self.supporters(x)}, key=lambda x: (self.U[x]["treeOrder"], x))
            for x in later:
                dirs = self.cand_dirs(x)
                pick = self.pick_dir([x], dirs, bmask)
                if not pick["blockers"] and not pick["far"]:
                    continue                            # it has a free way in, all the way from where it starts
                best = None
                for d, src in dirs:                     # over the whole way in, as the checks will measure it
                    bl = set(self.all_blockers([x], d, bmask))
                    dist = self.travel([x], d, self.score_dir([x], d, src, bmask)[1])
                    bl |= set(far_hits(self, [x], d, min(self.reach_of([x], d), dist), dist, bmask))
                    key = (len([b for b in bl if b not in self.hard]), len(bl))
                    if best is None or key < best[0]:
                        best = (key, bl)
                cut = {b for b in best[1] if b not in self.hard}
                if not cut:
                    continue
                after = np.zeros(len(self.ids), dtype=bool)
                for b in self.hardware_of(inside - best[1]):     # the screws of what is left out wait with it
                    after[self.idx[b]] = True
                after[self.idx[x]] = True
                if all(any(self.first_blocker([b], d, after) is None for d, _ in self.cand_dirs(b)) for b in cut):
                    drop |= best[1]
                    why[x] = sorted(cut)
            if not drop:
                break
            keep = self.hardware_of(inside - drop)
            solid = [u for u in units if u in keep and u not in self.hard]
            if len(solid) < 2 or len(solid) < 0.5 * solid0:
                return list(bset), [], {}
            comp, todo = {solid[0]}, [solid[0]]          # what stays must still hold together
            while todo:
                u = todo.pop()
                for b in self.touch[u]:
                    if b in keep and b not in comp:
                        comp.add(b)
                        todo.append(b)
            if any(u not in comp for u in solid):
                return list(bset), [], {}
            left += [u for u in units if u not in keep]
            units = [u for u in units if u in keep]
        return units, left, why

    def reset_view(self, mask):
        self.mask = mask
        self.version += 1
        self._free_memo = {}

    def _after(self, learnt):
        after = defaultdict(set)
        for src in (self.rule_after, learnt):
            for k, v in src.items():
                after[k] |= set(v)
        return dict(after)

    def _fresh(self):
        self.reset_view(np.zeros(len(self.ids), dtype=bool))
        self.placed, self.records, self.log, self.deferred_log, self.cluster_log = {}, [], [], [], []
        self.sub_count, self.cluster_depth = Counter(), 0
        self.mod_open, self.mod_done, self.prep_chapters, self.opt_done = dict(self.mod_unit), {}, [], set()
        self.late_phase, self.late_wait, self.late_hit = True, set(), False
        self.rules.reset()

    def plan(self):
        """Plan with the owner's rules. A belt answer that cannot be followed must not leave half of itself in
        the plan: the plan is made again without it, and the answer comes back "not applied" with the reason."""
        self._plan_all()
        off = {b: (it, it["note"]) for b, it in self.rule_belt.items()
               if it["state"] == "not applied" and it["rule"]["when"] in ("with motor", "before driven pulley")}
        if off:
            say("planning again without the belt rules that cannot be followed: %s" % ", ".join(sorted(off)))
            self.belt_off = off
            self.early, self.belt_tries, self.belt_given_up = {}, Counter(), {}
            self._belt_holds()
            self._plan_all()

    def _plan_all(self):
        """Plan; if a part ended up with no way in only because a board or a cover went on before it, plan once
        more with that learnt (a rule the first pass cannot apply across chapters and bench builds). Then the
        belts: one that is closed in where it appears is planned again, laid in before what closes it in."""
        self.lessons, self.nolesson_used = [], set()
        self.after = self._after({})
        self._fresh()
        self.plan_once()
        after = defaultdict(set)
        for r in self.records:
            bl = r.get("blockers") or []
            x = r["units"][0]
            if r["kind"] != "part" or not bl or self.klass(x) >= 4 or not all(self.klass(b) >= 4 and b not in self.hard for b in bl):
                continue
            for b in bl:
                if b in self.rule_nolesson:
                    self.nolesson_used.add(b)
                    self.lessons.append({"first": [x], "then": [b], "result": "not used: the owner says the other order is right",
                                         "why": "%s had no way in once %s was on" % (x, b)})
                    continue
                if b in self.mod_unit and x not in self.mod_unit[b]["set"]:
                    self.lessons.append({"first": [x], "then": [b], "why": "%s had no way in once %s was on" % (x, b),
                                         "result": "not used: %s is part of the owner's module %s, which is built first and arrives as one piece" % (b, self.mod_unit[b]["name"])})
                    continue
                after[b].add(x)
                self.lessons.append({"first": [x], "then": [b],
                                     "why": "%s had no way in once %s was on; planned again with it placed first" % (x, b)})
        for r in self.records:
            bl = r.get("shut_by") or []
            if r["kind"] != "screws" or not bl or not all(self.klass(b) >= 4 and b not in self.hard for b in bl):
                continue
            members = sorted(m for m in self.sgroups[r["sgroup"]]["members"] if m not in self.hard and m not in bl)
            for b in bl:
                why = "the %s screws that hold %s had no way in once %s was on" % (
                    self.finfo[self.sgroups[r["sgroup"]]["mesh"]]["shown"], " and ".join(members), b)
                if b in self.rule_nolesson:
                    self.nolesson_used.add(b)
                    self.lessons.append({"first": members, "then": [b], "why": why, "result": "not used: the owner says the other order is right"})
                    continue
                if b in self.mod_unit and not set(members) <= self.mod_unit[b]["set"]:
                    self.lessons.append({"first": members, "then": [b], "why": why,
                                         "result": "not used: %s is part of the owner's module %s, which is built first and arrives as one piece" % (b, self.mod_unit[b]["name"])})
                    continue
                after[b].update(members)
                # ... and after the screws themselves: their parts can all be there while the screws are not in yet
                # (one of them in a bench build, the other on the thing it is carried to)
                after[b].update(r["units"])
                self.lessons.append({"first": members, "then": [b], "why": why + "; planned again with the cover after them"})
        if after:
            say("planning again: %s" % "; ".join("%s before %s" % (", ".join(l["first"]), ", ".join(l["then"])) for l in self.lessons if not l.get("result")))
            first_blocked = sum(1 for r in self.records if r.get("blockers") or r.get("shut_by"))
            keep = (self.records, self.placed, self.chapters, self.bench_decisions, self.log, self.deferred_log, self.cluster_log)
            self.after = self._after(after)
            self._fresh()
            self.plan_once()
            if sum(1 for r in self.records if r.get("blockers") or r.get("shut_by")) > first_blocked:
                (self.records, self.placed, self.chapters, self.bench_decisions, self.log, self.deferred_log, self.cluster_log) = keep
                for l in self.lessons:
                    l.setdefault("result", "the second plan had more blocked parts than the first; the first plan was kept")
                self.after = self._after({})
        for _ in range(8):
            if not self.learn_belts():
                break
            say("planning again: %s" % ("; ".join("%s laid in before %s" % kv for kv in sorted(self.early.items())) or "belts back where they were"))
            self._fresh()
            self.plan_once()
        self.finish_rules()

    def finish_rules(self):
        """What became of the rules that are not settled inside one planning step."""
        for it, ok, note in self.fixed_rules + self.belt_fixed + self.module_fixed:
            Rules.mark(it, ok, note)
        for t in self.tops:
            done = self.mod_done.get(t["name"])
            levels = list(t["chain"])
            while levels:
                m = levels.pop(0)
                levels += [x for h in m["held"] for x in h["chain"]]
                Rules.mark(m["it"], bool(done), "" if done else "no chapter of the plan came to any of its parts")
        put = {u for r in self.records if not r.get("move") for u in r["units"]}
        for u, it in sorted(self.rule_last.items()):
            Rules.mark(it, u in put, "" if u in put else "the plan has no step that places %s" % u)
        if self.start_rule:
            u = self.start_unit
            begins = [r for r in self.records if r["kind"] == "first" and u in r["units"]]
            Rules.mark(self.start_rule, bool(begins), "" if begins else "%s goes on as part of something that is built before the rest, so the build cannot start with it" % self.label(u))
        for it in self.rule_optional:
            if id(it) not in self.opt_done:
                Rules.mark(it, False, "the chapter it should follow was never planned")
        for u in self.nolesson_used:
            Rules.mark(self.rule_nolesson[u], True)
        for u, it in self.rule_nolesson.items():
            if it["state"] is None:
                Rules.mark(it, False, "the planner never put anything before %s on its own, so there is nothing to turn round" % self.label(u))
        for u, it in sorted(self.rule_pre.items()):
            if it["state"] is not None:
                continue
            joined = any(r["kind"] == "mount" and r.get("full_name") and u in r["units"] for r in self.records)
            if it["rule"].get("allow", True) == joined:
                Rules.mark(it, True)                # the plan does what the rule says, whatever led to it
            elif joined:
                Rules.mark(it, False, "%s is still joined on the bench first: the planner found no order in which its parts go on one by one" % self.label(u))
            else:
                Rules.mark(it, False, "the planner joins parts on the bench only where their screws could not be reached once the parts are in place. "
                                      "For %s it finds no such screws, so the parts go on one by one. If the order is wrong, say which part goes on before which "
                                      "({\"rule\": \"before\", \"first\": ..., \"then\": ...} in review/rules.json)" % self.label(u))
        at = {}
        for i, r in enumerate(self.records):
            for u in r["units"]:
                at[u] = i                           # the last record that lists it: where it arrives
        def apart(u, v):
            """The last record that lists u without v (two parts of one module arrive together in the end)."""
            return max((i for i, r in enumerate(self.records) if u in r["units"] and v not in r["units"]), default=-1)
        for (f, t), it in sorted(self.rule_after_item.items()):
            if f in at and t in at and (at[f] < at[t] or (at[f] == at[t] and -1 < apart(f, t) < apart(t, f))):
                Rules.mark(it, True)
            else:
                Rules.mark(it, False, "the planner could not put %s before %s: it has no place for it earlier (nothing to rest on yet, no free way in, or it belongs to a sub-assembly that is mounted later)" % (
                    self.label(f), self.label(t)))
        came = {}
        for i, r in enumerate(self.records):
            for u in r["units"]:
                came.setdefault(u, i)                # the first record that lists it: where it is put in
        for b, it in sorted(self.rule_belt.items()):
            when = it["rule"]["when"]
            rec = next((r for r in self.records if r["kind"] == "belt" and r["units"] == [b]), None)
            if rec is None or it["state"] == "not applied" or b in self.belt_off:
                continue
            if when == "before housing":
                if rec.get("early"):
                    Rules.mark(it, True)
                elif b in self.belt_given_up:
                    Rules.mark(it, False, "%s is closed in from the first step at which the parts round it exist: %s" % (self.label(b), self.belt_given_up[b]))
                else:
                    Rules.mark(it, False, "at the step where %s goes on nothing closes it in: it slides on freely along its pulley axis, so there is no housing to put it before" % self.label(b))
            elif when == "after pulleys":
                Rules.mark(it, True)
            else:
                gis = [gi for gi, belt in self.hold.items() if belt == b]
                waited = [gi for gi in gis if all(came.get(u, -1) > came[b] for u in self.sgroups[gi]["units"])]
                if not gis:
                    continue                            # settled when the model was read
                if when == "with motor":
                    good = len(waited) == len(gis)
                    note = ("the motor that drives %s is screwed down in an earlier chapter (a bench build or a pre-assembly), where the belt's other pulley "
                            "does not exist yet, so the belt cannot be on before its screws are tightened" % self.label(b))
                else:                                   # the screws that fasten the pulley itself: it is their last part to arrive
                    good, bolted = False, False
                    for x in self.belt_driven.get(b, []):
                        bolt = [gi for gi in self.stacks_with.get(x, []) if gi in gis
                                and max(came.get(m, -1) for m in self.sgroups[gi]["members"] if m not in self.hard) == came.get(x)]
                        good = good or (bool(bolt) and all(gi in waited for gi in bolt))
                        bolted = bolted or bool(bolt)
                    note = ("the driven pulley of %s is bolted down in an earlier chapter (a bench build or a pre-assembly), before the belt's other pulley "
                            "exists, so the belt cannot be on first" % self.label(b)) if bolted else (
                            "no screws bolt the driven pulley of %s down by itself: the screws through it wait for another part that comes later, "
                            "so there is no bolting down to put the belt before" % self.label(b))
                Rules.mark(it, good, "" if good else note)
        for b, (it, note) in sorted(self.belt_off.items()):
            it["state"], it["note"] = "not applied", note
        for it, made, none in self.general:                 # "motors", "covers last": as good as what they became
            bad = [x for x in made if x["error"] or x["state"] == "not applied"]        # (an action is settled later, and always followed)
            Rules.mark(it, len(bad) < len(made), none if not made else "" if not bad else "%d of %d cannot be done so: %s" % (len(bad), len(made), bad[0]["note"] or bad[0]["error"]))

    def plan_once(self):
        order = self.chapter_order()
        groups = self.parts["groups"]
        undecided = {uid for g in groups for uid in g["members"]}     # sub-assemblies whose chapter has not come yet
        self.chapters, self.bench_decisions = [], []
        self.overdue = set()
        self.last = False
        self.bench_now = self.opt_now = False
        arm_chapters = []
        for ci, dch in enumerate(order):
            self.designer_chapter = dch
            self.last = ci == len(order) - 1
            mine = [uid for uid in self.ids if self.U[uid]["chapter"] == dch and uid not in self.opt_units]
            my_groups = [g for g in groups if g["members"] and self.U[g["members"][0]]["chapter"] == dch]
            for g in my_groups:
                undecided -= set(g["members"])
            self.eligible = {u for u in self.ids if u not in undecided and u not in self.opt_units}
            self.scope = [u for u in self.ids if u in self.eligible]
            bench = None
            for g in sorted(my_groups, key=lambda g: -len(g["members"])):
                bset = self.bench_closure(self.bench_set([u for u in g["members"] if u not in self.opt_units] if self.opt_units else g["members"]), mine)
                if self.tops:                           # a module of the owner goes into the bench build whole
                    bset = self.keep_modules([u for u in bset if u not in self.placed], add=True)
                waits = {u for u in bset if any(b not in self.placed and b not in bset for b in self.after.get(u, ()))}
                if waits:
                    keep = set(bset) - waits
                    keep = {u for u in keep if u not in self.hard or (
                        self.sgroups[self.sgroup_of[u]]["members"] <= keep if self.kind[u] == "fastener" else self.goes_along(u, keep))}
                    bset = [u for u in bset if u in keep]
                leave = {u for u in bset if u in self.rule_leave}
                leave |= {u for u in bset if self.kind[u] == "belt" and any(w in leave for w in self.wrapped(u))}
                if leave:                               # the owner's rule: these are fitted after the mount, not on the bench
                    keep = set(bset) - leave
                    keep = {u for u in keep if u not in self.hard or (
                        self.sgroups[self.sgroup_of[u]]["members"] <= keep if self.kind[u] == "fastener" else self.goes_along(u, keep))}
                    bset = [u for u in bset if u in keep]
                    for u in leave:
                        Rules.mark(self.rule_leave.get(u), True)
                if self.mod_open:                       # ... or not at all, when one of its parts has to wait
                    bset = self.keep_modules(bset, add=False)
                closed = {}
                if self.mask.any() and bench is None:
                    bset, shut, closed = self.closing_in(bset)
                    if self.mod_open and self.keep_modules(bset, add=False) != bset:
                        whole = self.keep_modules(bset, add=False)
                        shut, bset = shut + [u for u in bset if u not in set(whole)], whole
                if not bset and all(u in self.opt_units for u in g["members"]):
                    continue                            # all that is left of it belongs to optional chapters: nothing to decide
                dec = {"group": g["id"], "chapter": dch, "units": len(g["members"]), "bench_units": len(bset),
                       "added_from_outside_the_group": [u for u in bset if u not in set(g["members"])]}
                if leave:
                    dec["left_out_by_the_owner"] = sorted(leave)
                if closed:
                    dec["left_out_because_it_would_close_in_later_parts"] = [
                        {"left_out": v, "would_close_in": x} for x, v in sorted(closed.items())]
                    dec["left_for_later"] = shut
                rule = self.rule_bench.get(g["id"])
                told = rule["rule"]["where"] if rule else None
                held = next((pin for pin in self.pinned if len(set(bset) & pin) >= 0.5 * len(pin)), None)
                if told == "in place" and held is not None:
                    Rules.mark(rule, False, held.why % "it")
                    told = "bench"
                if not self.mask.any():
                    dec.update(choice="in place", why="nothing is built yet; this is where the build starts")
                    Rules.mark(rule, told == "in place", "" if told == "in place" else "nothing is built yet when this chapter starts, so there is nothing to mount it on: change the chapter order first")
                elif bench is not None:
                    dec.update(choice="in place", why="another sub-assembly of this chapter is already built on the bench; only one can be mounted by the first step of a chapter")
                    Rules.mark(rule, told == "in place", "" if told == "in place" else "another sub-assembly of the same chapter is already built on the bench, and the planner mounts only one per chapter")
                elif told == "in place":
                    dec.update(choice="in place", why="the owner's rule: built part by part in place")
                    Rules.mark(rule, True)
                elif not bset:                          # a part that is fitted later keeps the module that holds it off the bench too
                    dec.update(choice="in place", why="nothing of it is left for the bench: every part waits, or is in a module with a part that waits")
                    Rules.mark(rule, False, "nothing of it is left to build on the bench: every part waits for something, or is in a module with a part that waits")
                else:
                    pick = self.pick_dir(bset, self.group_dirs(bset), self.mask, lo=60.0, hi=250.0)
                    part, left = (bset, []) if not pick["blockers"] else self.travelling(bset)
                    if part is not None and left and self.mod_open and self.keep_modules(part, add=False) != part:
                        whole = self.keep_modules(part, add=False)
                        left, part = left + [u for u in part if u not in set(whole)], whole
                    if part is None and told == "bench":
                        dec.update(choice="bench", why="the owner's rule; as one rigid body it has no free straight way in, so the mount step is flagged")
                        bench = (g, bset)
                        Rules.mark(rule, True, "built on the bench as told, but the mount step is flagged: no free straight way in was found for it as one piece")
                    elif part is None:
                        dec.update(choice="in place", why="cannot travel to the rest as one rigid body: blocked in all %d tried directions, least bad by %s" % (
                            len(self.group_dirs(bset)), ", ".join("%s at %.0f mm" % kv for kv in sorted(pick["blockers"].items(), key=lambda kv: kv[1])[:4])))
                    elif left:
                        solid = [u for u in left if u not in self.hard]
                        dec.update(choice="bench", bench_units=len(part), left_for_later=left,
                                   why="travels to the rest as one rigid body once %s %s left out; %s fitted after it is mounted" % (
                                       self.names(solid or left, 4) + (" (with %d screws)" % (len(left) - len(solid)) if solid and len(left) > len(solid) else ""),
                                       "is" if len(solid or left) == 1 else "are", "that is" if len(solid or left) == 1 else "those are"))
                        bench = (g, part)
                    else:
                        dec.update(choice="bench", why="travels to the rest as one rigid body along a free straight path (%s)" % pick["src"])
                        bench = (g, bset)
                    if dec["choice"] == "bench":
                        Rules.mark(rule, True)
                self.bench_decisions.append(dec)
            sid = slug(dch)
            title = chapter_title(dch)
            arm_ids = [c["id"] for c in self.chapters if not c.get("optional")]
            if bench is None:
                self.chapters.append({"id": sid, "title": title, "context": list(arm_ids), "designer": dch, "bench": False})
                arm_chapters.append(sid)
                todo = [u for u in mine if u not in self.hard] + sorted(self.overdue)
                self.overdue = set(self.run_chapter(sid, todo, can_defer=not self.last))
                self.optional_after(dch)
                continue
            g, bset = bench
            inside = set(bset)
            self.eligible -= inside
            self.scope = [u for u in self.ids if u in self.eligible]
            # units that the arriving sub-assembly would shut in go on first: they open the chapter that mounts it
            # (found here, while the rest is what the view holds; placed below, when that chapter exists)
            pre = [x for x in self.would_trap(bset, self.scope) if x not in self.hard]
            arm_scope, arm_eligible = list(self.scope), set(self.eligible)
            called = str(self.rule_bench[g["id"]]["rule"].get("name") or "").strip() if g["id"] in self.rule_bench else ""
            major = (called and slug(called) == sid) or len(bset) >= 0.6 * len(mine)
            bench_id = sid if major else slug(g["file"])
            if not major and bench_id in {c["id"] for c in self.chapters} | {slug(self.U[u]["chapter"]) for u in self.ids}:
                bench_id += "-bench"                    # a chapter is called after this very sub-assembly: two chapters, two ids
            gname = called or (title if major else chapter_title(g["file"]))
            if not called and is_default_name(dch if major else g["file"]):
                # a sub-assembly SolidWorks named by itself ("Assem2") says nothing to the reader: call it after its largest part
                frame0 = [u for u in bset if self.kind[u] == "part" and u not in self.cover] or [u for u in bset if u not in self.hard]
                if frame0:
                    gname = "%s sub-assembly" % self.label(max(frame0, key=lambda u: self.g.diag([u])))
            glow = gname if re.match(r"^[A-Z0-9]{2}", gname) else gname[:1].lower() + gname[1:]
            bench_title = "Build the %s on the bench" % glow
            arm_mask = self.mask
            self.reset_view(np.zeros(len(self.ids), dtype=bool))
            self.bench_now = True
            self.eligible = set(bset)
            self.scope = list(bset)
            self.chapters.append({"id": bench_id, "title": bench_title, "context": [], "designer": dch, "bench": True, "group": g["id"],
                                  "result": glow})
            root = self.main_body(bset)
            self.run_chapter(bench_id, [u for u in bset if u not in self.hard], can_defer=False, root=root)
            built = [u for u in bset if u in self.placed]
            self.bench_now = False
            self.reset_view(arm_mask)
            arm_eligible -= set(built)
            arm_scope = [u for u in arm_scope if u in arm_eligible]
            mount_id = sid + "-mount" if major else sid
            mount_title = "Mount the %s" % glow if major else title
            self.chapters.append({"id": mount_id, "title": mount_title, "context": [c["id"] for c in self.chapters if not c.get("optional")],
                                  "designer": dch, "bench": False, "mounts": bench_id})
            arm_chapters.append(mount_id)
            self.eligible, self.scope = arm_eligible, arm_scope
            self.todo = set(pre)
            for x in pre:
                if not self.want(mount_id, x, why="placed before the %s arrives, which would shut it in" % g["id"]):
                    self.log.append("%s would be shut in by the arriving %s but could not be placed before it" % (x, g["id"]))
                elif self.U[x]["chapter"] != dch:
                    self.records[self.placed[x]]["flags"].append("fitted here, before its own chapter: the %s, which is mounted next, would shut it in" % glow)
            self.todo = set()
            self.lay_belts_before(mount_id, built, force=True)
            pick = self.pick_dir(built, self.group_dirs(built), self.mask, lo=60.0, hi=250.0)
            flags = [] if self.told_bench(g["id"]) else [
                "bench build proposed: only the owner knows whether this sub-assembly is really built on its own first"]
            if pick["far"]:
                flags.append(FAR_TEXT + ", ".join("%s at %.0f mm" % kv for kv in sorted(pick["far"].items(), key=lambda kv: kv[1])[:4]))
            if pick["blockers"]:
                flags.append("BLOCKED in every tried direction; least bad shown: " + ", ".join(
                    "%s at %.0f mm" % kv for kv in sorted(pick["blockers"].items(), key=lambda kv: kv[1])[:4]))
            dist = self.travel(built, pick["d"], pick["engage"], lo=60.0, hi=250.0)
            dist, hit = self.clear_start(built, pick["d"], dist, self.mask)
            if hit:
                flags.append("start pose overlaps %s" % ", ".join(hit[:3]))
            self.record(mount_id, "mount", built, pick["d"], dist, "slide", False,
                        "the finished %s moves as one rigid body; direction: %s, free over its own length + %g mm" % (g["id"], pick["src"], CLEAR_EXTRA),
                        flags, [b for b in self.partners(built) if b not in self.hard][:3], pick["src"], move=True,
                        extra={"group": g["id"], "bench": bench_id, "name": gname, "blockers": sorted(pick["blockers"])})
            self.eligible = {u for u in self.ids if u not in undecided and u not in self.opt_units}
            self.scope = [u for u in self.ids if u in self.eligible]
            self.todo = set()
            self.flush(mount_id)
            todo = [u for u in mine if u not in self.hard and u not in self.placed] + sorted(self.overdue)
            self.overdue = set(self.run_chapter(mount_id, todo, can_defer=not self.last))
            self.optional_after(dch)
        # whatever is still missing goes to the end, flagged
        chap = [c for c in self.chapters if not c.get("optional")][-1]["id"]
        self.eligible = set(self.ids)
        self.last = True
        for u in [u for u in self.ids if u not in self.placed]:
            if u in self.placed:
                continue
            if self.kind[u] == "fastener":
                gi = self.sgroup_of[u]
                self.place_screws(chap, gi, [x for x in self.sgroups[gi]["units"] if x not in self.placed])
                self.records[-1]["flags"].append("FORCED at the end: its stack never became complete (missing: %s)" % ", ".join(
                    m for m in self.sgroups[gi]["members"] if m not in self.placed))
            else:
                self.record(chap, "part", [u], self.up, 60.0, "slide", False, "forced at the end: no rule placed it",
                            ["FORCED at the end: no rule placed this unit"], [])
        if self.prep_chapters:                  # the preparation phase: in the order of the owner's rules
            self.chapters = sorted(self.prep_chapters, key=lambda c: c["rank"]) + self.chapters
        pos = {c["id"]: i for i, c in enumerate(self.chapters)}
        order = sorted(range(len(self.records)), key=lambda i: (pos[self.records[i]["chapter"]], i))
        new_at = {old: new for new, old in enumerate(order)}
        self.records = [self.records[i] for i in order]
        self.placed = {u: new_at[i] for u, i in self.placed.items()}
        if self.mod_done:
            self.link_contexts()
        self.name_results()

    def name_results(self):
        """Every chapter that builds something a later step mounts as one piece says what that thing is
        called ("result": a short noun phrase without article), and the mount step uses that name. A pre-assembly is
        named after its largest part ("table assembly"); its members are listed in the mount step's text, not in
        the chapter title. Names and titles are made distinct here, when all chapters are known."""
        subs = [c for c in self.chapters if c.get("sub")]
        taken = Counter(c["result"].lower() for c in self.chapters if c.get("result") and not c.get("sub"))
        plain = lambda c: low_first(re.sub(r" \(unnamed in the CAD\)$", "", self.label(c["root"])))
        short = {c["id"]: low_first(short_label(self.label(c["root"]))) for c in subs}
        for c in subs:
            base = short[c["id"]]
            twins = [x for x in subs if short[x["id"]].lower() == base.lower()]
            where = ""
            if len(twins) > 1:                              # two pre-assemblies around the same kind of part: say which
                if len({plain(x).lower() for x in twins}) == len(twins):
                    base = plain(c)                         # the remark in brackets tells them apart
                else:
                    parent = next((x for x in self.chapters if x["id"] == c.get("parent")), None)
                    if parent:
                        where = " of the %s" % re.sub(r"^(mount|build) the | on the bench$", "", low_first(parent["title"]))
            res = (base if re.search(r"\bassembly$", base) else "%s assembly" % base) + where
            n = 1
            while taken[(res if n == 1 else "%s %d" % (res, n)).lower()]:
                n += 1
            res = res if n == 1 else "%s %d" % (res, n)
            taken[res.lower()] += 1
            c["result"] = res
            c["title"] = "Pre-assemble %s" % the(re.sub(r" assembly\b", "", res, count=1))
        seen = Counter()
        for c in self.chapters:                             # titles stay distinct
            t = c["title"]
            seen[t.lower()] += 1
            if seen[t.lower()] > 1:
                c["title"] = "%s (%d)" % (t, seen[t.lower()])
        result = {c["id"]: c["result"] for c in self.chapters if c.get("result")}
        for r in self.records:
            if r["kind"] == "mount" and r.get("bench") in result:
                r["name"] = result[r["bench"]]
        self.result = result


# ====================================================================== from the plan to steps.json
def cap(s):
    return s[:1].upper() + s[1:]


def inferred(kind, text):
    return {"kind": kind, "text": text, "source": "inferred", "confirmed": False}


SEAT_VERB = {"bearing": "Seat it in %s.", "motor": "It mounts on %s.", "pcb": "It sits on %s.", "pulley": "Push it onto %s.",
             "coupler": "Push it onto %s.", "sensor": "It sits on %s."}


def goes_through(p, u, ring):
    """Is `ring` a bearing that sits around the part `u` (a shaft)? Seen on a bearing that stands square to the CAD's axes:
    between its two faces there is something of the part, and all of that is well inside the bearing's outside."""
    if p.kind.get(ring) != "bearing" or p.kind.get(u) != "part":
        return False
    lo, hi = np.array(p.g.box[ring][0]), np.array(p.g.box[ring][1])
    size = hi - lo
    k = int(np.argmin(size))
    a, b = [i for i in range(3) if i != k]
    if abs(size[a] - size[b]) > 0.02 * size[a] or size[k] > 0.9 * size[a]:
        return False
    lo, hi = lo.copy(), hi.copy()
    lo[k], hi[k] = lo[k] + 0.25 * size[k], hi[k] - 0.25 * size[k]
    x = p.g.light[u] ^ m3.Manifold.cube(tuple(hi - lo)).translate(tuple(lo))
    if x.is_empty():
        return False
    bb = x.bounding_box()
    return all(bb[i + 3] - bb[i] < 0.9 * size[i] and abs(bb[i + 3] + bb[i] - lo[i] - hi[i]) < 0.1 * size[i] for i in (a, b))


def describe(p, recs, arrived=None):
    """Title, text, tools and notes of one planned step (one record, or several screw or insert records
    that were merged into one step), built from names and counts only. `arrived`: unit -> index of the
    record that last brought it in (a mount counts), to say which of two parts is the new one."""
    lab = p.label
    arrived = arrived if arrived is not None else p.placed
    r = recs[0]
    units, k = r["units"], r["kind"]
    att = [b for b in r["attach"][:2]]
    tools, notes = [], []
    if k == "first" and r.get("prep"):
        return "Take %s" % the(lab(units[0])), "Its heat-set inserts go in before it is built in.", tools, notes
    if k == "first":
        built = getattr(p, "result", {}).get(r.get("chapter"))
        ch = next((c for c in p.chapters if c["id"] == r.get("chapter")), None)
        if built or (ch is not None and ch.get("bench")):
            # built on the bench and mounted later, whatever the part is: also the fixed part of the CAD, when the
            # owner's chapter order puts its chapter at the end
            text = "Put it on the bench. The rest of %s is built onto it." % (the(built) if built else "this sub-assembly")
        elif len([u for u in p.ids if u not in p.hard]) == 1:
            text = "It is the only part of the model." if len(p.ids) == 1 else "It is the only part; everything else is screws and inserts."
        elif p.U[units[0]].get("fixed"):
            text = "This is the fixed part. Everything else is built onto it."
        elif ch is not None:
            # built in place with nothing there yet: the start of the whole build, which is not the CAD's fixed part
            text = "The build starts with this part." + (" Everything else is built onto it." if any(b not in p.hard for b in p.touch.get(units[0], ())) else "")
        else:
            text = "Put it on the bench. The rest of this sub-assembly is built onto it."
        if r.get("fitted"):
            text += " It comes with %s fitted." % count_phrase(r["fitted"], "heat-set insert" + ("" if r["fitted"] == 1 else "s"))
        return "Start with %s" % the(lab(units[0])), text, tools, notes
    if k == "action":                           # the owner's words: a step without parts
        return str(r.get("title") or "Action"), str(r.get("text") or ""), [str(t) for t in r.get("tools") or []], notes + list(r.get("notes") or [])
    if k == "start":                            # a module prepared earlier is what this chapter starts with
        name = low_first(r.get("name") or "sub-assembly")
        built = getattr(p, "result", {}).get(r.get("chapter"))
        text = "Take the %s you prepared earlier." % name
        if built and built.lower() != name.lower():
            text += " The rest of %s is built onto it." % the(low_first(built))
        return "Start with the %s" % name, text, tools, notes
    if k == "mount":
        name = r.get("name") or "sub-assembly"
        low = name if re.match(r"^[A-Z0-9]{2}", name) else name[:1].lower() + name[1:]
        seat = [b for b in r["attach"] if p.kind.get(b) != "belt"]      # a belt laid in loosely carries nothing
        onto = the(lab(seat[0])) if seat else "what is already built"
        if r.get("full_name"):
            full = r["full_name"]
            full = full if re.match(r"^[A-Z0-9]{2}", full) else full[:1].lower() + full[1:]
            head, sep, tail = full.partition(" with ")          # the article belongs to the first name, whatever the list ends with
            return ("Mount the %s" % low, "Bring the %s in as one piece: %s, joined on the bench. It goes onto %s." % (low, the(head) + sep + tail, onto), tools, notes)
        text = "Bring the finished %s in as one piece. It goes onto %s." % (low, onto)
        return "Mount the %s" % low, text, tools, notes
    if k == "screws":
        sizes, n_all, dirs = Counter(), 0, []
        for x in recs:
            gr = p.sgroups[x["sgroup"]]
            info = p.finfo[gr["mesh"]]
            sizes[info["shown"]] += len(x["units"])
            n_all += len(x["units"])
            if info["tool"] and info["tool"] not in tools:
                tools.append(info["tool"])
            dirs.append(x["dir"])
        gr = p.sgroups[r["sgroup"]]
        host = lambda u: p.insert_host.get(u) or u if u is not None and p.kind.get(u) == "insert" else u
        ends = [{host(p.sgroups[x["sgroup"]][at]) for x in recs} for at in ("seat", "anchor")]
        posts = next((us for us in ends if len(us) > 1), set())      # equal parts with a single screw each (merge_records)
        the_ = lambda u: "the " + several(lab(u), len(posts)) if u in posts else the(lab(u))
        order = [host(u) for u in gr["order"][::-1]]                 # head side first
        order = [u for i, u in enumerate(order) if u is not None and u not in order[:i] and u not in p.hard]
        seat, anchor = host(gr["seat"]), host(gr["anchor"])
        if seat in p.hard:
            seat = order[0] if order else None
        if anchor in p.hard:
            anchor = order[-1] if order else None
        size_text = join_names(["%d \u00d7 %s" % (c, sz) for sz, c in sizes.items()])
        noun = "screw" if n_all == 1 else "screws"
        if seat and anchor and seat != anchor:
            mid = [u for u in order if u not in (seat, anchor)]
            where = "through %s into %s" % (join_names([the_(u) for u in [seat] + mid]), the_(anchor))
            # the part that came last is the one being fastened: a sub-assembly just mounted counts as new
            newer, older = (seat, anchor) if arrived.get(seat, -1) >= arrived.get(anchor, -1) else (anchor, seat)
            title = "Screw %s to %s" % (the_(newer), the_(older))
        elif seat or anchor:
            where = "into %s" % the(lab(seat or anchor))
            title = "Fasten %s" % the(lab(seat or anchor))
        else:
            where, title = "", "Fit %s %s" % (size_text, noun)
        sides = 1
        for i, d in enumerate(dirs):
            if all(float(d @ e) < 0.9 for e in dirs[:i]) and i > 0:
                sides += 1
        extra = [(w["what"], u, p.with_screw[u][1]) for x in recs for w in x.get("with") or () for u in w["units"]]
        if not extra:
            text = "%s %s%s%s." % (size_text, noun, " " + where if where else "", ", from %d sides" % sides if sides > 1 else "")
            return title, text, tools, notes
        nuts = [u for what, u, _ in extra if what == "nut"]
        count = lambda us: join_names(["%d \u00d7 %s" % (c, n if c == 1 else n + "s") for n, c in Counter(lab(u) for u in us).items()])
        if nuts and order:                                  # it goes through all of them and into the nut
            where = "through %s" % join_names([the(lab(u)) for u in order])
        under = [u for what, u, at in extra if what == "washer" and at == "head"]
        behind = [u for what, u, at in extra if what == "washer" and at == "end"]
        more = [x for x in ("%s under the head%s" % (count(under), "" if n_all == 1 else "s") if under else "",
                            "%s at the other end" % count(behind + nuts) if behind or nuts else "") if x]
        text = "%s %s%s%s, with %s." % (size_text, noun, " " + where if where else "", ", from %d sides" % sides if sides > 1 else "", join_names(more))
        if nuts and all(u in p.pocket for u in nuts):
            text += " %s in %s, so nothing has to hold %s." % (("The nut sits", "its pocket", "it") if len(nuts) == 1 else ("The nuts sit", "their pockets", "them"))
        elif nuts:
            size = sorted({named_size(clean_name(p.U[u]["file"]))[0] for u in nuts if named_size(clean_name(p.U[u]["file"]))} or
                          {p.finfo[p.sgroups[x["sgroup"]]["mesh"]]["dia"] for x in recs})
            tools += ["%s mm spanner" % fnum(SPANNER[d]) for d in size if d in SPANNER]
        return title, text, tools, notes
    if k == "nuts":
        n = sum(len(x["units"]) for x in recs)
        name, host = lab(units[0]), the(lab(r["host"])) if r.get("host") else "the part"
        later = all(u in p.captive for x in recs for u in x["units"])
        return ("Put %s into %s" % ("%d %ss" % (n, name) if n > 1 else "%s %s" % ("an" if name[:1] in "MaeioAEIO" else "a", name), host),
                "%d \u00d7 %s%s.%s" % (n, name, "" if n == 1 else "s", (" %s now: the next part closes %s in." % (("It goes", "it") if n == 1 else ("They go", "them"))) if later else ""),
                tools, notes)
    if k == "inserts":
        n = sum(len(x["units"]) for x in recs)
        host = the(lab(r["host"])) if r.get("host") else "the part"
        tools.append("soldering-iron")
        if not r.get("prep") and not r.get("on_bench"):
            notes.append(inferred("info", "Heat-set inserts are normally pressed in with a soldering iron before the part is mounted. "
                                          "This step shows them going into the part where it sits."))
        return ("Press %s into %s" % ("%d heat-set inserts" % n if n > 1 else "a heat-set insert", host),
                "%d \u00d7 brass heat-set insert%s." % (n, "" if n == 1 else "s"), tools, notes)
    if k == "belt":
        wraps = list(r.get("wraps") or []) or [b for b in r["attach"] if p.kind[b] in ("pulley", "motor")] or r["attach"]
        over = join_names([the(lab(b)) for b in wraps[:3]])
        if r.get("early"):
            closer = r.get("early_name") or the(lab(r["early"]))
            there = [b for b in wraps if b in r.get("there", ())]
            over = join_names([the(lab(b)) for b in wraps[:3] if b not in there])
            notes.append(inferred("warning", "The belt is only laid in here. It is tensioned later." if there else
                                             "The belt is only laid in here. It goes over its pulleys later, and is tensioned then."))
            return ("Lay %s loosely in place" % the(lab(units[0])),
                    "%sIt has to be in before %s is mounted: afterwards it is closed in.%s" % (
                        ("Loop it over %s. " if r.get("round") else "Loop it over %s and leave its other end free. ") % join_names([the(lab(b)) for b in there[:3]]) if there else "",
                        closer, " Later it %sgoes over %s." % ("also " if there else "", over) if over else ""), tools, notes)
        if r.get("hold_text"):
            return "Fit %s" % the(lab(units[0])), ("Loop it over %s. " % over if over else "") + r["hold_text"], tools, notes
        return "Fit %s" % the(lab(units[0])), ("Loop it over %s." % over if over else ""), tools, notes
    uid = units[0]
    name = lab(uid)
    kind = p.kind[uid]
    if kind == "shim":
        n = len(recs)
        return ("Put %s on %s" % ("%d %ss" % (n, name) if n > 1 else the(name), the(lab(att[0]))) if att else "Fit %s" % ("%d %ss" % (n, name) if n > 1 else the(name)),
                "%d \u00d7 %s%s." % (n, name, "" if n == 1 else "s"), tools, notes)
    if len(recs) > 1:                                   # equal parts that go on one after the other (equal_posts)
        what = several(name, len(recs))
        return "Fit %s on %s" % (what, the(lab(att[0]))), "They go on %s." % the(lab(att[0])), tools, notes
    if uid in p.cover:
        title = "Close with %s" % the(name)
    elif kind in ("motor", "pcb"):
        title = "Mount %s" % the(name)
    else:
        title = "Fit %s" % the(name)
    if att:
        if uid in p.cover:
            text = "It closes %s." % the(lab(att[0]))
        else:
            alike = [b for b in r["attach"] if p.U[b]["file"] == p.U[att[0]]["file"]]
            if all(goes_through(p, uid, b) for b in alike):                  # a shaft, in one bearing or in several
                text = "It goes through %s." % the((plural(lab(att[0])) if len(alike) > 1 else None) or lab(att[0]))
            else:                                                            # a board on its standoffs
                text = SEAT_VERB.get(kind, "It goes on %s.") % the((plural(lab(att[0])) if len(alike) > 2 and p.kind[att[0]] == "part" else None) or lab(att[0]))
    else:
        text = "" if p.touch.get(uid) else "Nothing in the CAD touches it: put it where the picture shows."
    pn = part_number(p.U[uid]["file"], kind)
    if pn:
        text = (text + " " if text else "") + "Part number %s." % pn
    if r.get("fitted"):
        text = (text + " " if text else "") + "It comes with %s fitted." % count_phrase(r["fitted"], "heat-set insert" + ("" if r["fitted"] == 1 else "s"))
    if is_default_name(p.U[uid]["file"]) and uid not in p.rule_name_unit and uid not in p.rule_name_file:
        notes.append(inferred("info", "This part still has the name %s gave it (%s). Give it a real name in the CAD or in this step." % (p.cad, clean_name(p.U[uid]["file"]))))
    if kind == "bearing" and unit_label(p.U[uid]["file"], kind).startswith("tapered roller bearing"):
        notes.append(inferred("warning", CONE + CONE_SEE))      # bearing_sides() says more, once the way in is known
    return title, text, tools, notes


def equal_parts(p, a, b):
    """Two units of one CAD file with the same shape (a file can have configurations of different sizes)."""
    if p.U[a]["file"] != p.U[b]["file"]:
        return False
    return p.U[a]["mesh"] == p.U[b]["mesh"] or (abs(p.g.vol[a] - p.g.vol[b]) <= 1e-3 * p.g.vol[a] and abs(p.g.diag([a]) - p.g.diag([b])) < 0.01)


def equal_posts(p, records, i):
    """Equal parts that go on one after the other, each held by single screws of its own (standoffs, spacers, feet): one step
    for the parts and one for their screws, although the plan puts them on one by one. Only when they are one CAD file, go
    onto the same part from the same side, and nothing else comes between them. -> (part records, their screw records,
    index after them) or None."""
    r = records[i]
    u0 = r["units"][0] if r["units"] else None
    if r["kind"] != "part" or r["move"] or p.kind.get(u0) != "part" or u0 in p.cover or not r["attach"]:
        return None
    mine = lambda u: [gr for gr in p.sgroups if u in gr["members"]]
    posts, screws, j = [], [], i
    while j < len(records) and records[j]["chapter"] == r["chapter"]:
        x = records[j]
        if x["kind"] == "part" and len(x["units"]) == 1 and not x["move"] and not x.get("blockers") and not x.get("fitted"):
            u, held = x["units"][0], mine(x["units"][0])
            if (not equal_parts(p, u0, u) or x["attach"][:1] != r["attach"][:1] or x["motion"] != r["motion"] or float(x["dir"] @ r["dir"]) < 0.99 or not held or any(len(gr["units"]) != 1 for gr in held)):
                break
            posts.append(x)
        elif x["kind"] == "screws" and posts and len(x["units"]) == 1 and posts[-1]["units"][0] in p.sgroups[x["sgroup"]]["members"] and not x.get("shut_by"):
            screws.append(x)
        else:
            break
        j += 1
    if len(posts) < 2:
        return None
    if screws:
        # every part has the same screws, and with all the parts there each screw still has its way in
        if len(screws) % len(posts) or len({(p.U[x["units"][0]]["file"], tuple(np.round(x["dir"], 1) + 0.0)) for x in screws}) != 1:
            return None
        there = np.zeros(len(p.ids), dtype=bool)
        for x in records[:j]:
            if x["kind"] != "screws" or x not in screws:
                for u in x["units"]:
                    there[p.idx[u]] = True
        if any(p.first_blocker(x["units"], x["dir"], there) is not None for x in screws):
            return None
    return posts, screws, j


def merge_records(p, records):
    """Records -> lists of records that become one step. Screw groups that were placed in one go and hold the
    same two parts are one step when they are one size (whatever side they enter from: the screws round a
    cover) or enter from one side (two lengths in one lid); likewise the inserts of one host, and equal parts with
    a single screw each (equal_posts)."""
    def host(u):
        return p.insert_host.get(u) or u if u is not None and p.kind.get(u) == "insert" else u

    def each_its_own(gr):
        """A single screw that holds one of several equal parts: what it joins, said by the files."""
        ends = [host(gr["seat"]), host(gr["anchor"])]
        return len(gr["units"]) == 1 and None not in ends and ends[0] != ends[1] and not any(u in p.hard for u in ends)
    out, i = [], 0
    while i < len(records):
        r = records[i]
        together = equal_posts(p, records, i)
        if together:
            posts, screws, i = together
            out += [posts] + ([screws] if screws else [])
            continue
        ring = r["kind"] == "part" and p.kind.get(r["units"][0]) == "shim"
        if ring:                                            # washers and rings of one kind that go on one after the other: one step
            j = i + 1
            while (j < len(records) and records[j]["kind"] == "part" and records[j]["chapter"] == r["chapter"] and r["attach"][:1] == records[j]["attach"][:1]
                   and p.U[records[j]["units"][0]]["file"] == p.U[r["units"][0]]["file"] and float(r["dir"] @ records[j]["dir"]) > 0.9):
                j += 1
            out.append(records[i:j])
            i = j
            continue
        if r["kind"] not in ("screws", "inserts", "nuts") or r.get("status") == "approved":
            out.append([r])
            i += 1
            continue
        j = i
        while j < len(records) and records[j]["kind"] == r["kind"] and records[j]["chapter"] == r["chapter"]:
            j += 1
        run, groups = records[i:j], []
        for x in run:
            if x["kind"] in ("inserts", "nuts"):
                key = (x["kind"][:1], x.get("host"))
            else:
                gr = p.sgroups[x["sgroup"]]
                key = ("s", host(gr["seat"]), host(gr["anchor"]))
            for grp in groups:
                y = grp[0]
                if grp[0]["_key"] != key:
                    continue
                same_size = x["kind"] in ("inserts", "nuts") or p.sgroups[x["sgroup"]]["mesh"] == p.sgroups[y["sgroup"]]["mesh"]
                same_side = float(x["dir"] @ y["dir"]) > 0.9
                if same_side or (same_size and not getattr(p, "split_sides", False)):
                    grp.append(x)
                    break
            else:
                if x["kind"] == "screws" and each_its_own(p.sgroups[x["sgroup"]]):
                    # the single screws of equal parts (four standoffs under one board): one step, when they are one size and side
                    a = p.sgroups[x["sgroup"]]
                    for grp in groups:
                        b = p.sgroups[grp[0]["sgroup"]]
                        if not all(each_its_own(p.sgroups[y["sgroup"]]) for y in grp) or a["mesh"] != b["mesh"] or float(x["dir"] @ grp[0]["dir"]) < 0.99:
                            continue
                        ends = [(host(a[k]), host(b[k])) for k in ("seat", "anchor")]
                        if sum(u == v for u, v in ends) == 1 and all(u == v or equal_parts(p, u, v) for u, v in ends):
                            grp.append(x)
                            break
                    else:
                        x["_key"] = key
                        groups.append([x])
                    continue
                x["_key"] = key
                groups.append([x])
        out.extend(groups)
        i = j
    return out


def shape_records(p, records, chapters):
    """The plan's records, changed by the owner's rules that do not touch the order: where the heat-set
    inserts go, and what the belt steps say. -> (records, chapters); the planner's own lists stay as they are."""
    records = [dict(r) for r in records]
    chapters = [dict(c, context=list(c["context"])) for c in chapters]
    rule = (p.rules.of("inserts") or [None])[-1]
    where = rule["rule"]["where"] if rule else "with part"
    ins = [r for r in records if r["kind"] == "inserts" and r.get("host")]
    if rule:
        Rules.mark(rule, bool(ins), "" if ins else "the model has no heat-set inserts with a host part")
    for r in ins:                                       # on the bench, in the first part of a build, is where they belong anyway
        rh = next((x for x in records if not x.get("move") and r["host"] in x["units"]), None)
        r["on_bench"] = rh is not None and rh["kind"] == "first"
    if where in ("fitted", "preparation"):
        n_prep = Counter()
        host_rec = {}
        for r in ins:                                   # the record that places each host, found before anything is changed
            if r["host"] not in host_rec:
                host_rec[r["host"]] = next((x for x in records if not x.get("move") and r["host"] in x["units"]), None)
        for r in ins:
            rh = host_rec[r["host"]]
            if rh is None:
                continue
            records.remove(r)
            rh["units"] = list(rh["units"]) + [u for u in r["units"] if u not in rh["units"]]
            rh["fitted"] = rh.get("fitted", 0) + len(r["units"])
            if where == "fitted":
                continue
            # a chapter of its own at the start: the part alone, then its inserts; where the part is fitted
            # later it comes with them, as one piece
            cid = rh.get("bench_prep")
            if cid is None:
                key = slug(p.U[r["host"]]["file"])
                n_prep[key] += 1
                cid = "prep-%s%s" % (key, "" if n_prep[key] == 1 else "-%d" % n_prep[key])
                at = sum(1 for c in chapters if c.get("prep"))
                chapters.insert(at, {"id": cid, "title": "Prepare %s: press in the heat-set inserts" % the(p.label(r["host"])),
                                     "context": [], "designer": p.U[r["host"]]["chapter"], "bench": True, "prep": True,
                                     "result": low_first(re.sub(r" \(unnamed in the CAD\)$", "", p.label(r["host"])))})
                first = {"chapter": cid, "kind": "first", "prep": True, "units": [r["host"]], "dir": None, "dist": 0.0, "motion": "appear", "spin": False,
                         "why": "the owner's rule: inserts are pressed in before the part is mounted", "flags": [], "attach": [], "src": None, "move": False}
                records.append(first)
                home = rh["chapter"]
                for c in chapters:
                    if c["id"] == home or home in c["context"]:
                        c["context"].append(cid)
                rh["bench_prep"] = cid
                rh.setdefault("bench", cid)
                rh["move"] = True
            records.append(dict(r, chapter=cid, prep=True, flags=[f for f in r["flags"] if "no screw in the CAD" in f]))
        pos = {c["id"]: i for i, c in enumerate(chapters)}
        order = sorted(range(len(records)), key=lambda i: (pos[records[i]["chapter"]], i))
        records = [records[i] for i in order]
    # belts: what the step says
    for i, r in enumerate(records):
        if r["kind"] != "belt":
            continue
        b = r["units"][0]
        if r.get("early"):
            closer = next((x for x in records[i + 1:] if r["early"] in x["units"]), None)
            # the pulleys that lie in front of the reader already, and not on something that is still carried to its place: it is looped over them now
            seen = next(({c["id"]} | set(c.get("context", ())) for c in chapters if c["id"] == r["chapter"]), {r["chapter"]})
            turns = [w for w in p.wrapped(b) if p.kind[w] == "pulley"] or p.wrapped(b)
            on = {u for x in records[:i] if not x.get("move") and x["chapter"] in seen for u in x["units"]} - {
                u for x in records[i + 1:] if x.get("move") and b not in x["units"] for u in x["units"]}
            r["there"] = [w for w in turns if w in on]
            r["round"] = len(r["there"]) > 1 and len(r["there"]) == len(turns)
            if closer is not None and closer["kind"] == "mount":
                r["early_name"] = the(low_first(closer.get("name") or "sub-assembly"))
            last = None
            for x in records[i + 1:]:
                if not x.get("move") and any(w in x["units"] for w in turns):
                    last = x
            if last is not None:
                last["belt_on"], last["belt_there"] = b, bool(r["there"])
            elif closer is not None and not r["round"]:
                closer["belt_over"] = b                 # all its pulleys are there: it goes round them when it is closed in
        gis = [gi for gi, belt in p.hold.items() if belt == b]
        nxt = records[i + 1] if i + 1 < len(records) else {}
        soon = "in the next step" if nxt.get("kind") == "screws" and nxt.get("sgroup") in gis else "at a later step"
        if gis and p.belt_mode(b) == "with motor":
            r["hold_text"] = "The motor is still loose: its screws are tightened %s, with the belt on." % soon
        elif gis:
            r["hold_text"] = "The driven pulley is bolted down %s, with the belt on." % soon
    # the owner's action steps: a step without parts, in a chapter of its own in the preparation
    # phase (in the order of the rules in the file), or directly after the step that places a part
    added = False
    for a in getattr(p, "actions", []):
        it, r = a["it"], a["it"]["rule"]
        rec = {"chapter": None, "kind": "action", "units": [], "dir": None, "dist": 0.0, "motion": "appear", "spin": False,
               "why": action_why(r),
               "flags": [], "attach": [], "src": None, "move": False,
               "title": str(r["title"]).strip(), "text": str(r.get("text") or "").strip(), "tools": list(r.get("tools") or []),
               "notes": notes_said(r), "pictures": it.get("pictures"), "links": it.get("links"), "view": r.get("view"), "look_at": it.get("look_at"), "said": [it], "page": it.get("page"),
               "cables": r.get("cables"), "arrange": r.get("arrange")}
        if a["chapter"] is None:
            want = set(it["units"])
            at = [i for i, x in enumerate(records) if (r.get("mounted") or not x.get("move")) and want & set(x["units"])]
            if not at:
                Rules.mark(it, False, "the plan has no step that places %s" % r.get("after"))
                continue
            j = at[-1]
            while (j + 1 < len(records) and records[j]["kind"] in ("screws", "inserts") and records[j + 1]["kind"] == records[j]["kind"]
                   and records[j + 1]["chapter"] == records[j]["chapter"]):
                j += 1                                  # not into the middle of screws that are one step
            while j + 1 < len(records) and records[j + 1]["kind"] == "action" and records[j + 1]["chapter"] == records[j]["chapter"]:
                j += 1                                  # several actions after one part: in the order of the rules
            rec["chapter"] = records[j]["chapter"]
            records.insert(j + 1, rec)
            Rules.mark(it, True)
            continue
        show, missing = [], []
        for name in r.get("show") or []:
            m = p.mod_named.get(str(name).strip().lower())
            if m is not None and any(c["id"] == m["chapter"] for c in chapters):
                show.append(m["chapter"])
            else:
                missing.append(str(name))
        at = next((i for i, c in enumerate(chapters) if (c["rank"] > a["rank"] if c.get("rank") is not None else not c.get("prep"))), len(chapters))
        chapters.insert(at, {"id": a["chapter"], "title": rec["title"], "context": [], "designer": None, "bench": True, "action": True, "rank": a["rank"]})
        rec["chapter"] = a["chapter"]
        if show:
            rec["show"] = show
        records.append(rec)
        added = True
        Rules.mark(it, True, "" if not missing else "these modules are not in the plan, so the step does not show them: %s" % ", ".join(missing))
    if added:
        pos = {c["id"]: i for i, c in enumerate(chapters)}
        order = sorted(range(len(records)), key=lambda i: (pos[records[i]["chapter"]], i))
        records = [records[i] for i in order]
    return records, chapters


def low_first(name):
    return name if re.match(r"^[A-Z0-9]{2}", name) else name[:1].lower() + name[1:]


def build_steps(p, records, chapters):
    """Records -> steps. Private fields (their names start with "_") carry what later passes need and are
    taken out before the file is written."""
    steps = []
    arrived = {}
    ctx = {c["id"]: set(c.get("context", [])) | {c["id"]} for c in chapters}
    listed = defaultdict(set)
    count_all = Counter(p.label(u) for u in p.ids if u not in p.hard)
    # the parts of optional chapters are not there for the normal build: a name that exists once without them is still
    # "the only one" for its steps (the tool's coupler, although the optional cover plate has the same coupler)
    count_plain = Counter(p.label(u) for u in p.ids if u not in p.hard and u not in p.opt_only) if p.opt_only else count_all
    optional = {c["id"] for c in chapters if c.get("optional")}
    for n, recs in enumerate(merge_records(p, records)):
        r = recs[0]
        count = count_all if r["chapter"] in optional else count_plain
        title, text, tools, notes = describe(p, recs, arrived)
        if r.get("belt_on"):
            notes.append(inferred("info", ("%s, laid in earlier, now goes over this pulley too. After that it can be tensioned." if r.get("belt_there") else
                                           "%s, laid in earlier, now goes over its pulleys. Tension it once they are all in.") % cap(the(p.label(r["belt_on"])))))
        if r.get("belt_over"):
            notes.append(inferred("info", "%s, laid in earlier, goes over its pulleys here, while the parts come together: afterwards it is closed in. Tension it once they are fastened to each other." % cap(the(p.label(r["belt_over"])))))
        parts = []
        for x in recs:
            if not x["units"]:
                continue                                # an action: a step without parts
            frm = [0.0, 0.0, 0.0] if x["dir"] is None else [round(float(v), 2) for v in x["dir"] * x["dist"]]
            along = [{"units": list(w["units"]), "from": [round(float(v), 2) for v in w["dir"] * w["dist"]], "motion": "slide", "spin": bool(w["spin"])}
                     for w in x.get("with") or ()]          # the nuts and washers of these screws
            heads = [all(p.with_screw[u][1] == "head" for u in e["units"]) for e in along]
            # washers under the heads lie there before the screws come, or the picture shows them passing through the heads
            parts += [e for e, head in zip(along, heads) if head]
            parts.append({"units": list(x["units"]), "from": frm, "motion": x["motion"], "spin": bool(x["spin"])})
            parts += [e for e, head in zip(along, heads) if not head]
        flags = []
        for x in recs:
            flags += [f for f in x["flags"] if f not in flags]
        if len(recs) > 1 and r["kind"] == "screws":
            sides = sum(1 for i, x in enumerate(recs) if all(float(x["dir"] @ y["dir"]) < 0.9 for y in recs[:i]))
            if sides > 1:
                flags.append("these screws enter from %d sides; the picture shows one view. Split the step if each side needs its own picture" % sides)
        why = p.readable(r["why"] if len(recs) == 1 else "%d screw groups in one step: %s" % (len(recs), "; ".join(x["why"] for x in recs[:3])))
        own = [u for x in recs for u in list(x["units"]) + [w for e in x.get("with") or () for w in e["units"]]]
        present = set()
        for c in ctx.get(r["chapter"], {r["chapter"]}):
            present |= listed[c]
        present -= set(own)
        # what tells this step from another with the same words: the part it goes on, or the nearest part
        # there is only one of
        if r["kind"] in ("screws", "inserts", "nuts"):
            start = [m for x in recs if x["kind"] == "screws" for m in p.sgroups[x["sgroup"]]["members"] if m not in p.hard] or [x.get("host") for x in recs if x.get("host")]
            host = None
        else:
            start = [u for u in own if u not in p.hard][:1]
            host = next((b for b in r["attach"] if b in present), None)
        anchor = nearest_named(p, start, set(own), present, count)
        steps.append({"id": None, "chapter": r["chapter"], "title": title, "text": text, "parts": parts,
                      "camera": {"dir": [1.0, 0.0, 0.0], "fit": None}, "tools": tools, "notes": notes,
                      "status": "proposed", "flags": flags, "why": why,
                      "_kind": r["kind"], "_move": bool(r.get("move")), "_bench": r.get("bench"), "_recs": recs,
                      "_host": host if host is not None and count[p.label(host)] == 1 else None, "_anchor": anchor})
        if r.get("show"):
            steps[-1]["show"] = list(r["show"])         # for this step only, the finished work of these chapters too
        for more in ("pictures", "links"):
            if r.get(more):
                steps[-1][more] = [dict(x) for x in r[more]]
        if r.get("cables"):
            steps[-1]["cables"] = list(r["cables"])
        steps[-1].update(r.get("page") or {})
        if r.get("arrange") and r.get("show"):
            steps[-1]["_arrange"] = r["arrange"]
        if r.get("said"):
            steps[-1]["_said"] = list(r["said"])
        if r.get("view"):
            steps[-1]["_view_said"], steps[-1]["_look_at"] = [float(v) for v in r["view"]], r.get("look_at")
        for u in own:
            arrived[u] = n
        listed[r["chapter"]].update(own)
    p.arrived = arrived
    return steps


def nearest_named(p, start, own, present, count):
    """The nearest unit, through touching parts that are there, whose name exists only once in the model."""
    own_names = {p.label(u) for u in own if u in p.U}
    seen, frontier = set(start) | set(own), [u for u in start if u is not None]
    for _ in range(4):
        nxt, cands = [], []
        for a in frontier:
            for b in p.touch[a]:
                if b in seen or b in p.hard or p.kind[b] == "belt" or b not in present:
                    continue
                seen.add(b)
                nxt.append(b)
                if count[p.label(b)] == 1 and p.label(b) not in own_names:
                    cands.append(b)
        if cands:
            return max(cands, key=lambda b: (p.g.vol[b], b))
        frontier = nxt
    return None


PREP = {"bearing": "into", "pulley": "onto", "coupler": "onto"}


def by_hand(s):
    """A step the owner moved, or whose parts were changed, by hand: kept like an approved one, but not approved."""
    return s.get("pinned") is True and s.get("status") != "approved"


def kept(s):
    """The owner's step: approved, or changed by hand. A new plan puts it back as it is."""
    return s.get("status") == "approved" or s.get("pinned") is True


class Pin(set):
    """The units of a mount step the owner keeps: they stay a bench build."""
    def __init__(self, step, units):
        super().__init__(units)
        self.why = ("the step that mounts %s was changed by hand: give that step back to the planner first" if by_hand(step) else
                    "the step that mounts %s is approved: un-approve that step first")


def distinct_titles(p, steps):
    """Steps of the manual that would carry the same title are told apart: by the part they go on when that
    part has a name of its own, else by the nearest part there is only one of, else by counting."""
    optional = {c["id"] for c in p.chapters if c.get("optional")}
    every = steps

    def tell(steps, only=None):
        """`only`: chapter ids; then only their steps are renamed, the others keep the title they have."""
        def groups():
            by = defaultdict(list)
            for s in steps:
                if s.get("status") != "approved" and "title" not in s.get("edited", []):
                    by[s["title"]].append(s)
            return [[s for s in g if only is None or s["chapter"] in only] for g in by.values() if len(g) > 1]
        for g in groups():
            for s in g:
                u = (step_units(s) or [None])[0]
                host, anchor = s.get("_host"), s.get("_anchor")
                if host is not None and the(p.label(host)) not in s["title"]:
                    s["title"] = "%s %s %s" % (s["title"], PREP.get(p.kind.get(u), "on"), the(p.label(host)))
                elif anchor is not None and the(p.label(anchor)) not in s["title"]:
                    s["title"] = "%s (at %s)" % (s["title"], the(p.label(anchor)))
        built = {c["id"]: c["result"] for c in p.chapters if c.get("module") and c.get("result")}
        for g in (groups() if built else ()):           # the same step in several modules of the owner: say which module
            for s in g if len({s["chapter"] for s in g}) > 1 else ():       # two of one kind in one chapter are counted, below
                if s["chapter"] in built and built[s["chapter"]] not in s["title"]:
                    s["title"] = "%s (%s)" % (s["title"], built[s["chapter"]])
        for g in groups():
            for i, s in enumerate(g):
                if len(g) > 1:
                    s["title"] = "%s (%d of %d)" % (s["title"], i + 1, len(g))
    # The normal build first, as if there were no optional chapter: adding an optional chapter changes no title outside
    # it. Then the steps of optional chapters, against all steps: only they are renamed.
    tell([s for s in every if s["chapter"] not in optional])
    if optional:
        tell(every, optional)


def owner_texts(p, steps):
    """Rules that set what a step says or which tools it shows."""
    hide = (p.rules.of("tools") or [None])[-1]
    if hide is not None and hide["rule"].get("show") is False:
        n = 0
        for s in steps:
            n += 1 if s["tools"] else 0
            s["tools"] = []
        Rules.mark(hide, n > 0, "" if n else "no step shows a tool")
    elif hide is not None:
        Rules.mark(hide, True)
    for it in p.rules.of("step"):
        want = set(it["units"])
        r = it["rule"]
        hit = [s for s in steps if set(step_units(s)) == want] or ([s for s in steps if not s["_move"] and want <= set(step_units(s))] if "part" in r or "unit" in r else [])
        if not hit and len(want) > 1 and "units" not in r:
            # a CAD file with several instances: every step that places one of them (and nothing of another kind, apart from hardware)
            hit = [s for s in steps if not s["_move"] and want & set(step_units(s)) and all(u in want or u in p.hard for u in step_units(s))]
        for s in hit:
            s.setdefault("_said", []).append(it)
            if "title" in r:
                s["title"] = str(r["title"])
            if "text" in r:
                s["text"] = str(r["text"])
            if "tools" in r and isinstance(r["tools"], list):
                s["tools"] = [str(t) for t in r["tools"]]
            s["notes"] += notes_said(r)
            for more in ("pictures", "links"):
                if it.get(more):
                    s[more] = (s.get(more) or []) + [dict(x) for x in it[more] if x not in (s.get(more) or [])]
            if "cables" in r:
                s["cables"] = list(dict.fromkeys((s.get("cables") or []) + r["cables"]))
            s.update(it.get("page") or {})
            if "from" in r:
                s["_way_said"] = [float(v) for v in r["from"]]
                s["_away_said"] = float(r["away"]) if "away" in r else None
                s["_held_off"] = r.get("held off")
                s.pop("_path_said", None)
            if "path" in r:
                s["_path_said"] = [[round(float(x), 2) + 0.0 for x in q] for q in r["path"]]
                s.pop("_way_said", None)
            if "view" in r:
                s["_view_said"], s["_look_at"] = [float(v) for v in r["view"]], it.get("look_at")
        Rules.mark(it, bool(hit), "" if hit else "no step of the plan places exactly these units")
    for it in p.rules.of("name"):
        Rules.mark(it, True)
    for it in p.rules.of("sides"):
        Rules.mark(it, True)


def action_why(rule):
    """The reason an action step carries: no edit changes it, so the step is known by it."""
    return "%s: %s" % ("the owner's rule" if said_by(rule)["confirmed"] else "the rule of %s" % said_by(rule)["source"],
                       str(rule.get("why") or "").strip() or "an action at this point of the build")


def planned_words(steps):
    """What the rules made of the planned steps, before the owner's own steps take their places: for not_said."""
    out = []
    for key, s in enumerate(steps):
        s["_key"] = key
        if s.get("_said"):
            out.append({"key": key, "units": set(step_units(s)), "move": bool(s.get("_move")), "title": s["title"], "rules": list(s["_said"])})
    return out


def not_said(planned, steps, report):
    """Rules for the words of a step that are new since the last plan and do not show, because the owner's own step stays as it is
    (approved, changed by hand, or that field edited): [(rule, index of the step, fields)]. planned: see planned_words."""
    earlier = [x.get("rule") for x in (report or {}).get("rules", []) if isinstance(x, dict) and x.get("state") == "applied"] if isinstance(report, dict) else []
    first = {}
    for k, s in enumerate(steps):
        for u in step_units(s):
            first.setdefault(u, k)
    out = []
    for x in planned:
        does = [k for k, s in enumerate(steps) if s.get("_key") == x["key"] or x["key"] in (s.get("_does") or [])]
        if x["move"]:
            does = does or [k for k, s in enumerate(steps) if kept(s) and set(step_units(s)) == x["units"]]
        else:
            does = sorted(set(does) | {first[u] for u in x["units"] if u in first})
        if not does:
            continue                                    # an action the owner took out: that is said elsewhere
        last = {f: next((it for it in reversed(x["rules"]) if it["rule"].get(f)), None) for f in ("title", "text", "view")}
        last.update((f, it) for it in x["rules"] for f in it.get("page") or {})

        def shows(s, f, it):
            r = it["rule"]
            if f == "title":
                return s.get("title") in (x["title"], str(r[f]).strip()) or str(s.get("title")).startswith(str(r[f]).strip() + " (")
            if f == "text":
                return str(s.get(f) or "").strip() == str(r[f]).strip()
            if f in ("warning", "note"):
                return any(n.get("text") == str(r[f]) and (n.get("kind") == "warning") == (f == "warning") for n in s.get("notes") or [])
            if f in ("pictures", "links"):
                return all(y in (s.get(f) or []) for y in it[f])
            if f in ("turn", "closeup"):
                return s.get(f) == it["page"][f]
            if not (kept(s) or "camera" in (s.get("edited") or [])):
                return True                             # the view of such a step is chosen after this
            return [round(float(v), 3) for v in unit3([float(v) for v in r[f]])] == [round(float(v), 3) for v in (s.get("camera") or {}).get("dir") or []]
        for it in x["rules"]:
            if it["rule"] in earlier or it.get("state") == "not applied":
                continue
            words = [f for f in ("title", "text", "warning", "note", "pictures", "links", "view", "turn", "closeup") if (it["rule"].get(f) or f in (it.get("page") or {})) and last.get(f, it) is it and not any(shows(steps[k], f, it) for k in does)]
            if words:
                out.append((it, does[0], words))
    return out


def number_steps(steps, old=None):
    """Ids: <chapter>-<number in tens>. On a re-plan a proposed step that places exactly the units of a step
    of the old file (same chapter) keeps that step's id; a step that is new gets an unused number after its
    predecessor, so ids stay unique and stable but need not rise monotonically."""
    taken = {s["id"] for s in steps if kept(s)}
    old_id = {}
    for o in (old or {}).get("steps", []):
        old_id.setdefault((o.get("chapter"), frozenset(step_units(o))), o.get("id"))
    for s in steps:
        if kept(s):
            continue
        keep = s.get("_saved_id") or (old_id.get((s["chapter"], frozenset(step_units(s)))) if step_units(s) else None)      # one without parts: only its own
        if keep and keep not in taken and re.match(r"^%s-\d+$" % re.escape(s["chapter"]), keep):
            s["id"] = keep
            taken.add(keep)
    last = Counter()
    for s in steps:
        c = s["chapter"]
        if s.get("id"):
            m = re.match(r"^.*-(\d+)$", s["id"])
            if m:
                last[c] = int(m.group(1))
            continue
        base = last[c]
        for k in [10 - base % 10, 5, 1, 2, 3, 4, 6, 7, 8, 9] + list(range(11, 1000)):
            cand = "%s-%03d" % (c, base + k)
            if cand not in taken:
                break
        s["id"] = cand
        taken.add(cand)
        last[c] = base + k


def step_units(s):
    return [u for part in s["parts"] for u in part["units"]]


ROW_GAP = 0.3            # between things that stand side by side: this share of their mean width


def stand_in_a_row(p, steps):
    """"arrange": "row": what "show" names stands side by side in the picture, in the order given, on one level and all turned the
    same way -> "places" of the step: per chapter the move of its parts, and the box they are in then. They are turned by the
    part they all have once (the driver board of a motor), and stand as the one of them that stands most upright in the model."""
    g, up = p.g, p.up
    listed = defaultdict(list)
    for s in steps:
        for u in step_units(s):
            if u in g.units and u not in listed[s["chapter"]]:
                listed[s["chapter"]].append(u)
    for s in steps:
        if s.pop("_arrange", None) != "row":
            continue
        groups = [(c, listed[c]) for c in s.get("show") or [] if listed[c]]
        if len(groups) < 2 or not s.get("_view_said"):
            continue
        back = unit3(s["_view_said"])
        right = np.cross(up, back)
        if np.linalg.norm(right) < 0.05:
            right = _any_perp(up)
        right = unit3(right - up * float(right @ up))
        deep = np.cross(right, up)
        once = [{f: us[0] for f, us in by.items() if len(us) == 1} for by in (
            {f: [u for u in us if p.U[u]["file"] == f and u not in p.hard] for f in {p.U[u]["file"] for u in us if u not in p.hard}} for _, us in groups)]
        same = sorted(set.intersection(*(set(x) for x in once)), key=lambda f: (-g.diag([once[0][f]]), f))
        turn = [np.eye(3)] * len(groups)
        if same:
            rot = [g.mat[x[same[0]]][:3, :3] for x in once]
            level = [max(abs(float(m[:, k] @ up)) for k in range(3)) for m in rot]
            lead = rot[max(range(len(rot)), key=lambda i: (round(level[i], 3), i))]
            turn = [lead @ m.T for m in rot]
        clouds = [np.vstack([g.points(u) for u in us]) @ q.T for (_, us), q in zip(groups, turn)]
        span = [(float((c @ right).min()), float((c @ right).max())) for c in clouds]
        gap = ROW_GAP * sum(b - a for a, b in span) / len(span)
        at, places = 0.0, {}
        for (c, _), q, cloud, (a, b) in zip(groups, turn, clouds, span):
            d = cloud @ deep
            move = right * (at - a) - up * float((cloud @ up).min()) - deep * float((d.min() + d.max()) / 2)
            at += b - a + gap
            m = np.eye(4)
            m[:3, :3], m[:3, 3] = q, move
            there = cloud + move
            places[c] = {"matrix": [round(float(x), 6) + 0.0 for x in m.ravel()], "box": [[round(float(x), 2) + 0.0 for x in there.min(axis=0)], [round(float(x), 2) + 0.0 for x in there.max(axis=0)]]}
        s["places"] = places


def visible_sets(steps, chapters):
    """Per step: the units shown at home while it plays (the rule of the steps file), and who placed each unit.
    Units that a context chapter built and that a later step of the same chapter mounts are not shown
    before that step (the player applies the same rule)."""
    ctx = {c["id"]: set(c.get("context", [])) | {c["id"]} for c in chapters}
    first = {}
    first_in = defaultdict(dict)                 # chapter -> unit -> index of the first step of that chapter listing it
    for i, s in enumerate(steps):
        for u in step_units(s):
            first.setdefault(u, i)
            first_in[s["chapter"]].setdefault(u, i)
    out = []
    listed = defaultdict(set)                    # chapter -> units listed by its steps so far
    for i, s in enumerate(steps):
        allowed = ctx.get(s["chapter"], {s["chapter"]})
        own = set(step_units(s))
        mine = first_in[s["chapter"]]
        seen = set()
        for c in allowed:
            seen |= listed[c]
        for c in s.get("show") or ():               # an action step shows the finished work of these chapters too
            seen |= listed[c]
        out.append({u for u in seen if u not in own and not mine.get(u, -1) > i})
        listed[s["chapter"]] |= own
    return out, first


# ====================================================================== camera
def choose_cameras(p, steps, vis):
    """A direction per step from which the arriving parts can be seen: three-quarter from above, on the side
    the parts come from, not along the travel axis, not behind what is already there, steady inside a chapter.
    The parts are looked at in three poses: where they START (the pose the printed picture and the first frame
    show), half way, and in place. A view that hides the start does not win while another shows it; when no tried
    view shows the start the step gets a minor "camera:" flag."""
    g, up = p.g, p.up
    h1 = _any_perp(up)
    h2 = np.cross(up, h1)
    cands = []
    for elev in (20, 35, 50, -15, -40):          # the last two for parts that come in from below
        for az in range(0, 360, 30):
            e, a = math.radians(elev), math.radians(az)
            cands.append(unit3(math.cos(e) * (math.cos(a) * h1 + math.sin(a) * h2) + math.sin(e) * up))
    far = 900.0
    stats = {"steps": 0, "mean_visible_at_home": 0.0, "mean_visible_at_start": 0.0, "steps_that_move": 0, "poorly_visible": [], "start_hidden": []}

    def seen(pts, c, occ):
        if not len(occ):
            return 1.0
        idx = np.array([p.idx[b] for b in occ])
        lo, hi = p.lo[idx], p.hi[idx]
        n = 0
        for q in pts:
            o = q + c * 0.5
            with np.errstate(divide="ignore", invalid="ignore"):
                t1, t2 = (lo - o) / c, (hi - o) / c
            tmin = np.nanmax(np.minimum(t1, t2), axis=1)
            tmax = np.nanmin(np.maximum(t1, t2), axis=1)
            hit = np.nonzero((tmax >= np.maximum(tmin, 0.0)) & (tmin <= far))[0]
            e = o + c * far
            if not any(g.light[occ[j]].ray_cast(tuple(o), tuple(e)) for j in hit):
                n += 1
        return n / len(pts)

    prev, prev_chap = None, None
    for i, s in enumerate(steps):
        if kept(s) or "camera" in s.get("edited", []):       # the owner's view stays
            prev, prev_chap = unit3((s.get("camera") or {}).get("dir") or [1.0, 0.0, 0.0]), s["chapter"]
            continue
        if s.get("_view_said"):                              # a rule says from where; what follows is not drawn to it
            s["camera"] = {"dir": [round(float(v), 3) for v in unit3(s["_view_said"])], "fit": s.get("_look_at") or None}
            continue
        units = [u for u in step_units(s) if u in g.units]
        if not units:
            if s.get("_kind") == "action":              # nothing moves: three-quarter from above, the readers frame what is shown
                s["camera"] = {"dir": [round(float(v), 3) for v in cands[13]], "fit": None}
            continue
        # one travel direction when the entries agree; several (screws round a cover) give none
        froms = [np.array(e["from"], dtype=np.float64) for e in s["parts"] if e.get("motion") == "slide"]
        froms = [f for f in froms if np.linalg.norm(f) > 1e-6]
        d = None
        if froms:
            mean = unit3(np.sum([unit3(f) for f in froms], axis=0))
            if all(float(unit3(f) @ mean) > 0.9 for f in froms):
                d = mean
        offs, mids = {}, {}
        for e in s["parts"]:
            for u in e["units"]:
                offs[u] = np.array(e["from"], dtype=np.float64) if e.get("motion") == "slide" else np.zeros(3)
                mids[u] = half_way(way_points(e)) if e.get("via") else 0.5 * offs[u]
        occ = sorted(vis[i])
        pts, pts_start, pts_mid = [], [], []
        per = max(2, 16 // len(units))
        for u in units[:16]:
            pu = g.points(u)
            sel = pu[np.linspace(0, len(pu) - 1, per).astype(int)]
            pts.append(sel)
            pts_start.append(sel + offs.get(u, 0.0))
            pts_mid.append(sel + mids.get(u, 0.0))
        pts, pts_start, pts_mid = np.vstack(pts), np.vstack(pts_start), np.vstack(pts_mid)
        steady = prev is not None and prev_chap == s["chapter"]
        from_below = d is not None and float(d @ up) < -0.5          # the parts come up from underneath

        def prior(c):
            sin_e = max(-1.0, min(1.0, float(c @ up)))
            elev = math.degrees(math.asin(sin_e))
            sc = 0.4 * max(0.0, 1.0 - abs(elev - 32.0) / 60.0)
            if elev < 0 and not from_below:
                sc -= 0.25                                           # a view from underneath only when it is needed
            if d is not None:
                cd = float(c @ d)
                if abs(cd) > 0.94:
                    return None
                sc += 0.5 * max(0.0, 1.0 - abs(cd - 0.45) / 0.75)
            if steady:
                sc += 0.35 * float(c @ prev)
            return sc
        pool = [(prior(c), c) for c in cands if prior(c) is not None]
        if steady and prior(prev) is not None:
            pool.append((prior(prev) + 0.1, prev))
        # t = [score, seen in place, view, seen at the start, prior, seen half way]
        scored = []
        for sc, c in pool:
            vh = seen(pts, c, occ)
            scored.append([sc + 1.3 * vh, vh, c, None, sc, None])
        keep = scored[-1] if steady and prior(prev) is not None else None
        scored.sort(key=lambda t: -t[0])
        race = scored[:14] + ([keep] if keep is not None and not any(t is keep for t in scored[:14]) else [])
        moves = bool(froms)

        def poses(t):                                                # the start pose and half way, for the views still in the race
            if t[3] is None:
                t[3] = seen(pts_start, t[2], occ) if moves else t[1]
                t[5] = seen(pts_mid, t[2], occ) if moves else t[1]
                t[0] = t[4] + 1.3 * t[1] + 0.5 * t[3]
        for t in race:
            poses(t)
        # a view shows the arrival when the parts are seen where they start and are not lost from sight half way
        arrival = lambda t: t[3] is not None and t[3] >= SEEN and t[5] is not None and t[5] >= 0.25
        best = max(race, key=lambda t: t[0])
        # steady: stay with the previous view while it shows the parts nearly as well
        if keep is not None and keep[0] >= best[0] - 0.3 and keep[1] >= best[1] - 0.25:
            best = keep
        # A view that hides the parts must not win on steadiness or elevation while another tried view shows them:
        # the flag below says "from no tried view", and that has to be true (it was not after an approved step
        # with the owner's own view, which the following steps then leaned towards).
        top = max(scored, key=lambda t: (round(t[1], 3), t[4]))
        if best[1] < 0.25 and occ and (top[1] >= 0.25 or top[1] >= best[1] + 0.15):
            poses(top)
            best = top
        # The start: it is what the printed picture and the first frame show. A view that hides the parts where they
        # start loses to the best one that shows the arrival, but not at the price of the parts in place: the other
        # view must show a quarter of them there, or about as much as the view it replaces. (The player draws what
        # hides the parts see-through at any pose, so a hidden start is still readable; seen directly it reads
        # better, but a whole step drawn see-through to show the first frame is a bad trade.)
        if moves and occ and best[3] < SEEN:
            fits = lambda t: arrival(t) and (t[1] >= 0.25 or t[1] >= best[1] - 0.1)
            shows = [t for t in race if fits(t)]
            if not shows:
                for t in scored:                    # none of the likely views does: look at every other view
                    if t[3] is None:
                        vs = seen(pts_start, t[2], occ)
                        if vs >= SEEN:
                            poses(t)
                            race.append(t)
                        else:
                            t[3] = vs
                shows = [t for t in race if fits(t)]
            if shows:
                best = max(shows, key=lambda t: t[0])
        s["camera"] = {"dir": [round(float(v), 3) for v in best[2]], "fit": None}
        stats["steps"] += 1
        stats["mean_visible_at_home"] += best[1]
        if best[1] < 0.25 and occ:
            stats["poorly_visible"].append({"step": s["id"], "visible_fraction_at_home": round(best[1], 2)})
            if not any("see-through" in f for f in s["flags"]):
                s["flags"].append(("camera: from no tried view are these parts well seen once they are in (%d %% of the sample points at best); "
                                   "the player draws what hides them see-through" % round(100 * top[1])) if top[1] < 0.25 else
                                  ("camera: this view shows the parts where they start, but little of them once they are in (%d %% of the sample points); "
                                   "the player draws what hides them see-through" % round(100 * best[1])))
        if moves:
            stats["steps_that_move"] += 1
            stats["mean_visible_at_start"] += best[3]
        if moves and occ and best[3] < 0.25:
            most = max(t[3] for t in scored if t[3] is not None)   # every view was looked at: no fitting one showed the start
            stats["start_hidden"].append({"step": s["id"], "visible_fraction_at_start": round(best[3], 2), "best_of_all_views": round(most, 2)})
            s["flags"].append(("camera: from no tried view are these parts seen directly where they start (%d %% of the sample points at best): "
                               "they start behind what is already there, and the player draws what hides them see-through" % round(100 * most))
                              if most < SEEN else
                              ("camera: in this view the parts start behind what is already there (the player draws it see-through); the tried views "
                               "that show the start directly (%d %% of the sample points at best) lose the parts from sight on the way in or show "
                               "little of them once they are in" % round(100 * most)))
        prev, prev_chap = best[2], s["chapter"]
    if stats["steps"]:
        stats["mean_visible_at_home"] = round(stats["mean_visible_at_home"] / stats["steps"], 2)
    stats["mean_visible_at_start"] = round(stats["mean_visible_at_start"] / stats["steps_that_move"], 2) if stats["steps_that_move"] else None
    stats["view_changes_inside_chapters"] = sum(1 for a, b in zip(steps, steps[1:])
                                                if a["chapter"] == b["chapter"] and a["camera"]["dir"] != b["camera"]["dir"])
    stats["how"] = ("60 candidate views (5 elevations x 12 turns around cadUp), all of them tested; a view along the travel axis is refused; "
                    "score = nearness to 32 degrees above + side the parts come from + nearness to the previous view of the chapter "
                    "+ visibility of about 16 sample points in place (1.3) and at the start pose (0.5), rays against what the player shows; "
                    "a view that shows less than half of the points at the start pose loses to the best one that shows them there, at least a quarter of them half way "
                    "and in place a quarter of them or about as many as the view it replaces (every view is looked at before a start is called hidden); "
                    "the previous view of the chapter is kept while it shows the parts nearly as well; "
                    "views from underneath are penalised unless the parts come up from below")
    return stats


# ====================================================================== checks
def far_hits(p, units, d, t0, t1, mask, who=None):
    """Present units the moving ones cut into between t0 and t1 along d (after the local clearance), with
    distance. `who`, when given, receives the moving unit that hits each of them."""
    g = p.g
    out = {}
    if t1 <= t0:
        return out
    near = p.near(units, d, t1, mask)
    ts = list(np.arange(t0, t1, 5.0)) + [t1]
    for b in near:
        for a in units:
            for t in ts:
                if g.overlap_at(a, d * t, b) > max(1.0, g.tol(a)):
                    out[b] = min(float(t), out.get(b, 1e9))
                    if who is not None:
                        who[b] = a
                    break
            if b in out:
                break
    return out


def way_points(part):
    """The offsets a sliding entry goes through on its way in, start first, without its place itself."""
    return [np.array(q, dtype=np.float64) for q in [part["from"]] + list(part.get("via") or [])]


def half_way(points):
    """The offset in the middle of a way in, measured along its stretches (its place, the origin, is its end)."""
    ends = points + [np.zeros(3)]
    legs = [float(np.linalg.norm(a - b)) for a, b in zip(ends, ends[1:])]
    left = 0.5 * sum(legs)
    for a, b, leg in zip(ends, ends[1:], legs):
        if left <= leg:
            return a + (b - a) * (left / max(leg, 1e-9))
        left -= leg
    return ends[-1]


def way_hits(p, units, part, mask, stop_at=None):
    """path_hits for an entry whose way in may have corners ("via"): the last stretch is measured like a straight way
    in, the ones before it from corner to corner. The deepest cut into each unit counts; first_contact_mm is measured
    along the way, from the part's place."""
    points = way_points(part)
    out = {h["blocker"]: h for h in path_hits(p, units, points[-1], mask, stop_at)}
    gone = float(np.linalg.norm(points[-1]))
    for start, corner in reversed(list(zip(points, points[1:]))):
        leg = start - corner
        dist = float(np.linalg.norm(leg))
        d = leg / dist
        lo = np.min([p.g.box[u][0] for u in units], axis=0) + corner
        hi = np.max([p.g.box[u][1] for u in units], axis=0) + corner
        near = mask & np.all((p.lo <= np.maximum(hi, hi + leg) + 0.01) & (p.hi >= np.minimum(lo, lo + leg) - 0.01), axis=1)
        for b in (p.ids[k] for k in np.nonzero(near)[0]):
            if b in units or p.kind[b] == "belt":
                continue
            cuts = [(p.g.depth(u, d, dist, b, corner), u) for u in units]
            cuts = [(deep, at, u) for (deep, at), u in cuts if deep > 0.0]
            if not cuts:
                continue
            deep, at, u = max(cuts, key=lambda c: c[0])
            if b not in out or deep > out[b]["depth_mm"]:
                out[b] = {"blocker": b, "moving": u, "moving_units": len(cuts), "first_contact_mm": round(gone + at, 1),
                          "depth_mm": round(deep, 2), "deepest_at_mm": round(gone + at, 1), "further_out_only": False}
            if stop_at is not None and deep >= max(stop_at, GRAZE):
                return sorted(out.values(), key=lambda h: h["first_contact_mm"])
        gone += dist
    return sorted(out.values(), key=lambda h: h["first_contact_mm"])


def path_hits(p, units, frm, mask, stop_at=None):
    """What the units of one sliding entry cut into on their straight way in from the offset `frm` (as written in
    the steps file) to their place, against the units in `mask`. -> list of dicts, nearest first, each with the
    measured depth of the cut. Entries under GRAZE are grazes; the caller decides what to do with them.
    `stop_at`: stop measuring as soon as one cut is at least this deep (the list is then not complete: the caller
    only wants to know whether this way cuts less deep than another)."""
    g = p.g
    dist = float(np.linalg.norm(frm))
    d = frm / dist
    screws = all(p.kind[u] in HARDWARE for u in units)
    reach = p.reach_of(units, d)
    hits = {}                                     # blocker -> [first distance, moving units, only further out]
    for b in p.near(units, d, reach, mask):
        for u in units:
            t = g.blocked_at(u, d, p.reach_of([u], d) if screws else reach, b)
            if t is not None:
                h = hits.setdefault(b, [t, [], False])
                h[0] = min(h[0], t)
                h[1].append(u)
    out = []

    def measure(found):
        for b, (t, movers, far) in sorted(found.items(), key=lambda kv: kv[1][0]):
            deep = max((g.depth(u, d, dist, b) for u in movers[:3]), key=lambda x: x[0])
            out.append({"blocker": b, "moving": movers[0], "moving_units": len(movers), "first_contact_mm": round(t, 1),
                        "depth_mm": round(deep[0], 2), "deepest_at_mm": round(deep[1], 1), "further_out_only": far})
            if stop_at is not None and round(deep[0], 2) >= max(stop_at, GRAZE):
                return True
        return False
    if measure(hits):                                 # deep enough already: what is further out is not looked at
        return out
    who, further = {}, {}
    for b, t in far_hits(p, units, d, min(reach, dist), dist, mask, who).items():
        if b not in hits:
            further[b] = [t, [who[b]], True]
    measure(further)
    out.sort(key=lambda h: h["first_contact_mm"])
    return out


LESS_BLOCKED = 0.5      # mm: another direction is shown instead of the planned one when it cuts at least this much less deep


def said_ways(p, steps, chapters):
    """Step rules with "from": the parts of the step (not its screws) come from the side the owner says, far enough
    out to stand clear of what is there, or as far as "away" says (a nut that starts inside a housing); with "path" they
    go through the points it names. Steps that are kept as they are (approved, changed by hand) are not touched."""
    vis, _ = visible_sets(steps, chapters)
    for i, s in enumerate(steps):
        if s.get("_path_said") and not kept(s):
            for part in s["parts"]:
                units = [u for u in part["units"] if u in p.g.units]
                if units and part.get("motion") == "slide" and not all(p.kind[u] in ("fastener", "insert") for u in units):
                    part["from"], part["via"] = list(s["_path_said"][0]), [list(q) for q in s["_path_said"][1:]]
                    if not part["via"]:
                        del part["via"]
            continue
        d = s.get("_way_said")
        if d is None or kept(s):
            continue
        d = np.array(d, dtype=np.float64) / float(np.linalg.norm(d))
        mask = np.zeros(len(p.ids), dtype=bool)
        for u in vis[i]:
            if u in p.idx:
                mask[p.idx[u]] = True
        for part in s["parts"]:
            units = [u for u in part["units"] if u in p.g.units]
            if not units or part.get("motion") != "slide" or all(p.kind[u] in ("fastener", "insert") for u in units):
                continue
            dist = s.get("_away_said")
            if dist is None:
                _, engage = p.score_dir(units, d, "the owner's rule", mask)
                dist, _ = p.clear_start(units, d, p.travel(units, d, engage, *((60.0, 250.0) if len(units) > 1 else (40.0, 200.0))), mask)
            part["from"] = [round(float(v), 2) + 0.0 for v in d * dist]
        off = s.get("_held_off")
        if off:                                             # the units that are held beside their place until the others are home
            by, parts = np.array(off["by"], dtype=np.float64), []
            for part in s["parts"]:
                held = [u for u in part["units"] if u in set(off["units"])]
                if not held or part.get("motion") != "slide":
                    parts.append(part)
                    continue
                rest = [u for u in part["units"] if u not in set(held)]
                if rest:
                    parts.append(dict(part, units=rest))
                parts.append(dict(part, units=held, **{"from": [round(float(v), 2) + 0.0 for v in np.array(part["from"]) + by], "via": [[round(float(v), 2) + 0.0 for v in by]]}))
                if rest:
                    parts[-1]["with"] = True
            s["parts"] = parts


CONE = "A tapered roller bearing carries thrust one way only."
CONE_SEE = " Before you press it in, turn the 3D view and see on which side its inner ring stands out."


def proud_side(p, uid):
    """The side of a bearing on which its inner ring stands out beyond the outer one -> (direction, mm), or None."""
    pts = p.g.points(uid)
    mid = pts.mean(0)
    axis = unit3(np.linalg.eigh(np.cov((pts - mid).T))[1][:, 0])                # a ring is thinnest along its axis
    along = (pts - mid) @ axis
    r = np.linalg.norm((pts - mid) - np.outer(along, axis), axis=1)
    outer, inner = along[r > r.max() - 0.05 * r.max()], along[r < r.min() + 0.05 * r.max()]
    up, down = float(inner.max() - outer.max()), float(outer.min() - inner.min())
    if max(up, down) < 0.5 or abs(up - down) < 0.5:
        return None
    return (axis, up) if up > down else (-axis, down)


def bearing_sides(p, steps):
    """Tapered roller bearings: which side goes in first, in the words of someone who has the bearing in the hand."""
    for s in steps:
        units = [u for u in step_units(s) if u in p.g.units]
        note = next((n for n in s.get("notes") or [] if n.get("text") == CONE + CONE_SEE), None)
        if note is None or kept(s) or len(units) != 1:
            continue
        found, way = proud_side(p, units[0]), np.array(s["parts"][0]["from"], dtype=np.float64)
        if found is None or float(np.linalg.norm(way)) < 1e-6:
            continue
        c = float(found[0] @ way) / float(np.linalg.norm(way))
        if abs(c) > 0.7:
            note["text"] = CONE + " On one side its inner ring stands out by about %s mm, and you see the rollers: %s." % (
                fnum(round(found[1], 1)), "that side looks towards you, the flat side goes in first" if c > 0 else "that side goes in first")


def least_blocked(p, steps, chapters, as_it_stands=False):
    """In the final order, every sliding entry of parts (screws keep their own axis) whose way in cuts into
    something is measured again along every candidate direction of its parts. A direction that is free all the
    way replaces the planned one (then no flag is written); when none is free, the one with the smallest measured
    cut is shown, and the flag says that it is the least blocked one and what the others measured. The direction
    the planner chose while ordering looked at the number of parts in the way, not at how deep the way cuts.
    Approved steps are not touched. A step changed by hand keeps its way in, and with as_it_stands every step does: only
    what was measured is remembered then, for the flag. -> the log for plan_report.json (checks.path.directions)."""
    g = p.g
    vis, first = visible_sets(steps, chapters)
    log = []
    for i, s in enumerate(steps):
        still("still measuring the ways in: step %d of %d" % (i + 1, len(steps)))
        if s.get("status") == "approved":
            continue
        rec = (s.get("_recs") or [{}])[0]
        hold = as_it_stands or by_hand(s) or s.get("_way_said") is not None or s.get("_path_said") is not None
        for part in s["parts"]:
            units = [u for u in part["units"] if u in g.units]
            frm0 = np.array(part["from"], dtype=np.float64)
            if not units or part.get("motion") != "slide" or float(np.linalg.norm(frm0)) < 1e-6:
                continue
            if part.get("via"):                             # a way in with corners was said by somebody: only what it cuts is measured
                continue
            if all(p.kind[u] in HARDWARE for u in units):
                continue
            mask = np.zeros(len(p.ids), dtype=bool)
            for u in vis[i]:
                if u in p.idx:
                    mask[p.idx[u]] = True

            def measure(frm, stop_at=None):
                hits = [h for h in path_hits(p, units, frm, mask, stop_at) if h["depth_mm"] >= GRAZE]
                return hits, (max(h["depth_mm"] for h in hits) if hits else 0.0)
            hits0, deep0 = measure(frm0)
            if not hits0:
                continue
            d0 = frm0 / float(np.linalg.norm(frm0))
            if len(units) == 1:
                cands, lo, hi = list(p.cand_dirs(units[0])), 40.0, 200.0
            else:
                cands = list(p.group_dirs(units))
                root = rec.get("root")
                for d, src in (p.cand_dirs(root) if root in g.units else []):
                    if all(float(d @ e) <= 0.99 for e, _ in cands):
                        cands.append((d, src))
                lo, hi = (60.0, 250.0) if s.get("_kind") == "mount" and rec.get("group") else (40.0, 200.0)
            tried = [{"dir": [round(float(v), 3) for v in d0], "source": "as planned", "travel_mm": round(float(np.linalg.norm(frm0)), 1),
                      "depth_mm": deep0, "at_least": False, "through": sorted({h["blocker"] for h in hits0}), "_frm": part["from"], "_score": 0.0}]
            low = deep0                                     # the smallest cut measured so far: a way that cuts this deep is not measured further
            for d, src in cands:
                if float(d @ d0) > 0.99:
                    continue
                score, engage = p.score_dir(units, d, src, mask)
                dist, _ = p.clear_start(units, d, p.travel(units, d, engage, lo, hi), mask)
                frm = [round(float(v), 2) for v in d * dist]
                hits, deep = measure(np.array(frm, dtype=np.float64), low)
                tried.append({"dir": [round(float(v), 3) for v in d], "source": src, "travel_mm": round(dist, 1), "depth_mm": deep,
                              "at_least": bool(hits) and deep >= low, "through": sorted({h["blocker"] for h in hits}), "_frm": frm, "_score": score})
                low = min(low, deep) if hits else low
            free = [t for t in tried if not t["through"]]
            if hold:
                best = tried[0]
            elif free:
                best = max(free, key=lambda t: t["_score"])        # max keeps the first of equals: the order of the candidates
            else:
                best = min(tried, key=lambda t: t["depth_mm"])     # min keeps the first of equals: the planned direction
                if best is not tried[0] and best["depth_mm"] > deep0 - LESS_BLOCKED:
                    best = tried[0]
            others = sorted(t["depth_mm"] for t in tried if t is not best)
            entry = {"step": s["id"], "units": len(units), "unit": max(units, key=lambda u: (g.vol[u], u)), "directions_measured": len(tried),
                     "free": len(free), "planned_depth_mm": deep0, "shown_depth_mm": best["depth_mm"], "changed": best is not tried[0],
                     "shown": best["source"], "others_cut_at_least_mm": others[0] if others else None,
                     "tried": [{k: v for k, v in t.items() if not k.startswith("_")} for t in tried]}
            if best is not tried[0]:
                part["from"] = list(best["_frm"])
                s["why"] = "%s; in the final order that way in cuts %s mm into what is there, so the step shows %s instead (%s)" % (
                    s.get("why", ""), fnum(round(deep0, 1)), best["source"],
                    "free all the way" if not best["through"] else "the least blocked of %d measured directions: %s mm" % (len(tried), fnum(round(best["depth_mm"], 1))))
            if not free:
                s["_least_any"] = {"measured": len(tried), "others_mm": others[0] if others else None, "shown_mm": best["depth_mm"]}
            elif hold:
                s["_least_any"] = {"measured": len(tried), "free": len(free), "others_mm": 0.0, "shown_mm": deep0}
            log.append(entry)
    return log


def verify(p, steps, chapters):
    """The four checks, on the final step list. Adds CHECK flags to proposed steps; never edits approved ones."""
    g = p.g
    vis, first = visible_sets(steps, chapters)
    ctx = {c["id"]: set(c.get("context", [])) | {c["id"]} for c in chapters}
    listed_before = defaultdict(set)
    res = {"units_in_model": len(g.units), "units_placed": 0, "missing": [], "placed_twice": [], "unknown_units": [],
           "contract": [], "path": {"steps_judged": 0, "graze_threshold_mm": GRAZE, "blocked": [], "far": [], "grazes_dropped": [], "not_judged": []},
           "support": {"checked": 0, "unsupported": []},
           "stacks": {"screws": 0, "empty": [], "incomplete_when_fastened": []}}
    ids = set()
    for i, s in enumerate(steps):
        add = []
        if s["id"] in ids:
            res["contract"].append("step id %s is used twice" % s["id"])
        ids.add(s["id"])
        if s["chapter"] not in ctx:
            res["contract"].append("step %s names chapter %s, which does not exist" % (s["id"], s["chapter"]))
        own = step_units(s)
        unknown = [u for u in own if u not in g.units]
        if unknown:
            res["unknown_units"].append({"step": s["id"], "units": unknown})
        own = [u for u in own if u in g.units]
        present = vis[i]
        mask = np.zeros(len(p.ids), dtype=bool)
        for u in present:
            if u in p.idx:
                mask[p.idx[u]] = True
        placing = [u for u in own if first[u] == i]
        moving = [u for u in own if first[u] != i]
        if moving:
            origin = {steps[first[u]]["chapter"] for u in moving}
            again = [u for u in moving if u in listed_before[s["chapter"]]]
            legal = not again and all(o != s["chapter"] and o in ctx.get(s["chapter"], set()) for o in origin)
            if not legal:
                res["placed_twice"].append({"step": s["id"], "units": moving})
                add.append("CHECK: lists units that are already placed (%d); a move must be in a chapter whose context holds the chapter that built them, and only once" % len(moving))
        listed_before[s["chapter"]].update(own)
        # support
        if placing and present:
            res["support"]["checked"] += 1
            loose = [u for u in placing if u not in p.with_screw and not any(b in present for b in p.touch[u])]
            # a belt laid in loosely hangs on a pulley it runs round, also where the drawn ring does not touch it
            loose = [u for u in loose if not (p.kind[u] == "belt" and any(b in present and p.kind[b] in ("pulley", "motor") for b in p.wrapped(u)))]
            ok_inside = {u for u in placing if u not in loose}
            grew = True
            while grew:                                   # a unit may rest on another unit of the same step
                grew = False
                for u in list(loose):
                    if any(b in ok_inside for b in p.touch[u]):
                        loose.remove(u)
                        ok_inside.add(u)
                        grew = True
            if loose:
                res["support"]["unsupported"].append({"step": s["id"], "units": loose})
                add.append("CHECK support: %s %s nothing that is there yet" % (p.names(loose, 3), "touches" if len(loose) == 1 else "touch"))
        # screw stacks
        early = {}                                        # (the screw's name, what it waits for) -> the screws: one line for equal ones
        for u in placing:
            if p.kind[u] != "fastener":
                continue
            res["stacks"]["screws"] += 1
            stack = [e["unit"] for e in p.fast[u]["stack"]]
            if not stack:
                res["stacks"]["empty"].append({"step": s["id"], "unit": u})
                if not any("EMPTY STACK" in f for f in s["flags"]):
                    add.append("CHECK stack: nothing found around the shank of %s" % the(p.label(u)))
            else:
                gone = [m for m in stack if m not in present and m not in own and not (m in p.opt_units and u not in p.opt_units)]
                if gone:
                    res["stacks"]["incomplete_when_fastened"].append({"step": s["id"], "unit": u, "missing": gone})
                    early.setdefault((p.label(u), "%s %s" % (p.names(gone, 3), "is" if len(gone) == 1 else "are")), []).append(u)
        for (name, waits_for), us in early.items():
            who = the(name) if len(us) == 1 else several(name, len(us)) if the(name) == name else "the " + several(name, len(us))
            add.append("CHECK stack: %s %s fastened before %s there" % (who, "is" if len(us) == 1 else "are", waits_for))
        # path: every sliding entry is judged again in the final order; a hit counts when it cuts deeper than a graze
        s["_path"] = []
        for part in s["parts"]:
            units = [u for u in part["units"] if u in g.units]
            if not units:
                continue
            frm = np.array(part["from"], dtype=np.float64)
            dist = float(np.linalg.norm(frm))
            if part.get("motion") != "slide" or dist < 1e-6:
                why = "appears in place" if part.get("motion") == "appear" else "no travel"
                if present or len(units) > 1:
                    res["path"]["not_judged"].append({"step": s["id"], "units": len(units), "why": why})
                continue
            res["path"]["steps_judged"] += 1
            screws = all(p.kind[u] in HARDWARE for u in units)
            if all(u in p.with_screw and p.with_screw[u][1] == "head" for u in units):
                continue                                    # washers under a head travel with the screws, which are judged
            for h in way_hits(p, units, part, mask) if part.get("via") else path_hits(p, units, frm, mask):
                entry = dict({"step": s["id"]}, **h)
                if h["depth_mm"] < GRAZE:
                    res["path"]["grazes_dropped"].append(entry)
                    continue
                s["_path"].append(dict(entry, units=list(units), screws=screws))
                res["path"]["far" if h["further_out_only"] else "blocked"].append(entry)
        if add and s.get("status") != "approved":
            s["flags"].extend(add)
        elif add:
            res.setdefault("approved_steps_failing", []).append({"step": s["id"], "problems": add})
    res["units_placed"] = len([u for u in first if u in g.units])
    res["missing"] = sorted(u for u in g.units if u not in first)
    return res


# ====================================================================== the serious flags
OLD_PATH_FLAG = re.compile(r"^BLOCKED in every tried|^free over its own length only|^start pose overlaps|way in blocked by|^CHECK path")


def subject_of(p, s):
    """The unit a question about a step is filed under: its largest solid part."""
    units = [u for u in step_units(s) if u in p.U]
    solid = [u for u in units if u not in p.hard] or units
    return max(solid, key=lambda u: (p.g.vol[u], u)) if s.get("_move") or len(solid) > 1 else solid[0]


def step_name(p, s):
    """What a step moves, in words."""
    r = (s.get("_recs") or [{}])[0]
    if s.get("_kind") in ("mount", "start") and r.get("name"):
        return "the %s" % low_first(r["name"])
    if s.get("_move") and kept(s):
        return "what the step \"%s\" mounts" % s.get("title", s.get("id"))
    units = [u for u in step_units(s) if u in p.U]
    solid = [u for u in units if u not in p.hard]
    return p.names(solid or units[:1], 2)


def accepted(p, s, keyword):
    """The owner's rule that says this step is right as it is, for one kind of serious flag; or None."""
    units = [u for u in step_units(s) if u in p.U]
    look = [subject_of(p, s)] + ([] if s.get("_move") else units)
    for u in look:
        for it in p.rule_accept.get(u, []):
            flag = it["rule"].get("flag")
            if flag is None or str(flag).rstrip(":") + ":" == keyword:
                return it
    return None


def find_not_held(p, steps):
    """Parts that nothing holds. (a) A sub-assembly that is mounted and that no screw of the CAD joins to
    anything outside it. (b) A part of a sub-assembly that no screw holds when the sub-assembly is carried to
    its place, although the CAD does fasten it later. Parts the CAD never fastens (a bearing in its seat, a
    pulley on its shaft) are not reported: nothing tells a press fit from a forgotten screw."""
    first = {}
    for i, s in enumerate(steps):
        for u in step_units(s):
            first.setdefault(u, i)
    joins = []                                           # (index of the step with the screw, solid units it joins)
    for u, f in p.fast.items():
        if p.kind[u] != "fastener" or u not in first:
            continue
        mem = set()
        for e in f["stack"]:
            m = e["unit"]
            if p.kind[m] == "insert":
                m = p.insert_host.get(m) or m
            if m not in p.hard:
                mem.add(m)
        if len(mem) >= 2:
            joins.append((first[u], mem))
    out, seen = [], set()
    for i, s in enumerate(steps):
        own = [u for u in step_units(s) if u in p.U]
        moved = [u for u in own if first[u] != i]
        solid = [u for u in own if u not in p.hard and p.kind[u] != "belt"]
        if len(solid) < 2 or len(moved) < 0.5 * len(own):
            continue                                     # not a step that mounts a finished sub-assembly
        inside = set(own)
        root = max(solid, key=lambda u: (p.g.vol[u], u))
        if not any(mem & inside and mem - inside for _, mem in joins):
            out.append({"kind": "sub", "step": i, "subject": root})
        parent = {u: u for u in solid}

        def find(x):
            while parent[x] != x:
                parent[x] = parent[parent[x]]
                x = parent[x]
            return x
        for j, mem in joins:
            if j < i:
                mine = [m for m in mem if m in parent]
                for m in mine[1:]:
                    parent[find(m)] = find(mine[0])
        for u in solid:
            if u in seen or find(u) == find(root):
                continue
            mine = sorted(j for j, mem in joins if u in mem)
            if mine and mine[0] > i:                     # the CAD fastens it, but only after it has been carried
                seen.add(u)
                out.append({"kind": "loose", "step": first[u], "subject": u, "carried": i, "held": mine[0]})
    return out


def no_way(p, s, u):
    """Did the unit u come in without a free way in the step s? Yes also when that is not measured (a belt, a part that just
    appears), no when the owner says that this way in is right."""
    e = next(e for e in s["parts"] if u in e["units"])
    if p.kind[u] == "belt" or e.get("motion") != "slide" or not any(e["from"]):
        return True
    hits = [h for h in s.get("_path") or [] if u in h["units"]]
    return bool(hits) and accepted(p, s, "CANNOT REACH:" if all(h["screws"] for h in hits) else "BLOCKED:") is None


def write_flags(p, steps, chapters, checks):
    """The serious flags (BLOCKED, CANNOT REACH, CLOSED IN, NOT HELD: one per step and keyword, in words the
    owner reads without the CAD names) and what the owner's rules say about them. Approved steps are not
    touched: what would be flagged on them goes to the report."""
    vis, _ = visible_sets(steps, chapters)
    found = []                                           # what the questions are built from
    fresh = set()                                        # notes written in this run (by id): see "accepted" below

    def put(i, keyword, text, subject, topic, data):
        s = steps[i]
        if any(f["step"] == i and f["keyword"] == keyword for f in found):
            return                                       # one per step and keyword
        entry = dict(data, step=i, keyword=keyword, subject=subject, topic=topic, text=text, state="flagged")
        found.append(entry)
        if s.get("status") == "approved":
            entry["state"] = "approved step"
            checks.setdefault("approved_steps_failing", []).append({"step": s["id"], "problems": [keyword + " " + text]})
            return
        it = accepted(p, s, keyword)
        if it is not None:
            entry["state"] = "accepted"
            entry["accepted_by"] = it.get("question")
            Rules.mark(it, True)
            # The note is the owner's (confirmed), so a re-plan carries it over from the saved file like any confirmed
            # note; it is written once all the same: the copy that came over is brought up to date, not doubled.
            said = "%s. What the planner measured: " % cap(str(it["rule"].get("why") or "the owner says this step is right as shown"))
            whose = said_by(it["rule"])
            old = [n for n in s["notes"] if isinstance(n, dict) and n.get("source") in ("owner", whose["source"]) and id(n) not in fresh
                   and (str(n.get("text") or "").startswith(said) or str(n.get("text") or "").endswith(". What the planner measured: " + text))]
            if it["rule"].get("show") is False:
                s["notes"] = [n for n in s["notes"] if not any(n is o for o in old)]
                return
            note = next((n for n in old if n.get("text") == said + text), old[0] if old else None)
            if note is None:
                note = dict({"kind": "info"}, **whose)
                s["notes"].append(note)
            if note["source"] != whose["source"]:           # the rule is somebody else's word now
                note.update(whose)
            note["text"] = said + text
            fresh.add(id(note))
            return
        s["flags"].insert(sum(1 for f in s["flags"] if f.startswith(SERIOUS)), "%s %s" % (keyword, text))

    held = find_not_held(p, steps)
    for i, s in enumerate(steps):
        if s.get("status") != "approved":
            s["flags"] = [f for f in s["flags"] if not OLD_PATH_FLAG.search(f)]
            for f in [f for f in s["flags"] if f in p.shut_said]:      # said before the later parts had their steps: did it come true?
                own = set(step_units(s))
                said = list(dict.fromkeys(u for placed, units in p.shut_said[f] if placed & own for u in units))
                came = {u: x for k, x in reversed(list(enumerate(steps))) if k > i and own & vis[k] for u in step_units(x)}      # the step that brings it here, not one on a bench before
                there = {u for x in steps[:i] for u in step_units(x)}      # moved in front of this step by hand: it does not come any more
                shut = [u for u in said if (no_way(p, came[u], u) if u in came else u not in there)]
                if len(shut) < len(said):
                    k = s["flags"].index(f)
                    s["flags"][k:k + 1] = [p.shut_flag(own, shut)] if shut else []
        # ---- no way in
        hits = s.get("_path") or []
        if hits:
            screws = all(h["screws"] for h in hits)
            deep = max(h["depth_mm"] for h in hits)
            near = [h for h in hits if not h["further_out_only"]]
            use = near or hits
            who = p.names(list(dict.fromkeys(h["blocker"] for h in sorted(use, key=lambda h: -h["depth_mm"]))), 3)
            data = {"depth": deep, "blockers": [h["blocker"] for h in use], "screws": screws}
            nuts = screws and all(p.kind[h["moving"]] in ("nut", "washer") for h in hits)
            if nuts:
                data["nuts"] = True
                text = "the nuts cannot get to their place once everything is together: %s %s in the way (up to %s mm). They go in earlier, or from another side." % (
                    who, "is" if len(set(data["blockers"])) == 1 else "are", fnum(round(deep, 1)))
                put(i, "CANNOT REACH:", text, subject_of(p, s), "reach", data)
            elif screws:
                n_all = len([u for u in step_units(s) if u in p.U and p.kind[u] not in ("nut", "washer")])
                n_hit = len({u for h in hits for u in [h["moving"]]} | {h["moving"] for h in hits})
                n_hit = max(n_hit, max(h["moving_units"] for h in hits))
                text = "%s cannot get in along %s axis: %s %s in the way (the straight way in passes up to %s mm through %s)." % (
                    "the screw" if n_all == 1 else ("all %d screws" % n_all if n_hit >= n_all else "%d of the %d screws" % (n_hit, n_all)),
                    "its" if n_all == 1 else "their", who, "is" if len(set(data["blockers"])) == 1 else "are", fnum(round(deep, 1)),
                    "it" if len(set(data["blockers"])) == 1 else "them")
                put(i, "CANNOT REACH:", text, subject_of(p, s), "reach", data)
            else:
                name = step_name(p, s)
                least = s.get("_least_any")              # set when every candidate direction was measured in the final order
                if any(e.get("via") for e in s["parts"]):
                    data["corners"] = True
                    text = "the way in shown for %s, round its corners, passes through %s (up to %s mm deep)." % (name, who, fnum(round(deep, 1)))
                elif least and least.get("free"):          # only for a step that keeps its way in although another one is free
                    data["directions_measured"], data["directions_free"] = least["measured"], least["free"]
                    text = ("the way in shown for %s passes through %s (up to %s mm deep)." % (name, who, fnum(round(deep, 1))) if near else
                            "%s is free at its place, but further out the way in shown passes through %s (up to %s mm deep, %s mm from its place)." % (
                                cap(name), who, fnum(round(deep, 1)), fnum(round(min(h["first_contact_mm"] for h in hits)))))
                    text += " %s." % ("Another way in was measured, and it is free" if least["measured"] == 2 else
                                      "%d of the %d directions measured %s free" % (least["free"], least["measured"], "is" if least["free"] == 1 else "are"))
                elif least and least["measured"] > 1:
                    # true to what was measured: the shown way is called the least blocked only when no other measured less
                    clearly = least["others_mm"] is None or least["others_mm"] >= deep
                    rest = ("the others cut %s mm or more" % fnum(math.floor(least["others_mm"] * 10) / 10.0) if clearly else
                            "no other cuts clearly less (the best of them %s mm)" % fnum(round(least["others_mm"], 1)))
                    data["directions_measured"] = least["measured"]
                    if near:
                        text = ("no free straight way in for %s: all %d directions tried pass through something. The one shown %s: "
                                "it passes through %s (up to %s mm deep; %s)." % (
                                    name, least["measured"], "is the least blocked" if clearly else "is kept", who, fnum(round(deep, 1)), rest))
                    else:
                        text = ("%s is free at its place, but further out the straight way in shown passes through %s (up to %s mm deep, %s mm from its place). "
                                "None of the %d directions tried is free all the way; %s." % (
                                    cap(name), who, fnum(round(deep, 1)), fnum(round(min(h["first_contact_mm"] for h in hits))), least["measured"],
                                    ("this one is the least blocked, " + rest) if clearly else rest))
                elif near:
                    text = "no free straight way in for %s: the way in shown passes through %s (up to %s mm deep); no other direction was measured." % (name, who, fnum(round(deep, 1)))
                else:
                    text = "%s is free at its place, but further out the straight way in shown passes through %s (up to %s mm deep, %s mm from its place)." % (
                        cap(name), who, fnum(round(deep, 1)), fnum(round(min(h["first_contact_mm"] for h in hits))))
                text += (" An overlap this small can be a press fit, a thread or a snap fit." if deep <= PRESS_FIT else
                         " Let the parts come in another way." if least and least.get("free") or data.get("corners") else
                         " That is too much for a press fit or a thread: it is tilted or turned in, something else goes on first, or it comes from another side.")
                put(i, "BLOCKED:", text, subject_of(p, s), "blocked", data)
        # ---- belts
        units = [u for u in step_units(s) if u in p.U]
        if len(units) == 1 and p.kind[units[0]] == "belt":
            b = units[0]
            mask = np.zeros(len(p.ids), dtype=bool)
            for u in vis[i]:
                if u in p.idx:
                    mask[p.idx[u]] = True
            sides = p.belt_ring(b, mask)
            rec = (s.get("_recs") or [{}])[0]
            stops = [min(hits.items(), key=lambda kv: kv[1]) for _, hits in sides if hits]
            s["_belt"] = {"open": len(stops) < 2, "early": rec.get("early"), "early_name": rec.get("early_name"),
                          "stops": [(x, round(t, 1)) for x, t in stops]}
            if len(stops) == 2:
                said = "as a rigid ring it cannot slide along its pulley axis: it stops at %s after %s mm one way and at %s after %s mm the other way" % (
                    the(p.label(stops[0][0])), fnum(round(stops[0][1], 1)), the(p.label(stops[1][0])), fnum(round(stops[1][1], 1)))
                it = p.rule_belt.get(b)
                if it is not None and it["state"] == "applied" and s.get("status") != "approved":
                    s["flags"].append("the owner's answer puts the belt here; %s" % said)
                else:
                    fixed = next((x for x in steps[:i] if kept(x) and rec.get("early") in step_units(x)), None)
                    if fixed is not None:
                        end = "the plan lays it in before that, but the %sstep \"%s\" keeps its place before this one%s. Move this step in front of it" % (
                            "" if by_hand(fixed) else "approved ", fixed.get("title", fixed["id"]), ": it was changed by hand" if by_hand(fixed) else "")
                    else:
                        end = p.belt_given_up.get(b, "no earlier step was found where it is free")
                    put(i, "CLOSED IN:", "%s cannot get to its place at this step: %s. %s." % (cap(the(p.label(b))), said, cap(end)), b, "belt", {})
            elif rec.get("early") and s.get("status") != "approved":
                s["flags"].append("assumption: the belt is laid in here because it would be closed in once %s is mounted "
                                  "(as a rigid ring it then has no way along its pulley axis). It is tensioned later. Only the owner knows when it really goes on"
                                  % (rec.get("early_name") or the(p.label(rec["early"]))))
        # ---- nothing holds it
        for h in held:
            if h["step"] != i:
                continue
            if h["kind"] == "sub":
                put(i, "NOT HELD:", "nothing in the CAD fastens %s to the rest: no screw joins any of its parts to a part outside it, at this step or later. "
                                    "A clamp, a set screw or a press fit that is not modelled?" % step_name(p, s), h["subject"], "held", {})
            else:
                c, j = steps[h["carried"]], steps[h["held"]]
                put(i, "NOT HELD:", "%s is only put in here. Its screws come %d steps later (\"%s\"), and in between %s is carried to its place with it loose." % (
                    cap(the(p.label(h["subject"]))), h["held"] - i, j["title"], step_name(p, c)), h["subject"], "loose",
                    {"carried": h["carried"], "held": h["held"]})
    for u, items in p.rule_accept.items():
        for it in items:
            if it["state"] is None:
                Rules.mark(it, False, "the step of %s carries no %s flag (any more), so there is nothing to accept" % (
                    p.label(u), str(it["rule"].get("flag") or "serious")))
    return found


SEEN = 0.5              # a view shows the parts (at the start pose) when at least this share of the sample points is not hidden
COVER_WAIT = 6          # steps: a cover that goes on this much later than it could is asked about
FLAT = 0.2              # a part this thin against its width lies on a face rather than sits in a seat


def order_doubts(p, steps, chapters):
    """Orders a fitter would doubt, as minor flags ("order doubt: ..."); nothing is moved. Three general cases:
    a cover that could have gone on many steps earlier, a flat loose part that lies on the face of a bench
    build while that is carried to its place, and heat-set inserts pressed in after their part is mounted.
    -> what was found, for the report."""
    g = p.g
    vis, first = visible_sets(steps, chapters)
    ctx = {c["id"]: set(c.get("context", [])) for c in chapters}
    out = []

    def mask_of(units):
        m = np.zeros(len(p.ids), dtype=bool)
        for u in units:
            if u in p.idx:
                m[p.idx[u]] = True
        return m

    def note(i, kind, text, **data):
        out.append(dict(data, step=steps[i]["id"], kind=kind, text=text))
        if steps[i].get("status") != "approved":
            steps[i]["flags"].append("order doubt: " + text)

    for i, s in enumerate(steps):
        own = [u for u in step_units(s) if u in p.U]
        # ---- a cover long after the last step that needs the opening it closes
        if len(own) == 1 and own[0] in p.cover and first[own[0]] == i and s["parts"][0].get("motion") == "slide":
            c = own[0]
            frm = np.array(s["parts"][0]["from"], dtype=np.float64)
            dist = float(np.linalg.norm(frm))
            near = [b for b in p.touch[c] if b not in p.hard and first.get(b, i) < i and b in vis[i]]
            if dist > 1e-6 and near:
                d = frm / dist
                start = max(first[b] for b in near)     # it rests on this
                line = [j for j in range(start + 1, i) if steps[j]["chapter"] == s["chapter"] or steps[start]["chapter"] in ctx.get(steps[j]["chapter"], ())]
                for j in line:                          # the last step whose parts have to pass where the cover sits
                    for part in steps[j]["parts"]:
                        v = np.array(part["from"], dtype=np.float64)
                        n = float(np.linalg.norm(v))
                        if n < 1e-6 or part.get("motion") != "slide":
                            continue
                        if any(g.blocked_at(x, v / n, p.reach_of([x], v / n), c) is not None for x in [u for u in part["units"] if u in p.U][:40]):
                            start = j
                            break
                between = [j for j in line if j > start]
                if len(between) >= COVER_WAIT and p.first_blocker([c], d, mask_of(vis[between[0]])) is None:
                    note(i, "cover", "%s could go on %d steps earlier, right after \"%s\": what it rests on is in by then, its way in is free, "
                                     "and no step in between has to pass where it sits. Does it really wait until here?" % (
                                         cap(the(p.label(c))), len(between), steps[start]["title"]), after=steps[start]["id"], steps_between=len(between))
        # ---- heat-set inserts pressed in after the part is mounted
        rec = (s.get("_recs") or [{}])[0]
        if s.get("_kind") == "inserts" and not rec.get("prep") and not rec.get("on_bench") and rec.get("host"):
            note(i, "inserts", "heat-set inserts normally go in before the part is mounted; here %s is already in place. "
                               "The answer to the question about inserts moves them to a preparation chapter or out of the manual" % the(p.label(rec["host"])))
        # ---- a flat, loose part on the face of a bench build that is then carried
        moved = [u for u in own if first[u] != i]
        if len(moved) >= 0.5 * len(own) and len(own) > 2:
            inside = set(own)
            held = set()
            for u, f in p.fast.items():
                if p.kind[u] == "fastener" and u in inside:
                    held |= {e["unit"] for e in f["stack"]}
            for u in own:
                if u in p.hard or p.kind[u] == "belt" or u in held or steps[first[u]].get("_kind") == "first":
                    continue
                outside = [b for b in p.touch[u] if b not in inside and b in vis[i] and b not in p.hard]
                if not outside:
                    continue
                pts = g.points(u)
                ev = np.sqrt(np.maximum(np.linalg.eigvalsh(np.cov((pts - pts.mean(0)).T)), 0.0))
                if ev[0] > FLAT * ev[2]:
                    continue
                on = [b for b in p.touch[u] if b in inside and b not in p.hard]
                note(first[u], "loose", "%s is laid on %s and no screw holds it, and then %s is carried to its place with it. It ends up against %s: "
                                        "it may be easier to put it on there, just before the mount" % (
                                            cap(the(p.label(u))), p.names(on, 2) if on else "the sub-assembly", step_name(p, s), p.names(outside, 2)),
                     unit=u, carried_by=s["id"])
    return out


# ====================================================================== re-planning: what survives
EDITABLE = ("title", "text", "camera", "notes", "tools")


class Refused(Exception):
    """The plan must not be written. The message says why and what the owner can do."""


class SavedMeanwhile(Refused):
    """The steps file was saved by somebody else (the review page, the command line) while the plan was made."""


def unit_key(s):
    """What a step is recognised by in another file: its units; a step without parts (an action) by its chapter, and one
    that was added by hand by its id (no rule makes it)."""
    return frozenset(step_units(s)) or frozenset(["(added by hand) %s" % s.get("id") if s.get("added") else "(no parts) in %s" % s.get("chapter")])


# Flags the planner writes from what it measures in the final order. A step changed by hand gets them anew at every run.
# "changed by hand:" is the player's word for "not measured since" (player/src/edit.js, NOT_MEASURED).
MEASURED_FLAG = re.compile(r"^(BLOCKED|CANNOT REACH|CLOSED IN|NOT HELD|order doubt|changed by hand):|^CHECK\b|"
                           r"^the owner's answer puts the belt here|^assumption: the belt is laid in here")


def changed_by_hand(doc):
    """Does this steps file carry any mark of an edit by hand?"""
    return bool(doc) and (any(s.get("pinned") or s.get("added") for s in doc["steps"]) or bool(doc.get("taken_out")) or
                          any(c.get("pinned") or c.get("edited") for c in doc.get("chapters", [])))


def read_saved(path):
    """The steps file on disk. -> None when there is none; Refused when it is there but cannot be read
    (overwriting it would throw the owner's work away without a word)."""
    doc, err = read_json(path)
    if err is None and doc is None:
        return None
    if err is None and not (isinstance(doc, dict) and isinstance(doc.get("steps"), list)):
        err = "it has no list of steps"
    if err:
        raise Refused("%s exists but cannot be read (%s). Repair it, put back a copy from the history folder, or run with --fresh to plan from nothing." % (path, err))
    return doc


def saved_edits(old, baseline, model_units, lost):
    """What the owner did in the saved file.
    -> (approved: [{step, old_index, placed, moved}], edits: [{step, fields}]) and entries in `lost`."""
    steps = old["steps"]
    first = {}
    for i, s in enumerate(steps):
        for u in step_units(s):
            first.setdefault(u, i)
    approved, edits = [], []
    base = {}
    for b in (baseline or {}).get("steps", []):
        base.setdefault((b.get("id"), unit_key(b)), b)
    for i, s in enumerate(steps):
        if not kept(s):
            fields = [f for f in s.get("edited", []) if f in EDITABLE]
            b = base.get((s.get("id"), unit_key(s)))
            if b is not None:                   # an edit made without the mark (an older player, or by hand)
                def drafts(x):                  # the planner's own notes, whether confirmed or not
                    return [(n.get("kind"), n.get("text")) for n in x.get("notes", []) if isinstance(n, dict) and n.get("source") in (None, "inferred")]
                fields += [f for f in EDITABLE if f not in fields and f in s and
                           (s.get(f) != b.get(f) if f != "notes" else drafts(s) != drafts(b))]
            def said(x):                        # notes that carry somebody's word
                return [n for n in x.get("notes", []) if isinstance(n, dict) and (n.get("confirmed") or n.get("source") not in (None, "inferred"))]
            def word(n):
                return n.get("kind"), n.get("text"), bool(n.get("confirmed"))
            by_rule = [word(n) for n in said(b or {})]      # written by the plan itself, from a rule: they follow the rule
            confirmed = [n for n in said(s) if word(n) not in by_rule]              # also a note of a document that the owner confirmed
            if fields or confirmed:
                edits.append({"step": s, "old_index": i, "fields": fields, "confirmed": [] if "notes" in fields else confirmed})
            continue
        a, gone = s, [u for u in step_units(s) if u not in model_units]
        what = "step changed by hand" if by_hand(s) else "approved step"
        if gone or by_hand(s):
            a = json.loads(json.dumps(s))
        if gone:
            for part in a["parts"]:
                part["units"] = [u for u in part["units"] if u in model_units]
            a["parts"] = [part for part in a["parts"] if part["units"]]
            if not a["parts"]:
                lost.append({"step": s.get("id"), "title": s.get("title"), "what": what,
                             "reason": "none of its units is in the model any more (%s); the step was dropped" % ", ".join(gone[:6])})
                continue
            lost.append({"step": s.get("id"), "title": s.get("title"), "what": "units of %s %s" % ("a" if by_hand(s) else "an", what),
                         "reason": "%s %s not in the model any more and %s taken out of the step; the rest of the step is kept" % (
                             ", ".join(gone[:6]), "is" if len(gone) == 1 else "are", "was" if len(gone) == 1 else "were")})
        own = step_units(a)
        approved.append({"step": a, "old_index": i, "placed": [u for u in own if first[u] == i], "moved": [u for u in own if first[u] != i]})
    # steps moved without approval: their place is not kept, and the owner is told
    if baseline:
        order = {}                              # a chapter moved by hand takes its steps along: they are compared in the new order of the chapters
        if any(c.get("pinned") for c in old.get("chapters", [])):
            for s in steps:
                order.setdefault(s.get("chapter"), len(order))
        pos = {(b.get("id"), unit_key(b)): (order.get(b.get("chapter"), -1), k) for k, b in enumerate(baseline.get("steps", []))}
        seq = [(pos[(s.get("id"), unit_key(s))], s) for s in steps if (s.get("id"), unit_key(s)) in pos and not kept(s)]
        tails = []                              # longest run that kept its order; the others were moved
        prev = [-1] * len(seq)
        import bisect
        tops = []
        for k, (v, _) in enumerate(seq):
            j = bisect.bisect_left(tops, v)
            if j == len(tops):
                tops.append(v)
                tails.append(k)
            else:
                tops[j] = v
                tails[j] = k
            prev[k] = tails[j - 1] if j else -1
        keep, k = set(), tails[-1] if tails else -1
        while k >= 0:
            keep.add(k)
            k = prev[k]
        for k, (_, s) in enumerate(seq):
            if k not in keep:
                lost.append({"step": s.get("id"), "title": s.get("title"), "what": "place",
                             "reason": "the step was moved but not approved, and only approved steps keep their place: approve it where it should stay"})
    return approved, edits


PRIVATE = ("_kind", "_move", "_bench", "_recs", "_host", "_anchor")


def taken_out_as_planned(old, baseline):
    """An action step of a rule that was taken out by hand is known by the title and the reason its rule gave it in the last plan,
    also when the owner had changed the title. One he moved into another chapter is his own there ("added"): not looked up."""
    was = {b.get("id"): b for b in (baseline or {}).get("steps", []) if not b.get("added")}
    old["taken_out"] = [dict(x, **{k: was[x["step"]][k] for k in ("title", "why") if x.get("step") in was and was[x["step"]].get(k)}) for x in old["taken_out"] if isinstance(x, dict)]


def same_actions(steps, old):
    """Which step of the saved file is which planned step without parts? Known by chapter and title. One whose title the owner
    changed, or that he moved or gave parts, is known by the reason of its rule ("why": no edit changes it), else by its turn
    in its chapter. -> ({place in the saved file: planned step}, {id of a planned step: its entry in "taken_out"})"""
    planned = [s for s in steps if not step_units(s)]
    why = {s["why"] for s in planned}
    saved = {j: o for j, o in enumerate(old["steps"]) if not o.get("added") and (not step_units(o) or (o.get("pinned") is True and o.get("why") in why))}
    out = {}
    def pair(test):
        for s in planned:
            if not any(s is x for x in out.values()):
                j = next((j for j, o in saved.items() if j not in out and test(o, s)), None)
                if j is not None:
                    out[j] = s
    home, title, reason = [lambda o, s, k=k: o.get(k) == s[k] for k in ("chapter", "title", "why")]
    pair(lambda o, s: home(o, s) and title(o, s) and not step_units(o))
    pair(lambda o, s: home(o, s) and title(o, s))
    gone, left = {}, [x for x in old.get("taken_out") or [] if isinstance(x, dict)]
    for k in ("title", "why"):
        for s in planned:
            x = next((x for x in left if x.get("chapter") == s["chapter"] and x.get(k) == s[k]), None)
            if x is not None and id(s) not in gone and not any(s is y for y in out.values()):
                gone[id(s)] = x
                left.remove(x)
    planned = [s for s in planned if id(s) not in gone]
    pair(lambda o, s: home(o, s) and reason(o, s))
    pair(lambda o, s: title(o, s) and reason(o, s))
    pair(lambda o, s: reason(o, s) and re.match(r"^%s-\d+$" % re.escape(s["chapter"]), o.get("id") or ""))
    pair(lambda o, s: reason(o, s) and sum(x["why"] == s["why"] for x in planned) == 1)
    pair(lambda o, s: home(o, s) and not step_units(o))
    return out, gone


def take_over(p, steps, approved, chapters, info=None, same=None, taken_out=None):
    """Take out of the planned steps what the owner's approved steps already do: the units an approved step
    places, the mount step an approved mount step replaces, and units a mount would carry although an
    approved step now places them somewhere else. The texts were written for the whole plan before this, so
    approving a step changes no word in the steps around it. An approved step that does what a planned step
    did gets that step's private fields: the flags and questions then name it the same way.
    Steps changed by hand are in `approved` too (see kept). Action steps the owner took out by hand stay out."""
    placed_by = {}
    for a in approved:
        for u in a["placed"]:
            placed_by[u] = a
    ctx = {c["id"]: set(c.get("context", [])) | {c["id"]} for c in chapters}

    slotted = set()

    def slot(a):
        if id(a) not in slotted:                        # marks where the plan itself would have done this
            slotted.add(id(a))
            out.append({"_slot": a, "parts": [], "chapter": None, "status": None})

    def adopt(a, s):
        slot(a)
        a["step"].setdefault("_does", []).append(s.get("_key"))
        for k in PRIVATE:
            a["step"].setdefault(k, s[k])

    # Which planned move does an approved move replace? The one that fits it best, and only that one: a module is
    # moved more than once (the step that starts the chapter which continues it, "Start with the drive motor", and the
    # step that mounts the finished one, "Mount the drive motor with gearbox"), and the approved mount step shares most
    # of its units with both. Ties go to the planned step of the approved step's own chapter, then to the first.
    saved_as = {id(s): j for j, s in (same or {}).items()}

    replaces = {}
    for a in approved:
        # A step changed by hand may mount two of them (merged steps), and a mount step the owner approved holds less when parts
        # were taken out of its sub-assembly afterwards: known by the chapters that built them (marked in a file changed by hand)
        mounts = {part["_src"] for part in a["step"]["parts"] if part.get("_src")}
        if mounts or by_hand(a["step"]):
            same = [s for s in steps if s["_move"] and any(part.get("_src") in mounts for part in s["parts"])]
            for s in same:
                replaces.setdefault(id(s), a)
            for part in a["step"]["parts"]:             # the same sub-assembly, built by a chapter that has another id in this plan
                if part.get("_src") and part["_src"] not in {x["chapter"] for x in steps}:
                    own = set(part["units"])
                    s = max((s for s in steps if s["_move"]), key=lambda s: (len(own & set(step_units(s))) / len(own | set(step_units(s))), s["chapter"] == a["step"].get("chapter")), default=None)
                    if s is not None and len(own & set(step_units(s))) >= 0.5 * len(own | set(step_units(s))):
                        part["_src"] = next((x["_src"] for x in s["parts"] if x.get("_src")), part["_src"])
                        replaces.setdefault(id(s), a)
                        same.append(s)
            if same:
                continue
        if not a["moved"]:
            continue
        am, best = set(a["moved"]), None
        for s in steps:
            su = set(step_units(s))
            if not s["_move"] or not su or len(su & am) < 0.5 * len(su | am):
                continue
            score = (len(su & am) / len(su | am), s["chapter"] == a["step"].get("chapter"))
            if best is None or score > best[0]:
                best = (score, s)
        if best is not None:
            replaces.setdefault(id(best[1]), a)

    out = []
    for s in steps:
        own = step_units(s)
        units = set(own)
        if not own:                                     # an action step: kept, unless the owner approved the same one
            j = saved_as.get(id(s))
            a = next((a for a in approved if a["old_index"] == j), None)
            gone = (taken_out or {}).get(id(s))
            if a is not None and step_units(a["step"]):         # parts were put into this very step by hand: no second one without parts
                slot(a)
                a["step"].setdefault("_does", []).append(s.get("_key"))
            elif a is not None:
                adopt(a, s)
            elif gone is not None:
                (info if info is not None else {}).setdefault("taken_out", []).append(dict(gone))
            else:
                out.append(s)
            continue
        if s["_move"]:
            m = replaces.get(id(s))
            if m is not None:                           # the approved step mounts this sub-assembly; no second mount
                adopt(m, s)
                continue
            home = ctx.get(s["_bench"], set())
            keep = {u for u in own if u not in placed_by or not home or placed_by[u]["step"]["chapter"] in home}
            if not keep and any(a["placed"] and a["step"]["chapter"] == s["_bench"] for a in approved):
                keep = units                            # its chapter holds only other parts now: see follow_by_hand
        else:
            keep = {u for u in own if u not in placed_by}
            for u in own:
                if u in placed_by:
                    slot(placed_by[u])
        if not keep:
            a = placed_by.get(own[0]) if own else None
            if a is not None and set(step_units(a["step"])) == units:
                adopt(a, s)
            continue
        if len(keep) < len(units):                      # part of the step is the owner's now: the rest is said anew
            recs = [dict(r, units=[u for u in r["units"] if u in keep]) for r in s["_recs"]]
            alone = []                                  # nuts and washers whose screws are in a step of the owner now
            for r in recs:
                if r.get("with"):
                    alone += [u for e in r["with"] for u in e["units"] if u in keep and p.with_screw[u][0] not in keep]
                    r["with"] = [e for e in (dict(e, units=[u for u in e["units"] if u in keep and u not in alone]) for e in r["with"]) if e["units"]]
            recs = [r for r in recs if r["units"]]
            s = dict(s, _recs=recs, parts=[dict(part, units=[u for u in part["units"] if u in keep]) for part in s["parts"]])
            s["parts"] = [part for part in s["parts"] if part["units"]]
            if not s["_move"]:
                count = Counter(p.label(u) for u in alone)
                also = join_names([several(n, c) if c > 1 else the(n) for n, c in count.items()])
                if recs:
                    s["title"], s["text"], s["tools"], s["notes"] = describe(p, recs, p.arrived)
                    if alone:
                        s["text"] += " Also %s: %s in another step." % (also, "their screws are" if len(alone) > 1 else "its screw is")
                else:
                    s.update(title="Fit %s" % also, text="%s in another step." % ("Their screws are" if len(alone) > 1 else "Its screw is"), tools=[], notes=[], _kind=None)
        out.append(s)
    return out


def merge_saved(steps, chapters, old, approved, edits, lost, info, same=None):
    """The planned steps and the owner's work in one list:
    an approved step keeps its content, its chapter and its place: directly after the step it followed in
    the saved file when that step still exists in its chapter (same set of units), else after the nearest
    earlier one that does, else first in its chapter. Steps the saved file did not have (a part that is new
    in the model) and that the plan puts before what the approved step does stay before it.
    Edited fields of other steps go onto the planned step with the same units."""
    chap_ids = [c["id"] for c in chapters]
    old_chapters = {c["id"]: c for c in old.get("chapters", [])}
    old_order = [c["id"] for c in old.get("chapters", [])]
    old_steps = old["steps"]
    saved_keys = {unit_key(o) for o in old_steps}
    mine = {a["old_index"]: a["step"] for a in approved}
    # A mount step follows what its chapter holds (see follow_by_hand), so after an edit by hand it lists other units in the
    # saved file than in the plan: it is recognised by most of them.
    saved_moves, moves, seen, hand = [], set(), set(), changed_by_hand(old)
    for j, o in enumerate(old_steps):
        own = set(step_units(o))
        if own and len(own & seen) >= 0.5 * len(own):
            moves.add(j)
            if hand:
                saved_moves.append((o.get("chapter"), own))
        seen |= own
    same = same or {}

    def like(a, b):                         # one of them may hold much more: parts were taken out of the sub-assembly, or put into it
        return len(a & b) >= 0.5 * min(len(a), len(b))

    def same_move(o):
        own = set(step_units(o))
        if (o.get("chapter"), own) not in saved_moves:
            return None
        return next((i for i, s in enumerate(steps) if s.get("_move") and s["chapter"] == o.get("chapter") and like(own, set(step_units(s)))), None)

    def in_saved(s):
        own = set(step_units(s))
        return unit_key(s) in saved_keys or bool(s.get("_move") and any(c == s["chapter"] and like(own, x) for c, x in saved_moves))
    for a in approved:
        if by_hand(a["step"]):                  # not approved: what was measured about it is measured anew
            a["step"]["flags"] = [f for f in a["step"].get("flags", []) if not MEASURED_FLAG.search(f)]
        st = a["step"]
        c = st["chapter"]
        own = step_units(st)
        for k, v in zip(PRIVATE, ("mount" if len(a["moved"]) >= 0.5 * max(len(own), 1) else None, len(a["moved"]) >= 0.5 * max(len(own), 1), None, [], None, None)):
            st.setdefault(k, v)
        if c not in chap_ids:                   # the plan has no such chapter any more: it is kept for this step
            oc = dict(old_chapters.get(c, {"id": c, "title": c, "context": []}))
            oc["context"] = [x for x in oc.get("context", []) if x in chap_ids]
            before = [x for x in old_order[:old_order.index(c)] if x in chap_ids] if c in old_order else []
            at = chap_ids.index(before[-1]) + 1 if before else len(chap_ids)
            chapters.insert(at, dict({"id": oc["id"], "title": oc.get("title", c), "context": oc["context"]},
                                     **({"result": oc["result"]} if isinstance(oc.get("result"), str) and oc["result"].strip() else {})))
            chap_ids.insert(at, c)
            for x in chapters:                  # chapters that showed it before show it again
                if c in old_chapters.get(x["id"], {}).get("context", []) and c not in x["context"]:
                    x["context"].append(c)
            info.setdefault("chapters_kept_for_approved_steps", []).append(c)
        where = {}                              # in its own chapter: a sub-assembly with one part left has the same parts as its first step
        for i, s in enumerate(steps):
            where.setdefault((s["chapter"], unit_key(s)), i)
        pos = None
        for j in range(a["old_index"] - 1, -1, -1):
            o = old_steps[j]
            if o.get("chapter") != a.get("was_chapter", c):
                break                           # it was the first of its chapter, or everything before it is gone
            if j in mine:
                i = next((i for i, s in enumerate(steps) if s is mine[j]), None)
            elif j in same:                     # a step without parts: a chapter may have two of them
                i = next((i for i, s in enumerate(steps) if s is same[j]), None)
            else:
                i = where.get((c, unit_key(o)))
                if i is None and saved_moves:
                    i = same_move(o)
            if i is not None and steps[i]["chapter"] == c:
                pos = i + 1
                break
        if pos is None:
            idx = [i for i, s in enumerate(steps) if s["chapter"] == c]
            if idx:
                pos = idx[0]
            else:
                earlier = set(chap_ids[:chap_ids.index(c)])
                pos = max([i + 1 for i, s in enumerate(steps) if s["chapter"] in earlier], default=0)
        m = next((i for i, s in enumerate(steps) if s.get("_slot") is a), None)
        while m is not None and pos < m and ("_slot" in steps[pos] or (
                not kept(steps[pos]) and steps[pos]["chapter"] == c and not in_saved(steps[pos]))):
            pos += 1
        steps.insert(pos, st)
    info["approved_kept"] = [a["step"].get("id") for a in approved if not by_hand(a["step"])]
    if len(info["approved_kept"]) < len(approved):
        info["changed_by_hand_kept"] = [a["step"].get("id") for a in approved if by_hand(a["step"])]
    steps = [s for s in steps if "_slot" not in s]
    # ---- edits on steps that are not approved
    by_units, at_home, goes, taken = {}, {}, {}, set()
    for s in steps:
        if not kept(s):
            by_units.setdefault((bool(s.get("_move")), unit_key(s)), s)
            at_home.setdefault((s["chapter"], unit_key(s)), s)
    for look in ("at home", "anywhere"):        # every edit has a step of its own: those that are sure of theirs come first
        for e in edits:
            o, j, s = e["step"], e["old_index"], None
            if id(e) in goes:
                continue
            if look == "anywhere":              # a step that mounts gets no words of one that builds, and the other way round
                s = by_units.get((j in moves, unit_key(o)))
            elif j in same:
                s = next((s for s in steps if s is same[j]), None)
            else:
                s = at_home.get((o.get("chapter"), unit_key(o)))        # its own chapter first: see `where` above
                if s is None and saved_moves:   # a mount step whose sub-assembly was changed by hand lists other units than the plan does here
                    i = same_move(o)
                    s = steps[i] if i is not None and not kept(steps[i]) else None
            if s is not None and id(s) not in taken:
                goes[id(e)] = s
                taken.add(id(s))
    for e in edits:
        o = e["step"]
        s = goes.get(id(e))
        if s is None:
            n = len(step_units(o))
            lost.append({"step": o.get("id"), "title": o.get("title"), "what": ", ".join(e["fields"] + (["confirmed note"] if e["confirmed"] else [])),
                         "reason": "the new plan has no step with exactly the same %d unit%s, so the edit has nowhere to go" % (n, "" if n == 1 else "s")})
            continue
        for f in e["fields"]:
            if f in o:
                s[f] = json.loads(json.dumps(o[f]))
        if e["fields"]:
            s["edited"] = sorted(set(e["fields"]), key=EDITABLE.index)
        for note in e["confirmed"]:
            same = next((x for x in s["notes"] if x.get("text") == note.get("text")), None)
            if same is not None:
                same.update(note)
            else:
                s["notes"].append(dict(note))
        info.setdefault("edits_kept", []).append({"step": o.get("id"), "fields": e["fields"] + (["confirmed note"] if e["confirmed"] else [])})
    # a chapter whose steps all went elsewhere is not shown empty
    used = {s["chapter"] for s in steps}
    gone = [c["id"] for c in chapters if c["id"] not in used]
    if gone:
        chapters[:] = [c for c in chapters if c["id"] in used]
        for c in chapters:
            c["context"] = [x for x in c["context"] if x not in gone]
        info["chapters_without_steps_removed"] = gone
    # "show" of a step names chapters. One the plan no longer has is taken out, also of an approved step (which is
    # otherwise never changed): a name that leads nowhere is an error for every reader. The owner is told.
    have = {c["id"] for c in chapters}
    for s in steps:
        if isinstance(s.get("show"), list) and any(x not in have for x in s["show"]):
            missing = [x for x in s["show"] if x not in have]
            s["show"] = [x for x in s["show"] if x in have]
            lost.append({"step": s.get("id"), "title": s.get("title"), "what": "\"show\"",
                         "reason": "the plan no longer has the chapter%s %s, so the step no longer shows %s; the rest of the step is kept" % (
                             "" if len(missing) == 1 else "s", ", ".join(missing), "it" if len(missing) == 1 else "them")})
    return steps


def mounts_of(steps):
    """Every parts entry that lists units an earlier step listed: a finished sub-assembly that is moved as one piece.
    -> [(index of the step, the entry, the chapter that finished it)]"""
    out, last = [], {}
    for i, s in enumerate(steps):
        for part in s["parts"]:
            old = [last[u] for u in part["units"] if u in last]
            if old:
                out.append((i, part, steps[max(old)]["chapter"]))
        for u in step_units(s):
            last[u] = i
    return out


def follow_by_hand(steps, chapters, old, planned, lost, info, as_planned=()):
    """The rest of what the owner changed by hand, after his steps are back in the plan: the titles and the places of
    chapters, and what follows from moved steps and chapters: a step that mounts what a chapter builds lists what that
    chapter holds now, and the contexts follow the order. planned: [(chapter, source, chapters that built its units)] of
    the mount steps as planned; `chapters` still hold the contexts as planned. The player does the same after every
    edit (player/src/edit.js: mountsFollow, contextsFollow). -> steps"""
    by_id = {c["id"]: c for c in chapters}
    had = {s.get("chapter") for s in old["steps"]}
    for o in old.get("chapters", []):
        c = by_id.get(o["id"])
        if c is None and o["id"] not in had:
            continue                                    # it was empty already
        if "title" in (o.get("edited") or []):
            if c is None:
                lost.append({"step": None, "title": o.get("title"), "what": "chapter title", "reason": "the new plan has no chapter %s" % o["id"]})
            else:
                c["title"], c["edited"] = o.get("title", c["title"]), list(o["edited"])
        if o.get("pinned") and c is None:
            lost.append({"step": None, "title": o.get("title"), "what": "place of a chapter", "reason": "the new plan has no chapter %s" % o["id"]})

    # ---- chapters moved by hand
    before = [c["id"] for c in chapters]
    saved = [c["id"] for c in old.get("chapters", [])]
    pins = [c["id"] for c in old.get("chapters", []) if c.get("pinned") and c["id"] in by_id]
    links = [(part["_src"], s["chapter"]) for s in steps for part in s["parts"] if part.get("_src") in by_id and part["_src"] != s["chapter"]]
    while True:
        order = list(before)
        for c in pins:
            prev = next((x for x in reversed(saved[:saved.index(c)]) if x in by_id), None)
            at = order.index(prev) + 1 if prev is not None else 0
            if at <= order.index(c) and not any(x in saved for x in order[at:order.index(c)]):
                continue                                # it follows that chapter already, or only new ones are between them
            order.remove(c)
            order.insert(order.index(prev) + 1 if prev is not None else 0, c)
        bad = next(((a, b) for a, b in links if order.index(a) > order.index(b)), None)
        if bad is None:
            break
        c = bad[1] if bad[1] in pins else bad[0]
        if c not in pins:
            break                                       # not the doing of a moved chapter: the checks say what is wrong
        pins.remove(c)
        lost.append({"step": None, "title": by_id[c]["title"], "what": "place of a chapter",
                     "reason": "in the new plan the chapter \"%s\" mounts what \"%s\" builds, so it cannot come before it" % (by_id[bad[1]]["title"], by_id[bad[0]]["title"])})
    for c in pins:
        by_id[c]["pinned"] = True
    if order != before:
        rank = {c: k for k, c in enumerate(order)}
        chapters.sort(key=lambda c: rank[c["id"]])
        steps = sorted(steps, key=lambda s: rank[s["chapter"]])
        info["chapters_moved_by_hand"] = [c for c in pins if before.index(c) != rank[c]]

    # ---- what a chapter builds is mounted as one piece: the mount step lists all the chapter holds
    there, holds, now = set(), defaultdict(set), []
    built = {s["chapter"] for s in steps}
    puts_on = {u for s in steps for part in s["parts"] if not part.get("_src") for u in part["units"]}
    for s in steps:
        for part in s["parts"]:
            src = part.pop("_src", None)
            if src is None or src == s["chapter"]:
                continue
            if src not in built and by_hand(s):         # its parts are put on by planned steps: nothing is left to mount
                part["units"] = [u for u in part["units"] if u not in puts_on]
                lost.append({"step": s.get("id"), "title": s.get("title"), "what": "what the step mounts",
                             "reason": "the new plan does not build it in a chapter of its own any more; its parts go on in planned steps%s" % (
                                 "" if part["units"] or len(s["parts"]) > 1 else ", so the step is gone")})
                continue
            units = [u for u in part["units"] if u in holds[src] or (u not in there and u not in puts_on)]
            more = sorted(holds[src] - set(units))
            if s.get("status") != "approved" and (more or len(units) < len(part["units"])):
                was_n = len(part["units"])
                part["units"] = sorted(units + more) if part["units"] == sorted(part["units"]) else units + more
                if by_hand(s):                          # not his doing: his file had followed his own changes already
                    lost.append({"step": s.get("id"), "title": s.get("title"), "what": "what the step mounts",
                                 "reason": "the new plan builds this sub-assembly from other parts: the step mounts %d now, it was %d; the rest of the step is kept" % (len(part["units"]), was_n)})
                info.setdefault("mounts_follow", []).append({"step": s.get("id") or s.get("title"), "units": len(part["units"])})
            if src in built:
                now.append((s["chapter"], src, part["units"]))
        if any(not part["units"] for part in s["parts"]):
            s["parts"] = [part for part in s["parts"] if part["units"]]
            s["_empty"] = not s["parts"]
        there.update(step_units(s))
        holds[s["chapter"]].update(step_units(s))
    if any(s.get("_empty") for s in steps):
        steps = [s for s in steps if not s.get("_empty")]
        left = {s["chapter"] for s in steps}
        chapters[:] = [c for c in chapters if c["id"] in left]
        by_id = {c["id"]: c for c in chapters}
        before, order = [c for c in before if c in left], [c for c in order if c in left]
        now = [m for m in now if m[0] in left and m[1] in left]
        for c in chapters:
            c["context"] = [x for x in c["context"] if x in left]

    # ---- the contexts follow
    was, pos = {c: k for k, c in enumerate(before)}, {c: k for k, c in enumerate(order)}
    ctx = {c["id"]: list(c["context"]) for c in chapters}
    old_ctx = {c["id"]: list(c["context"]) for c in chapters}
    bench, bench_was = {m[1] for m in now}, {m[1] for m in planned}
    all_ctx = dict(old_ctx, **{c["id"]: list(c["context"]) for c in as_planned})       # with the chapters that were emptied by hand
    was_all = {c["id"]: k for k, c in enumerate(as_planned)}
    for c in before:
        was_all.setdefault(c, len(was_all))
    for y in chapters:                                  # two chapters of the machine that changed places: the later one shows the earlier one
        for x in old_ctx[y["id"]]:
            if x in pos and was[x] < was[y["id"]] and pos[x] > pos[y["id"]] and x not in bench:
                ctx[y["id"]].remove(x)
                if not y.get("optional") and y["id"] not in ctx[x]:
                    ctx[x].append(y["id"])
    puts = {s["chapter"] for s in steps if step_units(s)}
    for x in chapters:                                  # an optional chapter that now comes after a chapter of the machine shows it
        for y in chapters:
            if x.get("optional") and x["id"] not in bench and not y.get("optional") and y["id"] not in bench and y["id"] in puts and (
                    was[x["id"]] < was[y["id"]] and pos[x["id"]] > pos[y["id"]] and y["id"] not in ctx[x["id"]]):
                ctx[x["id"]].append(y["id"])
    first = {}
    for s in steps:
        for u in step_units(s):
            first.setdefault(u, s["chapter"])
    gaps = {(c, x) for c, src, built in planned for x in built | {src} if x != c and x not in old_ctx.get(c, [])}
    for c, src, units in now:                           # a chapter that mounts a sub-assembly shows the chapters that built its parts
        for x in list(dict.fromkeys([first[u] for u in units] + [src])):
            if x != c and x not in ctx[c] and (c, x) not in gaps:
                ctx[c].append(x)

    def arrives(b, x, mounts, rank, of, seen=()):
        """Is what the chapter b builds on the machine in chapter x? From the chapter that mounts it on, not before."""
        return b not in seen and any(m[1] == b and (m[0] == x or (rank.get(m[0], len(rank)) < rank[x] and m[0] in of[x] and (
            not any(k[1] == m[0] for k in mounts) or arrives(m[0], x, mounts, rank, of, seen + (b,))))) for m in mounts)
    for c in chapters:
        x = c["id"]
        ctx[x] = [b for b in ctx[x] if b not in bench | bench_was or arrives(b, x, now, pos, ctx) or
                  (b in old_ctx[x] and not arrives(b, x, planned, was_all, all_ctx))]
    for c in chapters:                                  # what a chapter is built instead of is never shown with it
        c["context"] = [x for x in ctx[c["id"]] if x not in (c.get("instead of") or ())]
    return steps


def fill_private(p, steps, chapters, wanted):
    """The private fields of steps that no planned step gave theirs to, read from the steps themselves: what a step mounts
    and what that is called, whether it starts a build, the part that heat-set inserts go into."""
    result = {c["id"]: c.get("result") for c in chapters}
    first, last, begun = {}, {}, set()
    for i, s in enumerate(steps):
        for u in step_units(s):
            first.setdefault(u, i)
    for i, s in enumerate(steps):
        own = [u for u in step_units(s) if u in p.U]
        moved = [u for u in own if first[u] != i]
        starts = bool(own) and s["chapter"] not in begun
        if wanted(s):
            kind, rec = None, {}
            if moved and len(moved) >= 0.5 * len(own):
                src = steps[max(last[u] for u in moved)]["chapter"]
                kind = "mount"
                rec = {"name": result.get(src), "root": max([u for u in moved if u not in p.hard] or moved, key=lambda u: (p.g.vol[u], u)), "group": starts}
            elif not own:
                kind = "action"
            elif all(p.kind[u] in ("insert", "nut") for u in own):
                host = p.insert_host.get(own[0])
                at = first.get(host)
                kind = "inserts" if p.kind[own[0]] == "insert" else "nuts"
                rec = {"host": host, "prep": s["chapter"].startswith("prep-"), "on_bench": at is not None and at < i and steps[at].get("_kind") == "first"}
            elif starts and s["parts"][0].get("motion") == "appear":
                kind = "first"
            s.update(_kind=kind, _move=kind == "mount", _bench=None, _recs=[rec] if rec else [], _host=None, _anchor=None)
        if own:
            begun.add(s["chapter"])
        for u in own:
            last[u] = i


def rehome(steps, chapters, old, approved, first, lost):
    """A step changed by hand in a chapter that the new plan does not have (its sub-assembly is built in another chapter now, or
    in place): it goes to the chapter that has its parts in the new plan, else (a step without parts) to the one that has most of
    the parts of its old chapter. Without this its old chapter would come back for this step alone, with a part that nothing holds
    and that no step mounts. The owner is told. first: unit -> chapter that puts it on in the new plan."""
    there = {s["chapter"] for s in steps}
    title = {c["id"]: c.get("title", c["id"]) for c in list(old.get("chapters", [])) + list(chapters)}
    for a in approved:
        s = a["step"]
        c = s.get("chapter")
        if not by_hand(s) or c in there:
            continue
        own = set(step_units(s))
        if a["placed"]:
            votes = Counter(first[u] for u in a["placed"] if u in first)
        elif own:                                       # it only mounts what was built before: where the plan does that
            votes = Counter({x["chapter"]: len(own & set(step_units(x))) for x in steps if x["_move"] and len(own & set(step_units(x))) >= 0.5 * len(own)})
        else:
            votes = Counter(first[u] for o in old["steps"] if o.get("chapter") == c for u in step_units(o) if u in first)
        if votes:
            a["was_chapter"], s["chapter"] = c, votes.most_common(1)[0][0]
            lost.append({"step": s.get("id"), "title": s.get("title"), "what": "chapter",
                         "reason": "the new plan has no chapter \"%s\" (%s) any more; the step is now in \"%s\" (%s), and the rest of it is kept" % (
                             title.get(c, c), c, title.get(s["chapter"], s["chapter"]), s["chapter"])})


def put_back(p, steps, chapters, chap_full, old, approved, edits, lost, info):
    """The planned steps with the owner's work put back: approved steps, steps and chapters changed by hand, edited
    fields. `chapters` (the list for the file) is changed in place. -> steps"""
    hand, planned = changed_by_hand(old), []
    if hand:
        first = {}
        for s in steps:
            for u in step_units(s):
                first.setdefault(u, s["chapter"])
        for i, part, src in mounts_of(steps):
            part["_src"] = src                          # taken out again in follow_by_hand
            planned.append((steps[i]["chapter"], src, {first[u] for u in part["units"]}))
        rehome(steps, chap_full, old, approved, first, lost)
        built = {(i, u): src for i, part, src in mounts_of(old["steps"]) for u in part["units"]}
        for a in approved:
            for part in a["step"]["parts"]:
                if (a["old_index"], part["units"][0]) in built:
                    part["_src"] = built[(a["old_index"], part["units"][0])]
    same, taken_out = same_actions(steps, old) if old is not None else ({}, {})
    for j, s in same.items():
        s["_saved_id"] = old["steps"][j].get("id")
    steps = take_over(p, steps, approved, chap_full, info, same, taken_out)
    if old is not None:
        steps = merge_saved(steps, chapters, old, approved, edits, lost, info, same)
    if hand:
        steps = follow_by_hand(steps, chapters, old, planned, lost, info, chap_full)
        fill_private(p, steps, chapters, lambda s: by_hand(s) and not s.get("_recs"))
    return steps


def lost_by_the_owner(geo, parts, cache, rules, report_path, old, lost, pinned, planned=()):
    """Chapters of the saved file that the new plan no longer has: which of them are gone because of what the owner
    decided? The planner is run once more with the rules and answers the saved file was planned with
    (plan_report.json lists them under "rules"). A chapter that it still makes then, from the same parts, was removed
    by what the owner changed since: an answer given or taken back, a rule added, changed or removed. A report
    that does not list them (an older planner wrote it) leaves the earlier test: the plan without any rule.
    -> ({chapter id: the reason in words}, why the other chapters are not explained by the owner)"""
    now = sorted(json.dumps(it["rule"], sort_keys=True, ensure_ascii=False, default=str) for it in rules.items)
    doc, _ = read_json(report_path)
    before = doc.get("rules") if isinstance(doc, dict) else None
    earlier = Rules(parts)
    known = isinstance(before, list) and all(
        isinstance(x, dict) and isinstance(x.get("rule"), dict) and isinstance(x["rule"].get("rule"), str) for x in before)
    if known:
        if sorted(json.dumps(x["rule"], sort_keys=True, ensure_ascii=False, default=str) for x in before) == now:
            return {}, "The owner's rules and answers are the same as when the saved file was planned, so they did not cause this"
        for x in before:
            src = str(x.get("source") or "")
            earlier.add(dict(x["rule"]), src, src[len("answer to "):] if src.startswith("answer to ") else None)
        earlier.prepare()
        what = "the owner's rules or answers changed since the saved file was planned"
        miss = "The planner does not make this chapter with the rules and answers the saved file was planned with either, so their change did not cause this"
    elif rules.items:
        what = "of the owner's rules or answers"
        miss = "The plan without any rule or answer of the owner does not have this chapter either, so they did not cause this"
    else:
        return {}, "The owner has given no rule and no answer that could cause this"
    q = Planner(geo, parts, cache, earlier)
    q.pinned = pinned
    q.plan()
    out = {}
    if known:
        records, chap_full = shape_records(q, q.records, q.chapters)
        made = defaultdict(set)
        for s in build_steps(q, records, chap_full):
            made[s["chapter"]].update(step_units(s))
        for c in lost:
            if made.get(c) and made[c] == {u for s in old["steps"] if s.get("chapter") == c for u in step_units(s)}:
                out[c] = what
    else:
        out = {c: what for c in lost if c in {x["id"] for x in q.chapters} and c not in planned}
    return out, miss


def check_before_writing(p, steps, chapters, old, checks, approved, by_the_owner, accept_lost, not_the_owner=""):
    """Refuse to write a plan that would silently damage the owner's file. `by_the_owner`: saved
    chapters that are gone because of the owner's rules or answers, with the reason (lost_by_the_owner)."""
    problems = []
    if checks["missing"]:
        problems.append("%d units of the model are in no step: %s" % (len(checks["missing"]), ", ".join(checks["missing"][:8])))
    if checks["unknown_units"]:
        problems.append("steps list units that are not in the model: %s" % "; ".join(
            "%s (%s)" % (x["step"], ", ".join(x["units"][:4])) for x in checks["unknown_units"][:6]))
    if checks["placed_twice"]:
        twice = {u for x in checks["placed_twice"] for u in x["units"]}
        hold = [a["step"] for a in approved if twice & set(step_units(a["step"]))]
        if any(by_hand(s) for s in hold):
            say_ap = ("These steps, changed by hand or approved, list the same units, and the planner never changes them: %s%s. Give the one that no longer fits back to the planner "
                      "(in the review view, or: node tools/edit_steps.mjs release <step>), or un-approve it, and plan again." % (
                          "; ".join('%s "%s"' % (s.get("id"), s.get("title", "")) for s in hold[:8]), " and %d more" % (len(hold) - 8) if len(hold) > 8 else ""))
        elif hold:
            say_ap = "These approved steps list the same units, and an approved step is never changed: %s%s. Un-approve the one that no longer fits (in the review view) and plan again." % (
                "; ".join('%s "%s"' % (s.get("id"), s.get("title", "")) for s in hold[:8]), " and %d more" % (len(hold) - 8) if len(hold) > 8 else "")
        else:
            say_ap = "Approved steps are involved: un-approve the one that is wrong." if approved else ""
        problems.append("units are listed by a second step that is not a legal move of a finished sub-assembly: %s. %s" % (
            "; ".join("%s (%d units, for example %s)" % (x["step"], len(x["units"]), x["units"][0]) for x in checks["placed_twice"][:6]), say_ap))
    if old:
        n_old, n_new = Counter(s.get("chapter") for s in old["steps"]), Counter(s["chapter"] for s in steps)
        first = {}
        for s in steps:
            for u in step_units(s):
                first.setdefault(u, s)
        for c in [c["id"] for c in old.get("chapters", [])]:
            if not n_old[c] or n_new[c]:
                continue
            units = {u for s in old["steps"] if s.get("chapter") == c for u in step_units(s)}
            now = Counter(first[u]["chapter"] for u in units if u in first)
            by_owner = units and all(u in first and kept(first[u]) for u in units)
            by_rule = bool(by_the_owner) and c in by_the_owner
            where = ", ".join("%s (%d)" % kv for kv in now.most_common(4))
            if by_owner:
                say("chapter %s of the saved file has no steps left: %s moved all of it into %s" % (
                    c, "steps changed by hand" if any(by_hand(first[u]) for u in units) else "approved steps", where))
            elif by_rule:
                say("chapter %s of the saved file is gone because %s; %s" % (c, by_the_owner[c], "its parts are now in %s" % where if where else "its parts are not in the model any more"))
            elif accept_lost:
                say("chapter %s of the saved file is gone, as accepted; %s" % (c, "its parts are now in %s" % where if where else "its parts are not in the model any more"))
            else:
                problems.append("chapter \"%s\" of the saved file had %d steps and would have none; its parts would be placed in %s. "
                                "%s. If the model or the planner changed and this is "
                                "meant, run again with --accept-lost-chapters" % (
                                    c, n_old[c], where or "no chapter", not_the_owner or "This is not caused by a rule or an answer of the owner"))
    if problems:
        raise Refused("NOTHING WAS WRITTEN.\n  - " + "\n  - ".join(problems))


def keep_history(work, steps_path):
    """Copy the steps file that is about to be overwritten to <work>/history/steps.<YYYYMMDD-HHMMSS>.json and
    keep the newest HISTORY_KEEP copies. -> the copy's path."""
    import shutil
    hist = os.path.join(work, "history")
    os.makedirs(hist, exist_ok=True)
    while True:
        dst = os.path.join(hist, "steps.%s.json" % time.strftime("%Y%m%d-%H%M%S"))
        if not os.path.exists(dst):
            break
        time.sleep(0.25)                        # one copy per second at most: the names sort by time
    shutil.copy2(steps_path, dst)
    copies = sorted(f for f in os.listdir(hist) if re.match(r"^steps\.\d{8}-\d{6}\.json$", f))
    for f in copies[:-HISTORY_KEEP]:
        os.remove(os.path.join(hist, f))
    return dst


# ====================================================================== report
FLAG_TYPES = [("BLOCKED", r"^BLOCKED:"), ("CANNOT REACH", r"^CANNOT REACH:"), ("CLOSED IN", r"^CLOSED IN:"), ("NOT HELD", r"^NOT HELD:"),
              ("order doubt", r"^order doubt:"), ("unsupported", r"^UNSUPPORTED|^CHECK support"), ("empty or incomplete screw stack", r"EMPTY STACK|^CHECK stack"),
              ("shuts in a later part", r"leaves no (straight )?way in"), ("closes a sandwich before its middle is in", r"clamped between it"), ("forced at the end", r"^FORCED"),
              ("moved out of the designer's chapter", r"filed by the designer|moved to the end of this chapter|fitted here, before its own chapter"),
              ("belt: assumption or the owner's answer", r"^assumption: the belt|^the owner's answer puts the belt"), ("bench build proposed", r"^bench build"),
              ("pre-assembly proposed", r"^pre-assembly proposed"), ("fastener size or head doubt", r"^fastener:"),
              ("insert", r"^insert |no screw in the CAD uses|no host found"), ("camera", r"^camera:"), ("screws from several sides", r"^these screws enter"),
              ("contract", r"^CHECK: lists units")]


def build_report(p, parts, steps, chapters, checks, cam, replan, cached_tests):
    g = p.g
    n_steps = Counter(s["chapter"] for s in steps)
    n_units = Counter()
    for s in steps:
        n_units[s["chapter"]] += len(step_units(s))
    files, count = {}, Counter()
    for u, f in p.fast.items():
        if p.kind[u] == "fastener":
            files.setdefault(f["mesh"], u)
            count[f["mesh"]] += 1
    ftable = []
    for mesh, info in p.finfo.items():
        f = p.fast[files[mesh]]
        ftable.append({"file": p.U[files[mesh]]["file"], "count": count[mesh], "read_as": info["size"], "shown_as": info["shown"], "head": info["head"],
                       "tool": info["tool"], "tool_source": "inferred",
                       "model_mm": {"shank_diameter": round(2 * f["r_shank"], 2), "length_under_head": round(f["length"], 2),
                                    "head_diameter": round(2 * f["r_head"], 2), "head_height": round(f["head_height"], 2),
                                    "recess_modelled": f["recess"] is not None},
                       "doubts": info["doubts"]})
    ftable.sort(key=lambda r: (r["read_as"], r["file"]))
    by_type = Counter()
    for s in steps:
        seen = set()
        for fl in s["flags"]:
            for name, pat in FLAG_TYPES:
                if re.search(pat, fl):
                    seen.add(name)
                    break
            else:
                seen.add("other")
        by_type.update(sorted(seen))                        # sorted: the report must not change from run to run
    kinds = Counter(p.kind.values())
    placed_by = {}
    for s in steps:
        for u in step_units(s):
            placed_by.setdefault(u, s)
    moved = []
    for u, s in placed_by.items():
        ch = next((c for c in p.chapters if c["id"] == s["chapter"]), None)
        if ch is not None and u in p.U and ch.get("designer") != p.U[u]["chapter"]:
            moved.append({"unit": u, "designer_chapter": p.U[u]["chapter"], "placed_in": s["chapter"], "step": s["id"]})
    fall = sorted(u for u, x in g.units.items() if x["_mesh"] in g.fallback)
    interfering = sorted(((round(v, 1), a, b) for (a, b), v in g.level_cache.items()
                          if v > 5.0 and p.kind[a] != "belt" and p.kind[b] != "belt" and a not in p.hard and b not in p.hard and a < b), reverse=True)
    bench = [d for d in p.bench_decisions]
    order = [c["designer"] for c in p.chapters if not c.get("bench")]
    seen_o = []
    for o in order:
        if o not in seen_o:
            seen_o.append(o)
    belts = []
    for s in steps:
        if s.get("_belt"):
            b = s["_belt"]
            belts.append({"step": s["id"], "belt": step_units(s)[0], "free_as_a_rigid_ring": b["open"], "laid_in_before": b.get("early"),
                          "stops": [{"at": x, "after_mm": t} for x, t in b["stops"]]})
    serious = Counter()
    for s in steps:
        for fl in s["flags"]:
            if fl.startswith(SERIOUS):
                serious[fl.split(":")[0]] += 1
    return {
        "source": parts.get("source"), "planner": "tools/plan_steps.py", "contract_version": 1, "params": PARAMS,
        "summary": {"steps": len(steps), "chapters": len(chapters), "units_in_model": len(g.units), "units_placed": checks["units_placed"],
                    "steps_with_flags": sum(1 for s in steps if s["flags"]),
                    "serious_flags": dict(serious), "steps_with_serious_flags": sum(1 for s in steps if any(f.startswith(SERIOUS) for f in s["flags"])),
                    "steps_with_flags_beyond_fastener_doubts": sum(1 for s in steps if any(not f.startswith("fastener:") for f in s["flags"])),
                    "steps_approved": sum(1 for s in steps if s.get("status") == "approved"),
                    **({"steps_changed_by_hand": sum(1 for s in steps if by_hand(s))} if any(by_hand(s) for s in steps) else {}),
                    "kinds_after_correction": dict(kinds)},
        "questions": "review/questions.json",
        "belts": belts,
        "chapter_order": {"order": seen_o, "links": p.chapter_links, "fixed_unit": p.fixed,
                          "how": "start at the chapter holding the fixed unit, then always the chapter with most mates to the one just added (contacts break ties)"},
        "bench_decisions": bench,
        "pre_assemblies": p.cluster_log,
        "second_pass": p.lessons,
        "chapters": [{"id": c["id"], "title": c["title"], "result": c.get("result"), "context": c.get("context", []), "steps": n_steps[c["id"]],
                      "unit_listings": n_units[c["id"]]} for c in chapters],
        "kind_corrections": {"note": "parts.json and the extras in model.glb still carry the old kinds; the planner uses the corrected ones",
                             "units": p.kind_fixes},
        "fasteners": ftable,
        "names_told_apart": {"note": "CAD files with different geometry that would be shown under one name; each got what was measured added "
                                     "(screws: head type, head height, head diameter, length, diameter; parts: the longest side), the CAD file name only when nothing measured differs. "
                                     "A \"name\" rule of the owner wins.",
                             "names": p.names_told_apart},
        "judge": {"rule": "a unit, shrunk by %g mm, is moved along the direction in samples (0.5 mm to 4 mm apart) over its own length plus %g mm; "
                          "it is blocked by a present unit when the two share more volume than in the assembled pose AND part of that volume lies outside the moving unit's own rest volume" % (ERODE, CLEAR_EXTRA),
                  "units_with_fallback_geometry": fall, "fallback_reasons": {str(k): v for k, v in g.fallback.items()},
                  "path_depth": "a hit of the final check counts when the cut is at least %g mm deep: sample points of each solid are tested against the inside of the other over the whole way; "
                                "up to %g mm the flag says it can be a press fit, a thread or a snap fit" % (GRAZE, PRESS_FIT),
                  "belts": "never an obstacle for other parts. Each belt is tried as a rigid ring along its pulley axis, both ways, over its own width plus the clearance, "
                           "against everything present except the pulleys it wraps",
                  "screws": "judged along their own axis over their own length, flags only: a blocked screw does not change the order, except that a cover or a board may not close the way in of a screw that still has to come",
                  "designed_in_interference_mm3": [{"volume": v, "a": a, "b": b} for v, a, b in interfering[:40]]},
        "deferred": p.deferred_log,
        "placed_outside_designer_chapter": moved,
        "planner_log": p.log,
        "camera": cam,
        "checks": checks,
        "flags_by_type": dict(by_type),
        "replan": replan,
        "omitted_in_model": parts.get("omitted", []),
        **({"model_notes": p.model_notes} if getattr(p, "model_notes", None) else {}),
        "not_handled": [
            "A step moves its units along ONE straight line. Parts that are tilted, turned, flexed or snapped in read as blocked.",
            "Re-planning does not plan AROUND approved steps: it plans as if they did not exist, takes out of the proposed steps what the approved ones do and puts the approved steps back at their place. The checks then show where the two disagree (checks.approved_steps_failing).",
            "An approved bench or pre-assembly mount step keeps its sub-assembly: an answer or rule that would dissolve it comes back 'not applied' until the step is un-approved.",
            "Free text in answers is not understood (except chapter names and a part's new name); such answers come back 'not applied' and name the rule to write.",
            "NOT HELD does not report parts the CAD never fastens (a bearing in its seat, a pulley on its shaft): nothing tells a press fit from a forgotten screw.",
            "A closed-in belt is only moved in front of the part or sub-assembly that closes it in; the planner does not loosen a motor or leave a pulley off by itself (the owner's answer can).",
            "Order doubts (a cover that could go on earlier, a flat loose part carried on a bench build, inserts after mounting) are flagged, not changed.",
            "At most one of the designer's sub-assemblies per chapter is built on the bench. When it cannot travel to the rest as a whole, the units that hit something are left out and fitted in place; no other split is tried.",
            "Pre-assembly (two parts screwed together before they go on) is proposed only where a screw's way in is closed once the part is in place, or a part has no way in at all; sub-assemblies inside sub-assemblies are not tried.",
            "Identical parts are merged into one step only for screws, inserts, washers and parts that a single screw holds (standoffs).",
            "Anything that appears instead of sliding (first parts, belts) has no path to check; belts get the rigid-ring test instead.",
            "Tools and head types are inferred from names and head proportions%s." % (
                "" if any(f["recess"] is not None for u, f in p.fast.items() if p.kind[u] == "fastener") else "; no recess is modelled on the designer's screws"),
            "Cables, connectors' wiring, grease, thread-locker, torque and belt tension are not in the CAD and not in the plan.",
            "Camera visibility is sampled with 14 points per step; fit is always null (the player frames the step).",
            "Components hidden or suppressed in the CAD (omitted_in_model) have no step.",
        ],
    }


# ====================================================================== questions for the owner
MAX_Q_STEPS = 12
MAX_NAMES = 8           # with more parts that nobody named, one question asks for all of their names


def first_questions(p, steps, chapters, order, ask, chosen, first):
    """FIRST PLAN: the few general things only a person knows, asked while review/rules.json says nothing about how the thing
    is built. At most four, each only where the model has what it is about; an unanswered one changes nothing."""
    R, lab = p.rules, p.label
    solid = [u for u in p.ids if u not in p.hard]
    if len(solid) < 3:
        return
    asked = lambda qid, applies: applies or qid in R.answers
    # which end: with several chapters the question about their order says it
    begin = next((s for s in steps if s.get("_kind") == "first" and not next((c for c in p.chapters if c["id"] == s["chapter"]), {}).get("bench")), None)
    if begin is not None and asked("start:first", len(order) < 2):
        u = step_units(begin)[0]
        ask("start:first", 2, 2000, "where the build starts", "The build starts with %s%s. Is that the part you begin with?" % (
                the(lab(u)), ", the fixed part of the CAD" if p.U[u].get("fixed") else ", the largest part that is not a cover"),
            ["Yes, start there", "No: I begin with another part (its name, as the steps show it, is in the text field)"], chosen("start:first", 0), [begin],
            "the CAD does not say where a build starts")
    # what is joined on the bench, when the CAD has no sub-assembly that says so
    benches = [c for c in p.chapters if c.get("group")]
    if asked("groups:bench", len(solid) >= 12 and not benches and not (len(order) > 1 and p.bench_decisions)):
        ask("groups:bench", 2, 1900, "bench build", "The CAD has no sub-assemblies the planner can go by, so all %d parts go on one after the other%s. Do you build some of it on the bench first and mount it as one piece?" % (
                len(solid), "" if not p.cluster_log else ", apart from what has to be joined first to be reached"),
            ["No: part by part, as shown", "Yes: which parts belong together is in the text field (read by a person, not by the planner)"], 0, [begin], "")
    # motors with their own board
    sets = p.motor_sets()
    known = "motors:prepare" in R.answers
    if asked("motors:prepare", bool(sets)):
        ms = [m["base"] for m in p.mod_named.values() if m["it"].get("stands_for")] if known else [e["motor"] for e in sets]
        n = len(ms) or len(sets)
        ask("motors:prepare", 2, 1800, "motors", "%s its own driver board, screwed on through what sits between them. When do you put %s together?" % (
                "%d motors carry each" % n if n != 1 else "One motor carries", "them" if n != 1 else "it"),
            ["Where they are built in, as shown", "On the bench, just before the motor goes in: it is mounted with its board on",
             "At the start of the manual, all of them: then the motors are calibrated, and only then the rest is built"], chosen("motors:prepare", 0),
            [first.get(m) for m in ms], "motors: %s" % p.names(ms, 8) if ms else "")
    # covers and sleeves
    close = p.closers()
    row = {id(s): i for i, s in enumerate(steps)}
    early = []
    for u in close:
        s = first.get(u)
        if s is None:
            continue
        later = [x for x in steps[row[id(s)] + 1:] if x["chapter"] == s["chapter"]]
        if any(p.kind[y] not in HARDWARE and y not in close and y not in p.touch[u] for x in later for y in step_units(x)):
            early.append(u)
    if asked("covers:last", bool(early)):
        ask("covers:last", 2, 1700, "covers", "%s before other parts of the same chapter. Do covers and sleeves go on last where you build it?" % (
                "%s %s on" % (cap(p.names(early, 3)), "go" if len({lab(u) for u in early}) > 1 else "goes") if early else "Covers and sleeves now go on as late as their chapter allows, some"),
            ["No, as shown: each goes on as soon as nothing behind it is missing", "Yes: every cover and sleeve as late as its chapter allows"], chosen("covers:last", 0),
            [first.get(u) for u in early], "covers and sleeves are told by their names: %s" % p.names(close, 8))
    # something to calibrate or to test in between (the motors ask it already)
    powered = [u for u in solid if p.kind[u] in ("motor", "pcb", "sensor")]
    if not sets and not known and asked("calibrate:between", bool(powered)):
        ask("calibrate:between", 2, 1600, "calibration", "The model has %s. Is something calibrated, wired or tested before the next part goes on?" % p.names(powered, 3),
            ["No, the manual shows parts only", "Yes: what is done and after which part is in the text field (\"Test the board after the housing lid\")"], chosen("calibrate:between", 0),
            [first.get(u) for u in powered], "a step without parts is added after the part the text names")


ABOUT = ("Decisions only the owner can make, the most urgent first (priority 1: a step cannot be done as shown; "
         "2: how the manual is built up; 3: data; 4: presentation). 'proposed' is the option the plan shows now. "
         "Answers go to review/answers.json (the player writes it); the next run of the planner applies them and sets "
         "'state' to applied or not applied, with the reason.")


def build_questions(p, steps, chapters, found, prev):
    """Every decision only the owner can make, as review/questions.json version 2. Ids are built from the
    topic and its subject, so they stay the same from one plan to the next. Nothing here names a machine:
    everything is read off the plan."""
    lab = p.label
    R = p.rules
    first = {}
    for s in steps:
        for u in step_units(s):
            first.setdefault(u, s)
    qs = []

    def sid(*items):
        out = []
        for x in items:
            for y in (x if isinstance(x, (list, tuple)) else [x]):
                y = y["id"] if isinstance(y, dict) else y
                if y and y not in out:
                    out.append(y)
        return out[:MAX_Q_STEPS]

    def of_chapter(cid):
        return [s for s in steps if s["chapter"] == cid]

    def ask(qid, priority, weight, topic, question, options, proposed, step_ids, why=""):
        assert len(options) == len(TOPICS[qid.partition(":")[0]]), qid
        qs.append({"id": qid, "priority": priority, "topic": topic, "question": question, "options": options, "proposed": proposed,
                   "steps": sid(step_ids), "why": why, "_w": weight})

    def chosen(qid, default):
        """The option an applied answer chose, for questions whose plan shows whatever was answered."""
        a = R.answers.get(qid)
        ok = a is not None and isinstance(a.get("option"), int) and any(it["question"] == qid and it["state"] == "applied" for it in R.items)
        return a["option"] if ok else default

    def applied(*kinds):
        return [it for it in R.items if it["rule"]["rule"] in kinds and it["state"] == "applied"]

    # ---- what a step cannot do as shown: no way in, screws out of reach, nothing holds it
    for f in found:
        s = steps[f["step"]]
        if f["state"] == "accepted" and f.get("accepted_by") is None and "%s:%s" % (f["topic"], f["subject"]) not in R.answers:
            # a rule of rules.json ("overlap meant", "accept") says the step is right as it is: the doubt is settled and
            # there is nothing left to ask. (Accepted by an answer, the question stays, with that answer as "applied".)
            continue
        if f["topic"] == "blocked":
            who = p.names(list(dict.fromkeys(f["blockers"])), 2)
            d = fnum(round(f["depth"], 1))
            if f["depth"] <= PRESS_FIT:
                q = "\"%s\": on a straight way in, %s overlaps %s by about %s mm. That can be a press fit, a thread or a snap fit. How does it go on?" % (
                    s["title"], step_name(p, s), who, d)
            elif f.get("corners"):                  # a way in with corners, said by a rule: it still cuts
                q = "\"%s\": the way in with corners that is shown is not free: %s would have to pass %s mm through %s. How does it really go on?" % (
                    s["title"], step_name(p, s), d, who)
            elif f.get("directions_free"):          # the owner's own way in, or an approved one: another way is free
                q = "\"%s\": the way in shown is not free: %s would have to pass %s mm through %s. %d of the %d directions measured %s free. How does it really go on?" % (
                    s["title"], step_name(p, s), d, who, f["directions_free"], f["directions_measured"], "is" if f["directions_free"] == 1 else "are")
            else:
                q = "\"%s\": no straight way in is free. %s would have to pass %s mm through %s, which is too much for a press fit or a thread. How does it really go on?" % (
                    s["title"], cap(step_name(p, s)), d, who)
            qid = "blocked:%s" % f["subject"]
            ask(qid, 1, 10 + f["depth"], "no way in", q,
                ["It is pressed, screwed, tilted or turned in: keep the step, the overlap is meant", "Something else goes on first (I say what in the text field)",
                 "It goes in from another side (I say which in the text field)", "The CAD is wrong at this place: keep the step"],
                chosen(qid, None) if f["state"] == "accepted" else None, [s] + [first.get(b) for b in f["blockers"]],
                "measured by moving the part along a straight line: deepest cut %s mm (under %s mm counts as a graze and is not flagged)" % (d, fnum(GRAZE)))
        elif f["topic"] == "reach":
            who = p.names(list(dict.fromkeys(f["blockers"])), 2)
            qid = "reach:%s" % f["subject"]
            ask(qid, 1, 5 + f["depth"], "screws cannot be reached", "\"%s\": the %s once %s %s on. How do you do it?" % (
                s["title"], "nuts cannot get to their place" if f.get("nuts") else "screws cannot get in along their own axis", who, "is" if len(set(f["blockers"])) == 1 else "are"),
                ["They are reached through an opening or with a long key: keep the step", "The parts they join are screwed together before they go on",
                 "Something else goes on later (I say what in the text field)"],
                chosen(qid, None) if f["state"] == "accepted" else None, [s] + [first.get(b) for b in f["blockers"]],
                "the straight way in passes up to %s mm through what is there" % fnum(round(f["depth"], 1)))
        elif f["topic"] == "held":
            qid = "held:%s" % f["subject"]
            ask(qid, 1, 100 + len(step_units(s)), "nothing holds it", "\"%s\": nothing in the CAD fastens %s to the rest. What holds it?" % (s["title"], step_name(p, s)),
                ["A clamp, a set screw or a press fit that is not in the CAD (I say what in the text field): keep the step",
                 "Screws that are missing in the CAD: I add them and export again", "Nothing at this step: it is fastened later (I say how in the text field)"],
                chosen(qid, None) if f["state"] == "accepted" else None, [s], "no screw of the model has parts of it and parts outside it in its stack")
        elif f["topic"] == "loose":
            c, j = steps[f["carried"]], steps[f["held"]]
            qid = "loose:%s" % f["subject"]
            ask(qid, 1, 60, "nothing holds it", "%s is put in at \"%s\" and gets its screws only %d steps later, at \"%s\". In between %s is carried to its place with it loose. How is it really done?" % (
                cap(the(lab(f["subject"]))), s["title"], f["held"] - f["step"], j["title"], step_name(p, c)),
                ["Something that is not in the CAD holds it meanwhile (I say what in the text field): keep the step",
                 "It is fitted later, after %s is mounted" % step_name(p, c), "The parts that hold it go on earlier (I say which in the text field)"],
                chosen(qid, None) if f["state"] == "accepted" else None, [s, c, j], "its only screws belong to a part that arrives after the sub-assembly is mounted")
    # ---- belts
    belt_opts = ["After the pulleys it runs round are in", "With the motor still loose: belt on, then the motor's screws are tightened",
                 "Before the driven pulley is bolted down", "Laid in loosely before the part that closes it in is mounted, tensioned later"]
    for s in steps:
        info = s.get("_belt")
        units = step_units(s)
        if len(units) != 1 or p.kind.get(units[0]) != "belt":
            continue
        b = units[0]
        qid = "belt:%s" % b
        if qid not in R.answers and any(it["question"] is None and it["rule"].get("first") == b for it in applied("before")):
            continue                                        # a rule of rules.json says before which part it goes on
        mode = p.belt_mode(b) if p.rule_belt.get(b, {}).get("state") == "applied" else None
        closer = None
        if info and info.get("early"):
            closer = next((x for x in steps[steps.index(s) + 1:] if info["early"] in step_units(x)), None)
            q = "%s is laid in loosely before %s is mounted, because afterwards it is closed in: as a rigid ring it then has no way along its pulley axis. It goes over its pulleys and is tensioned later. When does it really go on?" % (
                cap(the(lab(b))), info.get("early_name") or the(lab(info["early"])))
            pr, prop = 2, 3
        elif info and not info["open"]:
            st = info["stops"]
            q = "%s cannot get to its place at the step shown: as a rigid ring it stops at %s after %s mm one way and at %s after %s mm the other way. When does it really go on?" % (
                cap(the(lab(b))), the(lab(st[0][0])), fnum(st[0][1]), the(lab(st[1][0])), fnum(st[1][1]))
            pr, prop = 1, BELT_WHEN.index(mode) if mode else None
        else:
            wraps = p.names((s.get("_recs") or [{}])[0].get("wraps") or [], 3)
            q = "%s goes on once what it runs round is in%s; there it slides on freely along its pulley axis. When do you really fit it?" % (
                cap(the(lab(b))), " (%s)" % wraps if wraps else "")
            pr, prop = 3, BELT_WHEN.index(mode) if mode else 0
        # An option the CAD rules out for this belt keeps its place in the list (an answer is read by its position)
        # but says that it cannot be followed here, and why: the owner does not pick it to get "not applied" back.
        opts = list(belt_opts)
        for k, when in ((1, "with motor"), (2, "before driven pulley")):
            why_not = None if mode == when else p.belt_cannot(b, when)
            if why_not:
                opts[k] = "%s (not possible for this belt: %s)" % (belt_opts[k].split(":")[0], why_not)
        if info and info["open"] and not info.get("early") and mode != "before housing":
            opts[3] = "%s (not possible for this belt: where it goes on nothing closes it in, so there is no part to lay it in before)" % belt_opts[3].split(",")[0]
        ask(qid, pr, 50, "belts", q, opts, prop, [s, closer], "belts are drawn as rigid rings; the planner slides the ring along its pulley axis both ways against what is there")
    # ---- chapters
    order = []
    for c in p.chapters:
        if not c.get("sub") and not c.get("prep") and chapter_title(c["designer"]) not in order:
            order.append(chapter_title(c["designer"]))
    by_rule = bool(applied("chapter order"))
    first_plan = not any(it["question"] is None and it["rule"]["rule"] not in NOT_THE_ORDER for it in R.items)
    if len(order) > 1:                                      # one chapter has no order to ask about
        if p.fixed and p.parts["mates"]:
            why = "taken from the mate graph: start at the chapter of the fixed part, then always the chapter with most mates to the last one"
        else:
            why = "start at %s, then always the chapter that is joined to the last one in most places (%s)" % (
                "the chapter of the fixed part" if p.fixed else "the first chapter of the CAD, which has no fixed part",
                "by mates and contacts" if p.parts["mates"] else "by contacts: the model has no mates")
        ask("chapters:order", 2, 1000, "chapter order", "The chapters are built in the order %s. Is that the order you build in?" % " > ".join(order),
            ["Yes, keep this order", "No: my order is in the text field (the chapter names, separated by commas%s)" % (
                "; one name alone means: start there; \"the other way round\" turns it" if first_plan else "")], 1 if by_rule else 0,
            [next((s for s in steps if s["chapter"] == c["id"]), None) for c in chapters if not c.get("optional")], "the owner's order" if by_rule else why)
    if first_plan:
        first_questions(p, steps, chapters, order, ask, chosen, first)
    # ---- the designer's sub-assemblies: on the bench or in place
    def group_name(g):
        """A sub-assembly by the name of its chapter when it is the only one there, else by its own."""
        ch = p.U[g["members"][0]]["chapter"] if g["members"] else None
        alone = len([x for x in p.parts["groups"] if x["members"] and p.U[x["members"][0]]["chapter"] == ch]) == 1
        return low_first(chapter_title(ch) if alone and ch else chapter_title(g["file"]))

    bench_opts = ["On the bench, then mounted in one piece", "Part by part in place", "On the bench, but mounted at another point (I say when in the text field)"]
    for d in p.bench_decisions:
        if d.get("bench_units", 0) < 2:
            continue
        g = next(g for g in p.parts["groups"] if g["id"] == d["group"])
        if len(order) < 2 and d["choice"] != "bench":
            continue                                        # the model is one chapter, or all of it is this sub-assembly: there is nothing to mount it on
        name = group_name(g)
        members = set(g["members"])
        if d["choice"] == "bench" and p.told_bench(g["id"]):
            continue
        if d["choice"] == "bench":
            ch = next((c for c in p.chapters if c.get("group") == d["group"]), None)
            mount = [s for s in steps if ch and s["chapter"] != ch["id"] and s.get("_bench") == ch["id"]]
            ask("bench:%s" % d["group"], 2, 100 + d["bench_units"], "bench build",
                "The %s is built on the bench (%d parts and screws) and then mounted in one piece. Do you build it that way?" % (name, d["bench_units"]),
                bench_opts, 0, mount + (of_chapter(ch["id"]) if ch else []), p.readable(d["why"]))
        else:
            ask("bench:%s" % d["group"], 2, 100 + d["bench_units"], "bench build",
                "The %s (%d parts and screws) is built part by part in place. Would you rather build it on the bench and mount it in one piece?" % (name, d["bench_units"]),
                bench_opts, 1, [s for s in steps if set(step_units(s)) & members and not s.get("_move")], p.readable(d["why"]))
    # ---- pre-assemblies the planner proposed
    seen = set()
    for c in p.cluster_log:
        if c["root"] in seen or not (c["decision"] == "pre-assembled" or c.get("owner")):
            continue
        seen.add(c["root"])
        solid = [u for u in c["units"] if u not in p.hard]
        # "screwed together ... their screws" only when screws are the whole reason: a bearing pressed into its
        # housing, or a part that only has a way in on the bench, is joined without any. The reason is under "why".
        by_screws = {p.reason_about[x][0] for x in c["reasons"] if x in p.reason_about} == {"screws"}
        if c["decision"] == "pre-assembled":
            mount = [s for s in steps if s.get("_bench") == c["chapter"]]
            ask("preassembly:%s" % c["root"], 2, 50 + len(c["units"]), "pre-assembly",
                ("%s are screwed together on the bench before they go on, because their screws could not be reached afterwards. Is that how you do it?" if by_screws else
                 "%s are joined on the bench before they go on, and are brought in as one piece. Is that how you do it?") % cap(p.names(solid, 4)),
                ["Yes, join them on the bench first", "No, they go on one by one", "No, the order of the parts around them is different (I say how in the text field)"],
                0, mount + of_chapter(c["chapter"]), p.readable("; ".join(c["reasons"][:2])) + ("" if c.get("travels_freely") else "; joined, it has no free straight way in either"))
        else:
            ask("preassembly:%s" % c["root"], 2, 50 + len(c["units"]), "pre-assembly",
                ("%s go on one by one, as you said. The planner would join them on the bench first, because their screws cannot be reached afterwards. Keep it this way?" if by_screws else
                 "%s go on one by one, as you said. The planner would join them on the bench first and bring them in as one piece. Keep it this way?") % cap(p.names(solid, 4)),
                ["Yes, join them on the bench first", "No, they go on one by one", "No, the order of the parts around them is different (I say how in the text field)"],
                1, [first.get(u) for u in solid], p.readable("; ".join(c["reasons"][:2])))
    # ---- order the second pass learnt
    learnt = {}
    for l in p.lessons:
        e = learnt.setdefault(l["then"][0], {"first": [], "why": [], "used": False})
        e["first"] += [u for u in l["first"] if u not in e["first"]]
        e["why"].append(l["why"])
        e["used"] = e["used"] or not l.get("result")
    for then, e in learnt.items():
        turned = then in p.nolesson_used
        if not e["used"] and not turned:
            continue
        if turned:
            q = "%s goes on before %s, as you said, although the planner then finds no straight way in for %s. Keep it?" % (
                cap(the(lab(then))), p.names(e["first"], 3), "them" if len(e["first"]) > 1 else "it")
        else:
            q = "%s now %s on before %s%s. Is that right?" % (
                cap(p.names(e["first"], 3)), "go" if len(e["first"]) > 1 else "goes", the(lab(then)),
                ", which moved steps out of the chapter the CAD files them under" if len(order) > 1 else ": the other way round there was no free way in")
        ask("order:%s" % then, 2, 20, "order across chapters", q,
            ["Yes, that order", "No, the other way round: it is reached another way", "They belong in one step"], 1 if turned else 0,
            [first.get(u) for u in e["first"] + [then]], p.readable("; ".join(e["why"][:2])))
    # ---- heat-set inserts
    ins = [s for s in steps if any(p.kind.get(u) == "insert" for u in step_units(s)) and not s.get("_move")]
    if ins:
        where = (applied("inserts") or [{"rule": {"where": "with part"}}])[-1]["rule"]["where"]
        late = [s for s in ins if s.get("_kind") == "inserts" and not (s.get("_recs") or [{}])[0].get("on_bench") and not (s.get("_recs") or [{}])[0].get("prep")]
        ask("inserts:where", 2, 30, "inserts",
            "Heat-set inserts: %s Where do they belong?" % {
                "with part": "they are pressed in right after their part is placed%s." % (
                    " (in %d steps the part is already mounted next to other parts by then)" % len(late) if late else ""),
                "preparation": "each part that takes inserts gets a preparation chapter at the start, and is fitted later with the inserts in.",
                "fitted": "they are not shown: the parts come with their inserts fitted."}[where],
            ["In the step after their part, where it sits", "In preparation chapters at the start: every part with inserts is prepared first",
             "Not in the manual: the parts arrive with inserts fitted"], INSERT_WHERE.index(where), late + ins,
            "the model has %d heat-set inserts in %d parts; the CAD does not say when they are pressed in" % (
                sum(1 for u in p.ids if p.kind[u] == "insert"), len({h for h in p.insert_host.values() if h})))
    # ---- components the CAD hides
    groups = defaultdict(list)
    # a hidden component whose file a correction of the model put in again is in the manual: nothing to ask
    back = {str(u.get("file", "")).lower() for u in p.parts["units"] if u.get("addedFrom") or u.get("copyOf")}
    for o in p.parts.get("omitted", []):
        if o.get("by"):
            # taken out by a correction of the model (model_fixes.json, written by patch_model.py): the owner removed
            # it on purpose, so "the CAD hides it, does it belong in the manual?" is not a question to ask
            continue
        owner, _, leaf = o["id"].rpartition("/")
        if re.sub(r"-\d+$", "", leaf).lower() in back:
            continue
        groups[(owner or "top", o.get("why", "hidden"))].append(leaf)
    for (owner, why), leaves in sorted(groups.items()):
        g = next((g for g in p.parts["groups"] if g["id"] == owner), None)
        where = "the %s" % group_name(g) if g else "the top assembly"
        names = [pretty(re.sub(r"-\d+$", "", leaf)) for leaf in leaves]
        mine = set(g["members"]) if g else set()
        mount = sorted([s for s in steps if mine & set(step_units(s))], key=lambda s: -len(mine & set(step_units(s))))[:1] or steps[-1:]
        one = len(leaves) == 1
        ask("omitted:%s:%s" % (owner, why), 2, 40 + len(leaves), "left out of the manual",
            "%d component%s of %s %s %s in the CAD and therefore not in the model or the manual: %s. %s in the manual?" % (
                len(leaves), "" if one else "s", where, "is" if one else "are", why, join_names(names), "Does it belong" if one else "Do they belong"),
            ["Yes: I show %s in the CAD and export again" % ("it" if one else "them"), "No, leave %s out" % ("it" if one else "them"),
             "Something else (I say what in the text field)" if one else "Some of them (I say which in the text field)"], 1, mount,
            "parts.json lists them under \"omitted\"; the planner cannot place what the model does not hold")
    # ---- screws: heads, threads, sizes
    guess = [m for m, i in p.finfo_plain.items() if i["assumed"]]
    if guess:
        hidden = any(it["rule"].get("show") is False for it in applied("tools"))
        button = any("button" in str(it["rule"]["head"]).lower() for it in applied("screw heads"))
        carved = {p.fast[u]["mesh"] for u in p.fast if p.kind[u] == "fastener" and p.fast[u]["recess"] is not None}
        some = len(carved & set(guess))
        its = "its" if len(guess) == 1 else "their"
        carry = "%d screw file%s no head type in %s name" % (len(guess), " carries" if len(guess) == 1 else "s carry", its)
        ask("heads:all", 3, 100, "screw heads", "%s, so head and tool are guessed from the head's height (socket head cap, hex key).%s What are they really?" % (
            "No screw in the CAD has a modelled recess and " + carry if not carved else
            carry + " and no recess in %s model" % its if not some else carry,
            "" if not some else " The recess is modelled%s: look at it in the 3D view." % ("" if some == len(guess) else " in %d of them" % some)),
            ["Socket head cap screws (hex key), as guessed", "Button head screws (smaller hex key)", "Mixed: I list head and tool per screw file in the text field", "Leave tools out of the manual"],
            3 if hidden else (1 if button else 0),
            [s for s in steps if any(p.kind.get(u) == "fastener" and p.fast[u]["mesh"] in guess for u in step_units(s))],
            "screw files: %s" % ", ".join(sorted({clean_name(p.U[u]["file"]) for u in p.fast if p.kind[u] == "fastener" and p.fast[u]["mesh"] in guess})[:12]))
    thin = defaultdict(list)
    for m, i in p.finfo_plain.items():
        if i["named_dia"] is not None and abs(i["model_dia"] - i["named_dia"]) > 0.3 and not any("size read as" in d for d in i["doubts"]):
            thin[(i["named_dia"], i["model_dia"])].append(m)
    for (named, drawn), meshes in sorted(thin.items()):
        files = sorted({clean_name(p.U[u]["file"]) for u in p.fast if p.kind[u] == "fastener" and p.fast[u]["mesh"] in meshes})
        as_drawn = any(float(it["rule"]["named"]) == named for it in applied("thread as drawn"))
        ask("thread:M%s-M%s" % (fnum(named), fnum(drawn)), 3, 50, "screw size",
            "The screw files %s are named M%s but drawn with a %s mm shank. Which thread are they?" % (", ".join(files), fnum(named), fnum(drawn)),
            ["M%s, as named: the model is simplified" % fnum(named), "M%s, as drawn: the names are wrong" % fnum(drawn), "Mixed (I say which in the text field)"],
            1 if as_drawn else 0, [s for s in steps if any(p.kind.get(u) == "fastener" and p.fast[u]["mesh"] in meshes for u in step_units(s))],
            "%d screws in the model; thread and tool in the steps follow the answer" % sum(1 for u in p.fast if p.kind[u] == "fastener" and p.fast[u]["mesh"] in meshes))
    grouped = {m for ms in thin.values() for m in ms}
    ruled = {u for it in applied("screw") if not it["question"] for u in it["units"]}
    for m, i in sorted(p.finfo_plain.items(), key=lambda kv: kv[1]["size"]):
        doubts = [d for d in i["doubts"] if "head type" not in d and "no head" not in d and not (m in grouped and "modelled shank" in d)]
        if not doubts:
            continue
        mine = [u for u in p.fast if p.fast[u]["mesh"] == m and p.kind[u] == "fastener"]
        if ruled & set(mine):
            continue                                    # a rule in rules.json says what this screw is
        file_name = clean_name(p.U[mine[0]]["file"])
        measured = "M%s\u00d7%s" % (fnum(i["model_dia"]), fnum(i["model_len"]))
        now = p.finfo[m]["size"]
        ask("screwsize:%s" % file_name, 3, 20, "screw size", "The screw file \"%s\" is read as %s, but the model draws it as %s. Which is it?" % (file_name, i["size"], measured),
            ["%s, as the file name is read" % i["size"], "%s, as the model measures" % measured, "Something else (I say in the text field)"],
            0 if now == i["size"] else (1 if now == measured else None),
            [s for s in steps if any(p.kind.get(u) == "fastener" and p.fast[u]["mesh"] == m for u in step_units(s))],
            "%d screws; %s" % (len(mine), "; ".join(doubts)))
    # ---- names
    unnamed = []                                            # files with a name the CAD gave, that no rule of rules.json calls something else
    for f in sorted({p.U[u]["file"] for u in p.U if is_default_name(p.U[u]["file"])}):
        mine = [u for u in p.ids if p.U[u]["file"] == f]
        if p.kind[mine[0]] in HARDWARE:
            continue
        by = [p.rule_name_unit.get(u) or p.rule_name_file.get(u) for u in mine]
        if all(it is not None and it["question"] is None for it in by) and "names:%s" % f not in R.answers:
            continue
        unnamed.append((f, mine[0], by[0] is not None))
    in_steps = lambda fs: [s for s in steps if any(x in p.U and p.U[x]["file"] in fs for x in step_units(s)) and not s.get("_move")]
    many = [x for x in unnamed if "names:%s" % x[0] not in R.answers] if len(unnamed) > MAX_NAMES else []
    if many or "names:*" in R.answers:
        left = [clean_name(f) for f, _, named in many if not named]
        ask("names:*", 3, 11, "names", "%d parts still have the names %s gave them (%s%s). What should the manual call them?" % (
                len(left), p.cad, ", ".join(left[:6]), " ..." if len(left) > 6 else "") if left else "The parts %s named by itself have names of yours now. Do they read right?" % p.cad,
            ["Keep the names of the CAD", "The names I wrote in the text field, one per line, as in \"%s: base plate\"" % (left or ["Body3"])[0], "I rename them in the CAD and export again"],
            chosen("names:*", 0), in_steps({f for f, _, named in many if not named}), "all of them: %s" % ", ".join(left) if left else "")
    for f, u, named in unnamed:
        if any(f == x[0] for x in many):
            continue
        plain = unit_label(f, p.kind[u]) if named else lab(u)
        ask("names:%s" % f, 3, 10, "names", "The part shown as \"%s\" still has the name %s gave it. What should the manual call it?" % (lab(u), p.cad),
            ["Keep \"%s\"" % plain, "The name I wrote in the text field", "I rename it in the CAD and export again"], 1 if named else 0, in_steps({f}))
    # ---- presentation
    several = [s for s in steps if any(f.startswith("these screws enter from") for f in s["flags"])]
    if several or p.split_sides:
        ask("sides:all", 4, 1, "screws from several sides", "Where one cover is held by the same screws from several sides, they are one step with one picture. Do you want that?",
            ["One step per cover, as shown", "One step per side, each with its own view"], 1 if p.split_sides else 0,
            several or [s for s in steps if s.get("_kind") == "screws"][:3])

    # ---- what became of the answers
    def state_of(qid, options):
        a = R.answers.get(qid)
        if a is None:
            return "open", ""
        note = ""
        opt, txt = a.get("option"), a.get("option_text")
        if isinstance(opt, int) and not isinstance(opt, bool) and options and 0 <= opt < len(options) and txt and txt != options[opt]:
            note = " (the answer was read by its option number; the option text stored with it is not the text of that option any more)"
        if qid in R.settled:
            return R.settled[qid][0], R.settled[qid][1] + note
        items = [it for it in R.items if it["question"] == qid and not it.get("stands_for")]
        bad = [it for it in items if it["state"] != "applied"]
        if bad:
            return "not applied", (bad[0]["note"] or "the planner could not follow it") + note
        if items:
            return "applied", (items[0]["note"] + note).strip()
        return "not applied", "the answer could not be read" + note
    have = set()
    for q in qs:
        q["state"], q["state_note"] = state_of(q["id"], q["options"])
        have.add(q["id"])
    without = []
    now_ids = {s["id"] for s in steps}
    for qid in R.answers:
        if qid in have:
            continue
        old = (prev or {}).get(qid)
        if old is None:
            without.append(qid)
            continue
        if qid in R.unknown:
            st, note = "not applied", "this question comes from an older plan and the planner does not ask it any more; answer the questions of this plan instead"
        else:
            st, note = state_of(qid, old.get("options") or [])
            note = (note + " " if note else "") + "(the plan changed, so this question is no longer open; it is kept because it was answered)"
        qs.append({"id": qid, "priority": old.get("priority", 3) if isinstance(old.get("priority"), int) else 3, "topic": old.get("topic", ""),
                   "question": old.get("question", ""), "options": old.get("options") or [], "proposed": R.answers[qid].get("option") if st == "applied" else None,
                   "steps": [i for i in old.get("steps", []) if i in now_ids][:MAX_Q_STEPS], "why": old.get("why", ""), "state": st, "state_note": note, "_w": 0})
    qs.sort(key=lambda q: (q["priority"], -q["_w"], q["id"]))
    keys = ("id", "priority", "topic", "question", "options", "proposed", "steps", "why", "state", "state_note")
    return {"version": 2, "about": ABOUT, "generated_by": "tools/plan_steps.py", "questions": [{k: q[k] for k in keys} for q in qs]}, without


# ====================================================================== main
def _plain(o):
    """numpy values that slipped into the output."""
    if isinstance(o, np.generic):
        return o.item()
    if isinstance(o, np.ndarray):
        return o.tolist()
    if isinstance(o, (set, frozenset)):
        return sorted(o)
    raise TypeError("cannot write %r" % type(o))


def write_json(path, doc):
    """Write through a temporary file, so that a crash never leaves half a file. -> False when the file on
    disk already holds exactly this."""
    text = json.dumps(doc, indent=1, ensure_ascii=False, default=_plain)
    if os.path.exists(path):
        with open(path, encoding="utf-8", newline="") as f:
            if f.read() == text:
                return False
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="") as f:
        f.write(text)
    cc.swap_in(tmp, path)
    return True


def load_cache(geo, cache):
    for k, v in cache.get("block", {}).items():
        a, dx, dy, dz, r, b = k.split("|")
        geo.block_cache[(a, float(dx), float(dy), float(dz), float(r), b)] = v
    for k, v in cache.get("level", {}).items():
        a, b = k.split("|")
        geo.level_cache[(a, b)] = v
    for k, v in cache.get("depth", {}).items():
        a, *nums, b = k.split("|")                         # four numbers for a straight way in, seven for a stretch with a corner
        geo.depth_cache[(a, *(float(x) for x in nums), b)] = v


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("work", help="work directory holding model/parts.json and model/model.glb")
    ap.add_argument("--fresh", action="store_true", help="ignore an existing steps.json: approved steps and edits are NOT kept (the old file still goes to history/)")
    ap.add_argument("--no-cache", action="store_true", help="recompute the geometry tests")
    ap.add_argument("--baseline", help="the steps file as a planner wrote it, before the owner edited it; fields of steps that are not approved "
                                       "and differ from it count as edited (default: <work>/history/as-planned.json, written at every run). "
                                       "When there is a steps.json but neither, nothing is written; \"--baseline none\" goes on without one")
    ap.add_argument("--accept-lost-chapters", action="store_true",
                    help="write even when a chapter of the saved file would lose all its steps for a reason that is not a rule or an answer of the owner")
    ap.add_argument("--as-it-stands", action="store_true",
                    help="plan nothing: measure the saved steps in the order they are in and bring their flags up to date")
    args = ap.parse_args()
    try:
        for again in (True, True, False):
            try:
                (as_it_stands if args.as_it_stands else run)(args)
                break
            except SavedMeanwhile as e:         # the owner went on working while this planned: what was saved since goes into the plan too
                if not again:
                    raise
                say("%s. Planning again from the file as it is now" % e)
    except Refused as e:
        print("\nplan_steps: %s" % e, file=sys.stderr, flush=True)
        sys.exit(2)


def read_cache(path, digest):
    """The geometry results of an earlier run, when they belong to this model and these numbers; else an empty cache."""
    cache = {}
    if path and os.path.exists(path):
        try:
            with open(path, encoding="utf-8") as f:
                cache = json.load(f)
            if cache.get("digest") != digest or cache.get("params") != PARAMS:
                cache = {}
        except (OSError, ValueError):
            cache = {}
    cache.update(digest=digest, params=PARAMS)
    return cache


def write_cache(geo, cache, path):
    cache["block"] = {"%s|%r|%r|%r|%r|%s" % k: v for k, v in geo.block_cache.items()}
    cache["level"] = {"%s|%s" % k: v for k, v in geo.level_cache.items()}
    cache["depth"] = {"|".join([k[0], *("%r" % x for x in k[1:-1]), k[-1]]): v for k, v in geo.depth_cache.items()}
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(cache, f)
    cc.swap_in(tmp, path)


def run(args):
    parts_path = os.path.join(args.work, "model", "parts.json")
    glb_path = os.path.join(args.work, "model", "model.glb")
    steps_path = os.path.join(args.work, "steps.json")
    report_path = os.path.join(args.work, "plan_report.json")
    cache_path = os.path.join(args.work, "plan_cache.json")
    review = os.path.join(args.work, "review")
    planned_path = os.path.join(args.work, "history", "as-planned.json")
    parts = load_parts(args.work)
    digest = file_digest(glb_path) + file_digest(parts_path)
    cache = read_cache(None if args.no_cache else cache_path, digest)
    say("model: %d units, %d mates" % (len(parts["units"]), len(parts["mates"])))

    # ---- what the owner said and did
    rules = Rules(parts)
    rules.load(review)
    for msg in rules.problems:
        say("RULES: " + msg)
    if rules.items or rules.answers:
        say("owner: %d rules (%d from rules.json, %d from %d answers)" % (
            len(rules.items), sum(1 for it in rules.items if not it["question"]), sum(1 for it in rules.items if it["question"]), len(rules.answers)))
    as_read = file_digest(steps_path) if os.path.exists(steps_path) else None
    old = None if args.fresh else read_saved(steps_path)
    baseline = None
    no_baseline = (args.baseline or "").strip().lower() == "none"
    if old is not None and not no_baseline:
        baseline, err = read_json(args.baseline or planned_path)
        if args.baseline and (err or baseline is None):
            raise Refused("the baseline %s cannot be read (%s)" % (args.baseline, err or "no such file"))
        if baseline is not None and not isinstance(baseline.get("steps") if isinstance(baseline, dict) else None, list):
            baseline = None
        if baseline is None:
            # A steps file that this planner did not write (made before history/as-planned.json existed, copied in,
            # or written by hand) carries no "edited" marks an older player would have set. Without the untouched
            # proposal to compare with, a title or a view the owner changed in a step that is not approved, and every
            # step moved without approval, would be replaced without a word. So: say what is needed and write nothing.
            raise Refused("NOTHING WAS WRITTEN.\n  - %s is there, but %s is not%s, so the planner cannot tell what was edited in it. "
                          "Edits in steps that are not approved (title, text, view, notes, tools, a moved step) would be lost without a word.\n"
                          "    Run again with --baseline <the steps file as the planner wrote it, before the review> and they are kept or reported,\n"
                          "    or with --baseline none to go on without it: then only approved steps, fields marked \"edited\" and confirmed notes are kept.\n"
                          "    (--fresh plans from nothing and keeps none of it.)" % (
                              steps_path, planned_path, " readable (%s)" % err if err else ""))
    for doc in (old, baseline):                 # as they were before the temporary parts were written in
        if doc is not None:
            without_temporary(doc, parts["temporary"])
    lost = []
    if old is not None and old.get("taken_out"):
        taken_out_as_planned(old, baseline)
    approved, edits = saved_edits(old, baseline, {u["id"] for u in parts["units"]}, lost) if old else ([], [])
    if old is not None:
        n_hand = sum(1 for a in approved if by_hand(a["step"]))
        say("saved file: %d steps, %d approved, %s%d more with edits%s" % (
            len(old["steps"]), len(approved) - n_hand, "%d changed by hand, " % n_hand if n_hand else "", len(edits),
            "" if baseline is not None else "; --baseline none: nothing to compare with, so only fields marked \"edited\" are seen as edits, "
                                            "and a step moved without approval is not noticed"))

    geo = Geometry(parts, glb_path)
    load_cache(geo, cache)
    cached_tests = len(geo.block_cache)
    say("solids ready (%d units fell back to repaired geometry); %d cached pair tests" % (
        sum(1 for u in geo.units.values() if u["_mesh"] in geo.fallback), cached_tests))
    p = Planner(geo, parts, cache, rules)
    p.pinned = [Pin(a["step"], a["moved"]) for a in approved if a["moved"]]
    say("contacts: %d pairs; screws: %d in %d groups; inserts: %d" % (
        len(p.contacts), sum(len(g["units"]) for g in p.sgroups), len(p.sgroups), len(p.insert_host)))
    p.model_notes = model_notes(p)
    for note in p.model_notes:
        say("NOTE: " + note)

    def save_cache():
        write_cache(geo, cache, cache_path)
    try:
        p.plan()
    finally:
        save_cache()
    say("planned %d steps in %d chapters (%d pair tests, %d booleans so far)" % (
        len(p.records), len(p.chapters), len(geo.block_cache), geo.stats["booleans"]))

    # ---- from the plan to steps, with the owner's work put back
    replan = {"existing_steps_file": os.path.exists(steps_path), "fresh": bool(args.fresh), "approved_kept": [],
              "baseline": (args.baseline or "history/as-planned.json") if baseline is not None else None}
    if old is not None and baseline is None:
        replan["baseline_note"] = ("run with --baseline none: unmarked edits in steps that are not approved, and steps moved without "
                                   "approval, could not be seen and are not listed in edits_lost")
    records, chap_full = shape_records(p, p.records, p.chapters)
    chapters = [dict({"id": c["id"], "title": c["title"], "context": list(c["context"])}, **({"result": c["result"]} if c.get("result") else {}),
                     **({"optional": c["optional"]} if c.get("optional") else {}),
                     **({"instead of": list(c["instead of"])} if c.get("instead of") else {})) for c in chap_full]
    steps = build_steps(p, records, chap_full)
    distinct_titles(p, steps)
    owner_texts(p, steps)
    said = planned_words(steps)
    steps = put_back(p, steps, chapters, chap_full, old, approved, edits, lost, replan)
    number_steps(steps, old)
    unheard = not_said(said, steps, read_json(report_path)[0])
    said_ways(p, steps, chapters)
    directions = least_blocked(p, steps, chapters)
    bearing_sides(p, steps)
    if directions:
        say("ways in measured again in the final order: %d blocked entries, %d now along another direction (%d of them free)" % (
            len(directions), sum(1 for e in directions if e["changed"]), sum(1 for e in directions if e["changed"] and e["shown_depth_mm"] == 0)))
    vis, _ = visible_sets(steps, chapters)
    stand_in_a_row(p, steps)
    cam = choose_cameras(p, steps, vis)
    say("cameras chosen")
    checks = verify(p, steps, chapters)
    checks["path"]["directions"] = {"note": "every sliding entry of parts that cuts into something on its way in was measured along all its candidate "
                                            "directions in the final order; a free one replaces the planned one, else the one that cuts least deep is shown "
                                            "(when it cuts at least %g mm less than the planned one)" % LESS_BLOCKED, "entries": directions}
    found = write_flags(p, steps, chapters, checks)
    checks["order_doubts"] = order_doubts(p, steps, chapters)
    save_cache()
    serious = Counter(f["keyword"] for f in found if f["state"] == "flagged")
    say("checked: %d steps blocked, %d only further out, %d grazes under %g mm dropped, %d unsupported, %d empty stacks, %d missing; serious flags: %s" % (
        len({x["step"] for x in checks["path"]["blocked"]}), len({x["step"] for x in checks["path"]["far"]} - {x["step"] for x in checks["path"]["blocked"]}),
        len(checks["path"]["grazes_dropped"]), GRAZE, len(checks["support"]["unsupported"]),
        len(checks["stacks"]["empty"]), len(checks["missing"]), ", ".join("%d %s" % (n, k.rstrip(":")) for k, n in sorted(serious.items())) or "none"))

    # ---- rules: what became of each
    ways = {it["cable"]["id"]: it["cable"] for it in rules.of("cable")}
    for s in steps:                             # an approved step may name a cable that is gone
        if s.get("cables") is not None:
            s["cables"] = [x for x in s["cables"] if x in ways]
            if not s["cables"]:
                del s["cables"]
    laid = {x for s in steps for x in s.get("cables") or ()}
    for it in rules.of("cable"):
        Rules.mark(it, it["cable"]["id"] in laid, "" if it["cable"]["id"] in laid else "no step lays this cable: name its id in \"cables\" of a step or an action rule")
    cover = {}
    for it in rules.of("cover"):
        cover.setdefault("links", []).extend(x for x in it.get("links") or [] if x not in cover.get("links", []))
        cover.setdefault("tips", []).extend(x.strip() for x in it["rule"].get("tips") or [])
        if "view" in it["rule"]:                                    # the side the finished machine is seen from: of several, the last one said
            cover["view"] = [float(v) for v in it["rule"]["view"]]
        if "note" in it["rule"]:                                    # the notice at the top of the page: of several, the last one said
            cover["note"] = it["rule"]["note"].strip()
        Rules.mark(it, True)
    cover = {k: v for k, v in cover.items() if v}
    for it in rules.items:
        if it["error"]:
            it["state"], it["note"] = "not applied", it["error"]
        elif it["state"] is None and it["rule"]["rule"] != "temporary":      # those are settled when the steps are written, see put_in_temporary
            it["state"], it["note"] = "not applied", NOTHING_MATCHED.get(it["rule"]["rule"], "nothing in the plan matched this rule")
    for it in rules.items:
        for x in it["odd"]:
            say("RULE FIELD NOT KNOWN (%s): %s, so it was not followed" % (it["source"], x))
        if it["state"] not in ("applied", None):
            say("RULE NOT APPLIED (%s): %s: %s" % (it["source"], json.dumps(it["rule"], ensure_ascii=False), it["note"]))
    for it, k, words in unheard:
        s = steps[k]
        it["note"] = "step %d (%s) %s and keeps its own %s" % (k + 1, s["id"], "is approved" if s.get("status") == "approved" else "was changed by hand", " and ".join(words))
        say("RULE NOT SHOWN: %s, so what this new rule says is not in the manual: %s" % (it["note"], "; ".join("%s \"%s\"" % (f, ", ".join(x.get("file") or x.get("url") for x in it[f]) if f in ("pictures", "links") else it["rule"][f]) for f in words)))
    for e in lost:
        say("EDIT LOST: %s (%s), %s: %s" % ("step %s" % e.get("step") if e.get("step") else "chapter", e.get("title"), e["what"], e["reason"]))
    for x in replan.get("taken_out", []):
        say("left out: the step \"%s\" that a rule makes in chapter %s. It was taken out by hand" % (x.get("title"), x.get("chapter")))
    # An approved step is kept as it is, so a doubt the plan now has about it is not written into it. Say it here,
    # unless the step carried a flag of that kind already when it was approved (then the owner has seen it).
    by_id = {s["id"]: s for s in steps}
    for a in checks.get("approved_steps_failing", []):
        s = by_id.get(a["step"]) or {}
        for prob in a["problems"]:
            kind = prob.split(":", 1)[0] + ":"
            if not any(f.startswith(kind) for f in s.get("flags", [])):
                say("APPROVED STEP, NEW DOUBT: step %s (%s) stays as you approved it, but in this plan: %s" % (a["step"], s.get("title"), prob))

    # ---- never damage the owner's file
    by_the_owner, not_the_owner = {}, ""
    if old is not None:
        have = {s["chapter"] for s in steps}
        gone = [c["id"] for c in old.get("chapters", []) if c["id"] not in have and any(s.get("chapter") == c["id"] for s in old["steps"])]
        if gone:        # is it what the owner decided since the file was planned that removed them? One more planning run says
            by_the_owner, not_the_owner = lost_by_the_owner(geo, parts, cache, rules, report_path, old, gone, p.pinned, {c["id"] for c in p.chapters})
    check_before_writing(p, steps, chapters, old, checks, approved, by_the_owner, args.accept_lost_chapters, not_the_owner)

    # ---- questions
    prev_doc, _ = read_json(os.path.join(review, "questions.json"))
    prev = {q.get("id"): q for q in (prev_doc or {}).get("questions", []) if isinstance(q, dict)} if isinstance(prev_doc, dict) else {}
    questions, without = build_questions(p, steps, chapters, found, prev)
    for qid in without:
        say("ANSWER WITHOUT QUESTION: %s (in review/answers.json; the planner asks no such question)" % qid)

    # ---- what each answer did to the serious doubts
    effects, effect_notes = {}, []
    if rules.answers:
        effects, effect_notes = answer_effects(p, rules, steps, found, lambda skip: serious_without(
            geo, parts, cache, review, skip, old, approved, edits, p.pinned))
        save_cache()
        for note in effect_notes:
            say("answers: " + note)
    asked = {q["id"]: q for q in questions["questions"]}
    for qid, e in effects.items():
        q = asked.get(qid)
        if q is not None:
            q["effect"] = e
            q["state_note"] = (q["state_note"] + " " if q["state_note"] else "") + effect_words(e)
        if e["serious_after"] > e["serious_before"]:
            say("ANSWER MAKES THE PLAN WORSE: %s%s: %d serious doubts without it, %d with it. New: %s. The plan follows the answer; the owner decides." % (
                qid, " (\"%s\")" % q["question"][:90] if q is not None else "", e["serious_before"], e["serious_after"],
                "; ".join("step %s %s" % (x["step"], x["flag"].split(":")[0]) for x in e["added"]) or "none"))

    # what the parts are called, per CAD file: the player's parts list then says what the step texts say
    kind_word = {"fastener": "screw", "insert": "heat-set insert", "pcb": "circuit board", "part": "", "device": "", "shim": ""}
    names = {}
    for uid in p.ids:
        file_name, kind = p.U[uid]["file"], p.kind[uid]
        if file_name in names:
            continue
        if kind == "fastener":
            names[file_name] = {"name": p.finfo[p.fast[uid]["mesh"]]["shown"], "kind": "screw"}
            continue
        label = p.label(uid) if uid not in p.rule_name_unit else p._labels[file_name]
        # a small bearing under a screw head goes on like a washer, but it is not called one
        word = "bearing" if kind == "washer" and "bearing" in label.lower() else kind_word.get(kind, kind)
        if kind == "motor" and re.search(r"\b(driver|controller|board|pcb)$", label.lower()):      # a file called "stepper" may be what drives one
            word = "circuit board"
        names[file_name] = {"name": cap(label), "kind": "" if word and word.split()[-1] in label.lower() else word}
    clean = [{k: v for k, v in s.items() if not k.startswith("_")} for s in steps]
    put_in_temporary(rules, clean, names, parts["temporary"])
    for it in rules.of("temporary"):
        if it["state"] != "applied":
            say("RULE NOT APPLIED (%s): %s: %s" % (it["source"], json.dumps(it["rule"], ensure_ascii=False), it["note"]))
    for k, s, odd in other_sizes(clean, names, dict(parts["temporary"], **{u["id"]: u for u in parts["units"]})):
        say("ANOTHER SIZE IN THE TEXT: step %d (%s): %s. %s" % (k, s.get("title"), odd, "Its words stay as you approved them: correct them, or set the step back to proposed and plan again"
                                                               if s.get("status") == "approved" else "Correct the words in the review page, or in the rule they come from"))
    # a chapter all of whose parts went into modules or optional chapters has nothing to show; one the owner changed by hand stays
    used = {s["chapter"] for s in steps} | {c["id"] for c in chapters if c.get("pinned") or c.get("edited")}
    if any(c["id"] not in used for c in chapters):
        chapters = [dict(c, context=[x for x in c.get("context", []) if x in used]) for c in chapters if c["id"] in used]
    out = {"version": 1, "model": "model/model.glb", "questions": "review/questions.json", "answers": "review/answers.json",
           **{k: old[k] for k in ("title", "logo", "look", "address", "report", "changes", "sources", "language", "languages") if (old or {}).get(k)},        # the owner's: the plan does not know them
           **({"cover": cover} if cover else {}),
           "names": names, "chapters": chapters, "steps": clean, **({"cables": [ways[x] for x in ways if x in laid]} if laid else {})}
    if replan.get("taken_out"):
        out["taken_out"] = replan["taken_out"]
    text = json.dumps(out, indent=1, ensure_ascii=False, default=_plain)
    if not args.fresh and (file_digest(steps_path) if os.path.exists(steps_path) else None) != as_read:
        raise SavedMeanwhile("NOTHING WAS WRITTEN: the steps were changed while this planned")
    same = False
    if os.path.exists(steps_path):
        with open(steps_path, encoding="utf-8", newline="") as f:
            same = f.read() == text
    history = None
    if not same and os.path.exists(steps_path):
        history = keep_history(args.work, steps_path)
    changed = write_json(steps_path, out)
    os.makedirs(os.path.dirname(planned_path), exist_ok=True)
    write_json(planned_path, out)
    replan.update(edits_kept=replan.get("edits_kept", []))
    report = build_report(p, parts, steps, chapters, checks, cam, replan, cached_tests)
    report["edits_lost"] = lost
    report["rules"] = [{"source": it["source"], "rule": it["rule"], "state": it["state"], "note": ". ".join([it["note"]] * bool(it["note"]) + it["odd"])} for it in rules.items]
    report["rules_files_problems"] = rules.problems
    report["answers"] = {"given": len(rules.answers), "applied": sum(1 for q in questions["questions"] if q["state"] == "applied"),
                         "not_applied": [{"question": q["id"], "why": q["state_note"]} for q in questions["questions"] if q["state"] == "not applied"],
                         "effects": [dict({"question": qid}, **e) for qid, e in effects.items()],
                         "make_the_plan_worse": [qid for qid, e in effects.items() if e["serious_after"] > e["serious_before"]],
                         "effects_note": effect_notes}
    report["answers_without_question"] = without
    report["serious_flags"] = [{"step": steps[f["step"]]["id"], "flag": f["keyword"].rstrip(":"), "state": f["state"], "text": f["text"]} for f in found]
    # What differs from run to run on the same input is kept apart, last: a comparison of two reports skips "run".
    report["run"] = {"note": "facts about this run, not about the plan: two runs on the same input write the same plan_report.json apart from this field",
                     "seconds": round(time.perf_counter() - T0, 1), "pair_tests": len(geo.block_cache), "pair_tests_from_cache": cached_tests, "booleans_this_run": geo.stats["booleans"],
                     "history_copy": history, "steps_file_changed": changed}
    write_json(report_path, report)
    os.makedirs(review, exist_ok=True)
    write_json(os.path.join(review, "questions.json"), questions)
    n_open = sum(1 for q in questions["questions"] if q["state"] == "open")
    say("wrote %s (%d steps%s), plan_report.json and review/questions.json (%d questions: %d open, %d applied, %d not applied)" % (
        steps_path, len(steps), "" if changed else ", unchanged", len(questions["questions"]), n_open,
        sum(1 for q in questions["questions"] if q["state"] == "applied"), sum(1 for q in questions["questions"] if q["state"] == "not applied")))
    if history:
        say("the steps file that was there before is kept as %s" % history)
    if lost:
        say("%d edit(s) of the owner could not be kept: see edits_lost in plan_report.json" % len(lost))


# ====================================================================== the check after edits by hand
def same_doubt(a, b):
    """Two texts of one doubt that say the same: the same parts in the way, as deep, to a tenth of a millimetre. How many
    directions were tried and what the others cut may differ a little: the plan that wrote the first one knew more about
    where to look."""
    if a == b:
        return True
    key = lambda t: re.findall(r"passes(?: up to ([\d.]+) mm)? through (.+?)(?: \(up to ([\d.]+) mm|\))", t)
    free = lambda t: "measured are free" in t or "measured is free" in t or "it is free" in t
    return a.split(":")[0] == b.split(":")[0] and bool(key(a)) and key(a) == key(b) and free(a) == free(b)


def model_notes(p):
    """What a person should know about a model before reading its plan: things that make the plan poorer than the thing itself."""
    solid = [u for u in p.ids if u not in p.hard]
    notes = []
    loose = [u for u in solid if not any(b not in p.hard for b in p.touch.get(u, ()))]
    if len(solid) > 1 and len(loose) > max(1, len(solid) // 20):
        notes.append("%d of %d parts touch no other part in the CAD (%s), so their order and their way in are a guess. Are they drawn apart, as in an exploded view, "
                     "or is what joins them missing from the model?" % (len(loose), len(solid), p.names(loose, 4)))
    if len(solid) > 1 and not p.fast:
        notes.append("the model has no screws: the steps say what goes where, but not what holds it")
    return notes


def as_it_stands(args):
    """--as-it-stands: measure the saved steps in the order they are in. Nothing is planned, only flags are written."""
    model = os.path.join(args.work, "model")
    parts_path, glb_path = os.path.join(model, "parts.json"), os.path.join(model, "model.glb")
    steps_path, cache_path = os.path.join(args.work, "steps.json"), os.path.join(args.work, "plan_cache.json")
    doc = read_saved(steps_path)
    if doc is None:
        raise Refused("there is no %s to measure" % steps_path)
    parts = load_parts(args.work)
    cache = read_cache(None if args.no_cache else cache_path, file_digest(glb_path) + file_digest(parts_path))
    rules = Rules(parts)
    rules.load(os.path.join(args.work, "review"))
    geo = Geometry(parts, glb_path)
    load_cache(geo, cache)
    p = Planner(geo, parts, cache, rules)
    say("model read: %d units, %d steps to measure" % (len(geo.units), len(doc["steps"])))

    chapters, steps = copy.deepcopy(doc["chapters"]), without_temporary({"steps": copy.deepcopy(doc["steps"])}, parts["temporary"])["steps"]
    for s in steps:
        for f in ("flags", "notes", "parts"):
            s.setdefault(f, [])
        if s.get("status") != "approved":               # what is not measured here stays: a belt laid in early is a doubt of the plan
            s["flags"] = [f for f in s["flags"] if not MEASURED_FLAG.search(f) or f.startswith("assumption: the belt")]
    fill_private(p, steps, chapters, lambda s: True)
    for b, it in p.rule_belt.items():                   # settled while planning: the plan that made these steps followed it
        if it["state"] is None and b not in p.belt_off:
            it["state"] = "applied"
    called = "|".join(re.escape(x) for x in sorted({the(p.label(u)) for u in p.ids}, key=len, reverse=True))      # the longest first: a name can have ", " or " and " in it
    for s in steps:                                     # which parts a warning of shut_flag is about: found again by their names
        for f in s["flags"]:
            m = re.match(r"placing this leaves no straight way in for ((?:%s)(?:(?:, | and )(?:%s))*), which still has to come$" % (called, called), f)      # none with "2 more"
            if m:
                about = re.findall(called, m.group(1))
                p.shut_said[f].append((set(step_units(s)), [u for u in p.ids if the(p.label(u)) in about]))
    least_blocked(p, steps, chapters, as_it_stands=True)
    checks = verify(p, steps, chapters)
    found = write_flags(p, steps, chapters, checks)
    order_doubts(p, steps, chapters)
    write_cache(geo, cache, cache_path)

    # ---- a doubt that says what it said before keeps its words, and a step that has the same ones keeps their order
    kinds = lambda flags: Counter(f.split(":")[0] for f in flags if f.startswith(SERIOUS))
    new, gone, changed = [], [], {}
    for o, s in zip(doc["steps"], steps):
        if s.get("status") == "approved":
            continue
        was = list(o.get("flags", []))
        now = [next((x for x in was if same_doubt(x, f)), f) for f in s["flags"]]
        new += [(s, k) for k in (kinds(now) - kinds(was)).elements()]
        gone += [(s, k) for k in (kinds(was) - kinds(now)).elements()]
        if sorted(now) == sorted(was):
            now = was
        if now != was or s["notes"] != o.get("notes", []):
            changed[s["id"]] = {"flags": now, "notes": s["notes"]}

    # ---- into the file as it is now: the owner may have gone on writing while this measured
    shape = lambda d: [(s.get("id"), s.get("chapter"), s.get("status"), s.get("parts")) for s in d["steps"]] + [(c.get("id"), c.get("context")) for c in d["chapters"]]
    cur = read_saved(steps_path)
    if cur is None or shape(cur) != shape(doc):
        raise Refused("NOTHING WAS WRITTEN: the order or the parts of the steps were changed while this measured them. Measure again.")
    before = {s["id"]: s for s in doc["steps"]}
    for s in cur["steps"]:
        c = changed.get(s["id"])
        if c is None:
            continue
        s["flags"] = c["flags"]
        if c["notes"] != before[s["id"]].get("notes", []) and s.get("notes", []) == before[s["id"]].get("notes", []):
            s["notes"] = c["notes"]
    wrote = write_json(steps_path, cur) if changed else False
    no = {s["id"]: k + 1 for k, s in enumerate(steps)}
    for word, some in (("NEW", new), ("GONE", gone)):
        for s, k in some:
            say("%s: step %d (%s) %s" % (word, no[s["id"]], s.get("title"), k))
    for a in checks.get("approved_steps_failing", []):
        s = next(x for x in steps if x["id"] == a["step"])
        for prob in a["problems"]:
            if not any(f.startswith(prob.split(":", 1)[0] + ":") for f in s["flags"]):
                say("APPROVED STEP, NEW DOUBT: step %d (%s) stays as you approved it, but: %s" % (no[s["id"]], s.get("title"), prob))
    serious = Counter(f["keyword"].rstrip(":") for f in found if f["state"] == "flagged")
    say("steps.json %s" % ("has the doubts of %d steps brought up to date" % len(changed) if wrote else "unchanged"))
    print("result: %s%s%s" % (
        ", ".join("%d %s" % (n, k) for k, n in sorted(serious.items())) or "no serious doubt",
        "; new: %s" % ", ".join("step %d %s" % (no[s["id"]], k) for s, k in new) if new else "",
        "; gone: %s" % ", ".join("step %d %s" % (no[s["id"]], k) for s, k in gone) if gone else ""), flush=True)


# Rule kinds that can change the order of the steps or what is built together: only answers that became one of
# these are planned without, to see what they did to the serious doubts.
STRUCTURAL = ("before", "chapter order", "build", "pre-assembly", "belt", "inserts", "no lesson", "sides", "start", "motors", "covers last")
MAX_EFFECT_RUNS = 8     # answers planned without, one by one; with more of them only their joint effect is reported


def serious_without(geo, parts, cache, review, skip, old, approved, edits, pinned):
    """The serious doubts of the same plan without the answers to the questions in `skip`. Nothing is written and
    nothing of the real plan is touched. -> {(keyword, subject unit): (step id, flag text)}"""
    rules = Rules(parts)
    rules.load(review, skip)
    q = Planner(geo, parts, cache, rules)
    q.pinned = pinned
    q.plan()
    records, chap_full = shape_records(q, q.records, q.chapters)
    chapters = [{"id": c["id"], "title": c["title"], "context": list(c["context"])} for c in chap_full]
    steps = build_steps(q, records, chap_full)
    distinct_titles(q, steps)
    owner_texts(q, steps)
    appr = copy.deepcopy(approved)
    steps = put_back(q, steps, chapters, chap_full, copy.deepcopy(old), appr, copy.deepcopy(edits), [], {})
    number_steps(steps, old)
    least_blocked(q, steps, chapters)
    checks = verify(q, steps, chapters)
    found = write_flags(q, steps, chapters, checks)
    return {(f["keyword"], f["subject"]): (steps[f["step"]]["id"], "%s %s" % (f["keyword"], f["text"])) for f in found if f["state"] == "flagged"}


def answer_effects(p, rules, steps, found, variant):
    """What each answer of the owner did to the serious doubts of the plan. An answer that accepts a
    flag took that flag away: read from the plan itself. An answer that can change the order or the grouping is
    judged by planning without it (`variant(skip)` -> the serious doubts then): first without all such answers
    at once, and only when that changes the doubts, without each of them in turn.
    -> ({question id: effect}, notes for the report)"""
    now = {(f["keyword"], f["subject"]): (steps[f["step"]]["id"], "%s %s" % (f["keyword"], f["text"])) for f in found if f["state"] == "flagged"}
    where = {}
    for s in steps:
        for u in step_units(s):
            where.setdefault(u, s["id"])
    effects, notes = {}, []

    def effect(without):
        added = [{"step": now[k][0], "flag": now[k][1]} for k in now if k not in without]
        removed = [{"step": where.get(k[1], without[k][0]), "flag": without[k][1]} for k in without if k not in now]
        if not added and not removed:
            return None
        return {"serious_before": len(without), "serious_after": len(now), "added": added, "removed": removed}
    # ---- answers that accept a flag
    gone = defaultdict(list)
    for f in found:
        if f["state"] == "accepted" and f.get("accepted_by"):
            gone[f["accepted_by"]].append({"step": steps[f["step"]]["id"], "flag": "%s %s" % (f["keyword"], f["text"])})
    for qid, flags in gone.items():
        effects[qid] = {"serious_before": len(now) + len(flags), "serious_after": len(now), "added": [], "removed": flags}
    # ---- answers that change the order or the grouping
    structural = []
    for it in rules.items:
        if it["question"] and it["state"] == "applied" and it["rule"].get("rule") in STRUCTURAL and it["question"] not in structural:
            structural.append(it["question"])
    if not structural:
        return effects, notes
    try:
        base = variant(set(structural))
        joint = effect(base)
        if joint is None:
            notes.append("planned once more without the %d answer(s) that can change the order or the grouping (%s): the serious doubts are the same, so none of them changed any" % (
                len(structural), ", ".join(structural)))
            return effects, notes
        if len(structural) == 1:
            effects[structural[0]] = joint
        elif len(structural) > MAX_EFFECT_RUNS:
            notes.append("%d answers can change the order or the grouping; together they turned %d serious doubts into %d. That is too many to plan without one by one, "
                         "so the questions carry no effect: take answers back one at a time to see which it is" % (len(structural), joint["serious_before"], joint["serious_after"]))
        else:
            for qid in structural:
                e = effect(variant({qid}))
                if e is not None:
                    effects[qid] = e
            notes.append("planned %d more times: without all %d answers that can change the order or the grouping (%d serious doubts then, %d now), and without each of them" % (
                len(structural) + 1, len(structural), joint["serious_before"], joint["serious_after"]))
    except Exception as e:                                 # the plan with the answers stands; only the comparison is missing
        notes.append("the plan without the answers could not be made (%s: %s), so what they changed is not known" % (type(e).__name__, e))
    return effects, notes


def effect_words(e):
    """An effect in plain words, for the question's state_note."""
    def some(items):
        txt = "; ".join("step %s: %s" % (x["step"], x["flag"].split(":")[0]) for x in items[:4])
        return txt + ("; and %d more" % (len(items) - 4) if len(items) > 4 else "")
    b, a = e["serious_before"], e["serious_after"]
    if a > b:
        txt = "This answer makes the plan worse: without it the plan has %d serious doubt%s, with it %d." % (b, "" if b == 1 else "s", a)
    elif a < b:
        txt = "This answer took %s away: without it the plan has %d, with it %d." % ("one serious doubt" if b - a == 1 else "%d serious doubts" % (b - a), b, a)
    else:
        txt = "With this answer the plan has as many serious doubts as without it (%d), but not the same ones." % a
    if e["added"]:
        txt += " New: %s." % some(e["added"])
    if e["removed"]:
        txt += " Gone: %s." % some(e["removed"])
    if a > b:
        txt += " The plan follows your answer all the same: look at these steps, or take the answer back."
    return txt


NOTHING_MATCHED = {
    "build": "this part is not part of a sub-assembly that is built on the bench, so there is nothing to leave out",
    "belt": "the plan has no step for this belt",
    "accept": "the step of this part carries no such flag, so there is nothing to accept",
    "overlap meant": "the step of this part carries no BLOCKED flag, so there is nothing to accept",
}


if __name__ == "__main__":
    main()
