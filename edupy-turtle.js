// edupy-turtle.js
// Unified Python Turtle Graphics Engine & Responsive High-DPI Canvas Renderer.
// Shared by both EduPy Fast (JS) and CPython (Pyodide) runtimes.

(function (globalScope) {
  "use strict";

  const STAGE_WIDTH = 560;
  const STAGE_HEIGHT = 400;
  const MAX_TURTLE_COMMANDS = 15000;

  function splitArgsAndKwargs(rawArgs) {
    const pos = [];
    const kw = {};
    for (const arg of rawArgs) {
      if (arg && typeof arg === "object" && !Array.isArray(arg)) {
        let isKw = false;
        for (const k of Object.keys(arg)) {
          if (k.startsWith("__kwarg_")) {
            kw[k.slice(8)] = arg[k];
            isKw = true;
          }
        }
        if (isKw) continue;
      }
      pos.push(arg);
    }
    return { pos, kw };
  }

  function toNum(v, fallback = 0) {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  function formatColor(args, colorMode) {
    if (!args || args.length === 0) return null;
    let vals = args;
    if (args.length === 1 && Array.isArray(args[0])) {
      vals = args[0];
    }
    if (vals.length === 1 && typeof vals[0] === "string") {
      return vals[0].trim() || "#1e293b";
    }
    if (vals.length >= 3) {
      let r = toNum(vals[0], 0);
      let g = toNum(vals[1], 0);
      let b = toNum(vals[2], 0);
      if (colorMode === 1 && r <= 1 && g <= 1 && b <= 1) {
        r = Math.round(r * 255);
        g = Math.round(g * 255);
        b = Math.round(b * 255);
      } else {
        r = Math.max(0, Math.min(255, Math.round(r)));
        g = Math.max(0, Math.min(255, Math.round(g)));
        b = Math.max(0, Math.min(255, Math.round(b)));
      }
      return `rgb(${r}, ${g}, ${b})`;
    }
    return "#1e293b";
  }

  function createTurtleEngine() {
    const engine = {
      bgColor: "#ffffff",
      colorMode: 255,
      commands: [],
      turtles: [],
      hasDrawActivity: false,
      defaultTurtle: null,
      _nextId: 1
    };

    function pushCmd(cmd) {
      if (engine.commands.length >= MAX_TURTLE_COMMANDS) {
        throw new Error("RuntimeError: turtle command limit exceeded (" + MAX_TURTLE_COMMANDS + ")");
      }
      engine.commands.push(cmd);
      engine.hasDrawActivity = true;
    }

    function createTurtleInstance() {
      const state = {
        id: engine._nextId++,
        x: 0,
        y: 0,
        headingDeg: 0,
        penDown: true,
        penColor: "#1e293b",
        fillColor: "#6c63ff",
        penWidth: 2,
        speed: 6,
        visible: true,
        shape: "classic",
        filling: false,
        fillPoints: []
      };
      engine.turtles.push(state);

      function recordMove(nx, ny) {
        const ox = state.x;
        const oy = state.y;
        state.x = nx;
        state.y = ny;
        if (state.filling) {
          state.fillPoints.push({ x: nx, y: ny });
        }
        if (state.penDown) {
          pushCmd({
            type: "line",
            x1: ox,
            y1: oy,
            x2: nx,
            y2: ny,
            color: state.penColor,
            width: state.penWidth,
            speed: state.speed
          });
        }
      }

      const api = {
        __type: "EduPyTurtle",
        forward: (dist) => {
          const d = toNum(dist, 0);
          const rad = (state.headingDeg * Math.PI) / 180;
          recordMove(state.x + d * Math.cos(rad), state.y + d * Math.sin(rad));
          return null;
        },
        backward: (dist) => {
          const d = toNum(dist, 0);
          const rad = (state.headingDeg * Math.PI) / 180;
          recordMove(state.x - d * Math.cos(rad), state.y - d * Math.sin(rad));
          return null;
        },
        left: (angle) => {
          state.headingDeg = (state.headingDeg + toNum(angle, 0)) % 360;
          if (state.headingDeg < 0) state.headingDeg += 360;
          engine.hasDrawActivity = true;
          return null;
        },
        right: (angle) => {
          state.headingDeg = (state.headingDeg - toNum(angle, 0)) % 360;
          if (state.headingDeg < 0) state.headingDeg += 360;
          engine.hasDrawActivity = true;
          return null;
        },
        goto: (x, y) => {
          let tx, ty;
          if (Array.isArray(x)) {
            tx = toNum(x[0], 0);
            ty = toNum(x[1], 0);
          } else {
            tx = toNum(x, 0);
            ty = toNum(y, 0);
          }
          recordMove(tx, ty);
          return null;
        },
        setx: (x) => {
          recordMove(toNum(x, state.x), state.y);
          return null;
        },
        sety: (y) => {
          recordMove(state.x, toNum(y, state.y));
          return null;
        },
        setheading: (toAngle) => {
          state.headingDeg = ((toNum(toAngle, 0) % 360) + 360) % 360;
          engine.hasDrawActivity = true;
          return null;
        },
        home: () => {
          recordMove(0, 0);
          state.headingDeg = 0;
          return null;
        },
        circle: (...raw) => {
          const { pos, kw } = splitArgsAndKwargs(raw);
          const radius = toNum(pos[0], 0);
          const extent = kw.extent !== undefined ? toNum(kw.extent, 360) : (pos[1] !== undefined ? toNum(pos[1], 360) : 360);
          let steps = kw.steps !== undefined ? toNum(kw.steps, 0) : (pos[2] !== undefined ? toNum(pos[2], 0) : 0);
          if (radius === 0 || extent === 0) return null;
          if (!steps || steps < 1) {
            steps = Math.max(12, Math.min(90, Math.round(Math.abs(extent) / 6)));
          }
          const deltaAngle = (extent / steps) * (radius >= 0 ? 1 : -1);
          const stepDist = (2 * Math.PI * Math.abs(radius) * (Math.abs(extent) / 360)) / steps;
          // Standard CPython turtle turns half-step before and after to stay tangent
          api.left(deltaAngle / 2);
          for (let i = 0; i < steps; i++) {
            api.forward(stepDist);
            if (i < steps - 1) api.left(deltaAngle);
          }
          api.left(deltaAngle / 2);
          return null;
        },
        dot: (...raw) => {
          const { pos } = splitArgsAndKwargs(raw);
          const size = pos[0] !== undefined ? toNum(pos[0], Math.max(state.penWidth + 4, state.penWidth * 2)) : Math.max(state.penWidth + 4, state.penWidth * 2);
          const col = pos[1] !== undefined ? formatColor([pos[1]], engine.colorMode) : state.penColor;
          pushCmd({
            type: "dot",
            x: state.x,
            y: state.y,
            size,
            color: col || state.penColor,
            speed: state.speed
          });
          return null;
        },
        penup: () => { state.penDown = false; return null; },
        pendown: () => { state.penDown = true; return null; },
        isdown: () => state.penDown,
        pensize: (w) => {
          if (w === undefined) return state.penWidth;
          state.penWidth = Math.max(0.5, toNum(w, 1));
          return null;
        },
        pencolor: (...raw) => {
          const { pos } = splitArgsAndKwargs(raw);
          if (pos.length === 0) return state.penColor;
          state.penColor = formatColor(pos, engine.colorMode);
          return null;
        },
        fillcolor: (...raw) => {
          const { pos } = splitArgsAndKwargs(raw);
          if (pos.length === 0) return state.fillColor;
          state.fillColor = formatColor(pos, engine.colorMode);
          return null;
        },
        color: (...raw) => {
          const { pos } = splitArgsAndKwargs(raw);
          if (pos.length === 0) {
            const tup = [state.penColor, state.fillColor];
            tup.__isTuple = true;
            return tup;
          }
          if (pos.length === 2 && typeof pos[0] === "string" && typeof pos[1] === "string") {
            state.penColor = formatColor([pos[0]], engine.colorMode);
            state.fillColor = formatColor([pos[1]], engine.colorMode);
            return null;
          }
          const c = formatColor(pos, engine.colorMode);
          state.penColor = c;
          state.fillColor = c;
          return null;
        },
        begin_fill: () => {
          state.filling = true;
          state.fillPoints = [{ x: state.x, y: state.y }];
          return null;
        },
        end_fill: () => {
          if (state.filling && state.fillPoints.length >= 3) {
            pushCmd({
              type: "polygon",
              points: state.fillPoints.map((p) => ({ x: p.x, y: p.y })),
              fillColor: state.fillColor,
              speed: state.speed
            });
          }
          state.filling = false;
          state.fillPoints = [];
          return null;
        },
        speed: (s) => {
          if (s === undefined) return state.speed;
          if (typeof s === "string") {
            const map = { fastest: 0, fast: 10, normal: 6, slow: 3, slowest: 1 };
            state.speed = map[s.toLowerCase()] ?? 6;
          } else {
            state.speed = Math.max(0, Math.min(10, toNum(s, 6)));
          }
          return null;
        },
        hideturtle: () => { state.visible = false; engine.hasDrawActivity = true; return null; },
        showturtle: () => { state.visible = true; engine.hasDrawActivity = true; return null; },
        isvisible: () => state.visible,
        shape: (s) => {
          if (s === undefined) return state.shape;
          state.shape = String(s || "classic");
          engine.hasDrawActivity = true;
          return null;
        },
        write: (...raw) => {
          const { pos, kw } = splitArgsAndKwargs(raw);
          const text = pos[0] !== undefined ? String(pos[0]) : "";
          const align = String(kw.align || pos[2] || "left").toLowerCase();
          let fontSpec = "14px Plus Jakarta Sans, sans-serif";
          const fontArg = kw.font || pos[3];
          if (Array.isArray(fontArg)) {
            const fFamily = fontArg[0] || "Plus Jakarta Sans";
            const fSize = toNum(fontArg[1], 14);
            const fStyle = fontArg[2] || "normal";
            fontSpec = `${fStyle} ${fSize}px ${fFamily}, sans-serif`;
          }
          pushCmd({
            type: "write",
            x: state.x,
            y: state.y,
            text,
            color: state.penColor,
            align,
            font: fontSpec,
            speed: state.speed
          });
          return null;
        },
        stamp: () => {
          pushCmd({
            type: "stamp",
            x: state.x,
            y: state.y,
            headingDeg: state.headingDeg,
            penColor: state.penColor,
            fillColor: state.fillColor,
            speed: state.speed
          });
          return state.id;
        },
        clear: () => {
          engine.commands = [];
          engine.hasDrawActivity = true;
          return null;
        },
        reset: () => {
          engine.commands = [];
          state.x = 0;
          state.y = 0;
          state.headingDeg = 0;
          state.penDown = true;
          state.penColor = "#1e293b";
          state.fillColor = "#6c63ff";
          state.penWidth = 2;
          state.visible = true;
          state.filling = false;
          state.fillPoints = [];
          engine.hasDrawActivity = true;
          return null;
        },
        xcor: () => Number(state.x.toFixed(6)),
        ycor: () => Number(state.y.toFixed(6)),
        heading: () => Number(state.headingDeg.toFixed(6)),
        pos: () => {
          const tup = [Number(state.x.toFixed(6)), Number(state.y.toFixed(6))];
          tup.__isTuple = true;
          return tup;
        },
        distance: (x, y) => {
          let tx, ty;
          if (Array.isArray(x)) {
            tx = toNum(x[0], 0);
            ty = toNum(x[1], 0);
          } else {
            tx = toNum(x, 0);
            ty = toNum(y, 0);
          }
          return Math.hypot(tx - state.x, ty - state.y);
        },
        _state: state
      };

      // Standard Python Turtle aliases
      api.fd = api.forward;
      api.bk = api.backward;
      api.back = api.backward;
      api.rt = api.right;
      api.lt = api.left;
      api.setpos = api.goto;
      api.setposition = api.goto;
      api.seth = api.setheading;
      api.pu = api.penup;
      api.up = api.penup;
      api.pd = api.pendown;
      api.down = api.pendown;
      api.width = api.pensize;
      api.ht = api.hideturtle;
      api.st = api.showturtle;
      api.position = api.pos;

      return api;
    }

    engine.createTurtleInstance = createTurtleInstance;
    engine.defaultTurtle = createTurtleInstance();

    engine.getScreenApi = () => ({
      __type: "EduPyTurtleScreen",
      bgcolor: (...raw) => {
        const { pos } = splitArgsAndKwargs(raw);
        if (pos.length === 0) return engine.bgColor;
        const c = formatColor(pos, engine.colorMode);
        engine.bgColor = c;
        pushCmd({ type: "bgcolor", color: c, speed: 0 });
        return null;
      },
      colormode: (m) => {
        if (m === undefined) return engine.colorMode;
        engine.colorMode = Number(m) === 1 ? 1 : 255;
        return null;
      },
      title: () => null,
      setup: () => null,
      tracer: () => null,
      update: () => null,
      clear: () => engine.defaultTurtle.clear(),
      clearscreen: () => engine.defaultTurtle.reset(),
      reset: () => engine.defaultTurtle.reset(),
      exitonclick: () => null,
      mainloop: () => null,
      done: () => null
    });

    return engine;
  }

  function createTurtleModule(existingEngine) {
    const engine = existingEngine || createTurtleEngine();
    const screen = engine.getScreenApi();
    const def = engine.defaultTurtle;

    const mod = {
      _engine: engine,
      Turtle: () => engine.createTurtleInstance(),
      Pen: () => engine.createTurtleInstance(),
      Screen: () => screen,
      bgcolor: screen.bgcolor,
      colormode: screen.colormode,
      title: screen.title,
      setup: screen.setup,
      tracer: screen.tracer,
      update: screen.update,
      clearscreen: screen.clearscreen,
      exitonclick: screen.exitonclick,
      mainloop: screen.mainloop,
      done: screen.done,
      bye: () => null
    };

    const forwardKeys = [
      "forward", "fd", "backward", "bk", "back", "left", "lt", "right", "rt",
      "goto", "setpos", "setposition", "setx", "sety", "setheading", "seth", "home",
      "circle", "dot", "penup", "pu", "up", "pendown", "pd", "down", "isdown",
      "pensize", "width", "pencolor", "fillcolor", "color", "begin_fill", "end_fill",
      "speed", "hideturtle", "ht", "showturtle", "st", "isvisible", "shape",
      "write", "stamp", "clear", "reset", "xcor", "ycor", "pos", "position",
      "heading", "distance"
    ];

    for (const key of forwardKeys) {
      mod[key] = (...args) => def[key](...args);
    }

    return mod;
  }

  // Python module registered inside Pyodide so `import turtle` / `from turtle import *`
  // forwards straight to the same JS TurtleEngine.
  const PYODIDE_TURTLE_SHIM = `
import math
import _edupy_turtle_bridge as _bridge

def _unpack_color(*args):
    if len(args) == 1 and isinstance(args[0], (tuple, list)):
        return list(args[0])
    return list(args)

class Screen:
    _instance = None
    def __new__(cls):
        if cls._instance is None:
            cls._instance = super().__new__(cls)
        return cls._instance
    def bgcolor(self, *args):
        return _bridge.screen_bgcolor(_unpack_color(*args))
    def colormode(self, cmode=None):
        return _bridge.screen_colormode(cmode)
    def title(self, titlestring=""):
        return None
    def setup(self, width=None, height=None, startx=None, starty=None):
        return None
    def tracer(self, n=None, delay=None):
        return None
    def update(self):
        return None
    def clear(self):
        return _bridge.screen_clear()
    def clearscreen(self):
        return _bridge.screen_reset()
    def reset(self):
        return _bridge.screen_reset()
    def exitonclick(self):
        return None
    def mainloop(self):
        return None
    def done(self):
        return None

class Turtle:
    def __init__(self, shape="classic"):
        self._id = _bridge.create_turtle(shape)
    def forward(self, distance):
        _bridge.call(self._id, "forward", float(distance))
    fd = forward
    def backward(self, distance):
        _bridge.call(self._id, "backward", float(distance))
    bk = backward
    back = backward
    def right(self, angle):
        _bridge.call(self._id, "right", float(angle))
    rt = right
    def left(self, angle):
        _bridge.call(self._id, "left", float(angle))
    lt = left
    def goto(self, x, y=None):
        if y is None and isinstance(x, (tuple, list)):
            _bridge.call(self._id, "goto", float(x[0]), float(x[1]))
        else:
            _bridge.call(self._id, "goto", float(x), float(y or 0))
    setpos = goto
    setposition = goto
    def setx(self, x):
        _bridge.call(self._id, "setx", float(x))
    def sety(self, y):
        _bridge.call(self._id, "sety", float(y))
    def setheading(self, to_angle):
        _bridge.call(self._id, "setheading", float(to_angle))
    seth = setheading
    def home(self):
        _bridge.call(self._id, "home")
    def circle(self, radius, extent=360, steps=None):
        _bridge.call(self._id, "circle", float(radius), float(extent), 0 if steps is None else int(steps))
    def dot(self, size=None, *color):
        if size is None and not color:
            _bridge.call(self._id, "dot")
        elif not color:
            _bridge.call(self._id, "dot", float(size))
        else:
            _bridge.call(self._id, "dot", float(size), _unpack_color(*color)[0])
    def penup(self):
        _bridge.call(self._id, "penup")
    pu = penup
    up = penup
    def pendown(self):
        _bridge.call(self._id, "pendown")
    pd = pendown
    down = pendown
    def isdown(self):
        return bool(_bridge.call(self._id, "isdown"))
    def pensize(self, width=None):
        if width is None:
            return _bridge.call(self._id, "pensize")
        _bridge.call(self._id, "pensize", float(width))
    width = pensize
    def pencolor(self, *args):
        if not args:
            return _bridge.call(self._id, "pencolor")
        _bridge.call(self._id, "pencolor", *_unpack_color(*args))
    def fillcolor(self, *args):
        if not args:
            return _bridge.call(self._id, "fillcolor")
        _bridge.call(self._id, "fillcolor", *_unpack_color(*args))
    def color(self, *args):
        if not args:
            return tuple(_bridge.call(self._id, "color"))
        _bridge.call(self._id, "color", *_unpack_color(*args))
    def begin_fill(self):
        _bridge.call(self._id, "begin_fill")
    def end_fill(self):
        _bridge.call(self._id, "end_fill")
    def speed(self, speed=None):
        if speed is None:
            return _bridge.call(self._id, "speed")
        _bridge.call(self._id, "speed", speed)
    def hideturtle(self):
        _bridge.call(self._id, "hideturtle")
    ht = hideturtle
    def showturtle(self):
        _bridge.call(self._id, "showturtle")
    st = showturtle
    def isvisible(self):
        return bool(_bridge.call(self._id, "isvisible"))
    def shape(self, name=None):
        if name is None:
            return _bridge.call(self._id, "shape")
        _bridge.call(self._id, "shape", str(name))
    def write(self, arg, move=False, align="left", font=("Arial", 14, "normal")):
        _bridge.call(self._id, "write", str(arg), bool(move), str(align), list(font))
    def stamp(self):
        return _bridge.call(self._id, "stamp")
    def clear(self):
        _bridge.call(self._id, "clear")
    def reset(self):
        _bridge.call(self._id, "reset")
    def xcor(self):
        return _bridge.call(self._id, "xcor")
    def ycor(self):
        return _bridge.call(self._id, "ycor")
    def pos(self):
        return tuple(_bridge.call(self._id, "pos"))
    position = pos
    def heading(self):
        return _bridge.call(self._id, "heading")
    def distance(self, x, y=None):
        if y is None and isinstance(x, (tuple, list)):
            return _bridge.call(self._id, "distance", float(x[0]), float(x[1]))
        return _bridge.call(self._id, "distance", float(x), float(y or 0))

class _DefaultTurtleProxy(Turtle):
    def __init__(self):
        self._id = 0

Pen = Turtle
_default = _DefaultTurtleProxy()
_screen = Screen()

forward = _default.forward
fd = _default.fd
backward = _default.backward
bk = _default.bk
back = _default.back
right = _default.right
rt = _default.rt
left = _default.left
lt = _default.lt
goto = _default.goto
setpos = _default.setpos
setposition = _default.setposition
setx = _default.setx
sety = _default.sety
setheading = _default.setheading
seth = _default.seth
home = _default.home
circle = _default.circle
dot = _default.dot
penup = _default.penup
pu = _default.pu
up = _default.up
pendown = _default.pendown
pd = _default.pd
down = _default.down
isdown = _default.isdown
pensize = _default.pensize
width = _default.width
pencolor = _default.pencolor
fillcolor = _default.fillcolor
color = _default.color
begin_fill = _default.begin_fill
end_fill = _default.end_fill
speed = _default.speed
hideturtle = _default.hideturtle
ht = _default.ht
showturtle = _default.showturtle
st = _default.st
isvisible = _default.isvisible
shape = _default.shape
write = _default.write
stamp = _default.stamp
clear = _default.clear
reset = _default.reset
xcor = _default.xcor
ycor = _default.ycor
pos = _default.pos
position = _default.position
heading = _default.heading
distance = _default.distance
bgcolor = _screen.bgcolor
colormode = _screen.colormode
title = _screen.title
setup = _screen.setup
tracer = _screen.tracer
update = _screen.update
clearscreen = _screen.clearscreen
exitonclick = _screen.exitonclick
mainloop = _screen.mainloop
done = _screen.done
`;

  function createPyodideBridge(engine) {
    const byId = new Map();
    byId.set(0, engine.defaultTurtle);

    return {
      create_turtle: (shape) => {
        const t = engine.createTurtleInstance();
        if (shape) t.shape(shape);
        byId.set(t._state.id, t);
        return t._state.id;
      },
      call: (id, method, ...rawArgs) => {
        const inst = byId.get(Number(id)) || engine.defaultTurtle;
        if (typeof inst[method] !== "function") {
          throw new Error("AttributeError: Turtle has no method '" + method + "'");
        }
        const cleanArgs = rawArgs.map((a) => {
          if (a && typeof a.toJs === "function") {
            const converted = a.toJs();
            if (typeof a.destroy === "function") a.destroy();
            return converted;
          }
          return a;
        });
        return inst[method](...cleanArgs);
      },
      screen_bgcolor: (argsProxy) => {
        const args = argsProxy && typeof argsProxy.toJs === "function" ? argsProxy.toJs() : argsProxy;
        return engine.getScreenApi().bgcolor(...(Array.isArray(args) ? args : [args]));
      },
      screen_colormode: (m) => engine.getScreenApi().colormode(m === null ? undefined : m),
      screen_clear: () => engine.getScreenApi().clear(),
      screen_reset: () => engine.getScreenApi().reset()
    };
  }

  function createTurtleCanvasRenderer(canvasEl, options = {}) {
    let engine = createTurtleEngine();
    let showGrid = options.showGrid !== false;
    let instantDraw = Boolean(options.instantDraw);
    let animFrameId = null;
    let animIndex = 0;
    let isCanvasVisible = true;
    let pausedForVisibility = false;

    function syncCanvasResolution() {
      if (!canvasEl) return { width: STAGE_WIDTH, height: STAGE_HEIGHT };
      const rect = canvasEl.getBoundingClientRect();
      const cssW = Math.max(240, rect.width || STAGE_WIDTH);
      const cssH = Math.max(180, rect.height || STAGE_HEIGHT);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.round(cssW * dpr);
      const targetH = Math.round(cssH * dpr);
      if (canvasEl.width !== targetW || canvasEl.height !== targetH) {
        canvasEl.width = targetW;
        canvasEl.height = targetH;
      }
      return { cssW, cssH, dpr };
    }

    function drawSingleCommand(ctx, cmd) {
      if (cmd.type === "polygon" && cmd.points && cmd.points.length >= 3) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(cmd.points[0].x, -cmd.points[0].y);
        for (let i = 1; i < cmd.points.length; i++) {
          ctx.lineTo(cmd.points[i].x, -cmd.points[i].y);
        }
        ctx.closePath();
        ctx.fillStyle = cmd.fillColor || "#6c63ff";
        ctx.fill();
        ctx.restore();
      } else if (cmd.type === "line") {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(cmd.x1, -cmd.y1);
        ctx.lineTo(cmd.x2, -cmd.y2);
        ctx.strokeStyle = cmd.color || "#1e293b";
        ctx.lineWidth = cmd.width || 2;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.stroke();
        ctx.restore();
      } else if (cmd.type === "dot") {
        ctx.save();
        ctx.beginPath();
        ctx.arc(cmd.x, -cmd.y, Math.max(1, (cmd.size || 6) / 2), 0, Math.PI * 2);
        ctx.fillStyle = cmd.color || "#1e293b";
        ctx.fill();
        ctx.restore();
      } else if (cmd.type === "write") {
        ctx.save();
        ctx.fillStyle = cmd.color || "#1e293b";
        ctx.font = cmd.font || "14px Plus Jakarta Sans, sans-serif";
        ctx.textAlign = cmd.align === "center" ? "center" : cmd.align === "right" ? "right" : "left";
        ctx.textBaseline = "alphabetic";
        ctx.fillText(cmd.text || "", cmd.x, -cmd.y);
        ctx.restore();
      } else if (cmd.type === "stamp") {
        drawTurtleCursor(ctx, cmd.x, cmd.y, cmd.headingDeg, cmd.penColor, cmd.fillColor, 0.7);
      }
    }

    function drawTurtleCursor(ctx, x, y, headingDeg, penColor, fillColor, alpha = 1) {
      ctx.save();
      ctx.translate(x, -y);
      ctx.rotate((-headingDeg * Math.PI) / 180);
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.moveTo(11, 0);
      ctx.lineTo(-7, -6);
      ctx.lineTo(-4, 0);
      ctx.lineTo(-7, 6);
      ctx.closePath();
      ctx.fillStyle = fillColor || "#22d472";
      ctx.strokeStyle = penColor || "#0f172a";
      ctx.lineWidth = 1.6;
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    function paintUpTo(limitCount, showFinalTurtles = true) {
      if (!canvasEl) return;
      const ctx = canvasEl.getContext("2d");
      if (!ctx) return;

      const { cssW, cssH, dpr } = syncCanvasResolution();
      const scale = Math.min(cssW / STAGE_WIDTH, cssH / STAGE_HEIGHT);

      let bg = "#ffffff";
      const cmds = engine.commands;
      for (let i = 0; i < Math.min(limitCount, cmds.length); i++) {
        if (cmds[i].type === "bgcolor") bg = cmds[i].color;
      }

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, cssW, cssH);

      // Center origin (0, 0) in standard stage space
      ctx.translate(cssW / 2, cssH / 2);
      ctx.scale(scale, scale);

      if (showGrid) {
        ctx.save();
        ctx.strokeStyle = "rgba(100, 116, 139, 0.14)";
        ctx.lineWidth = 1;
        for (let gx = -250; gx <= 250; gx += 50) {
          ctx.beginPath();
          ctx.moveTo(gx, -STAGE_HEIGHT / 2);
          ctx.lineTo(gx, STAGE_HEIGHT / 2);
          ctx.stroke();
        }
        for (let gy = -150; gy <= 150; gy += 50) {
          ctx.beginPath();
          ctx.moveTo(-STAGE_WIDTH / 2, gy);
          ctx.lineTo(STAGE_WIDTH / 2, gy);
          ctx.stroke();
        }
        ctx.strokeStyle = "rgba(108, 99, 255, 0.28)";
        ctx.beginPath();
        ctx.moveTo(-STAGE_WIDTH / 2, 0);
        ctx.lineTo(STAGE_WIDTH / 2, 0);
        ctx.moveTo(0, -STAGE_HEIGHT / 2);
        ctx.lineTo(0, STAGE_HEIGHT / 2);
        ctx.stroke();
        ctx.restore();
      }

      let livePos = null;
      const limit = Math.min(limitCount, cmds.length);
      for (let i = 0; i < limit; i++) {
        const cmd = cmds[i];
        drawSingleCommand(ctx, cmd);
        if (cmd.type === "line") {
          livePos = { x: cmd.x2, y: cmd.y2, headingDeg: (Math.atan2(cmd.y2 - cmd.y1, cmd.x2 - cmd.x1) * 180) / Math.PI, color: cmd.color };
        }
      }

      if (showFinalTurtles) {
        for (const t of engine.turtles) {
          if (t.visible) {
            drawTurtleCursor(ctx, t.x, t.y, t.headingDeg, t.penColor, t.fillColor, 1);
          }
        }
      } else if (livePos) {
        drawTurtleCursor(ctx, livePos.x, livePos.y, livePos.headingDeg, livePos.color, "#22d472", 1);
      }

      ctx.restore();
    }

    function stopAnimation() {
      if (animFrameId !== null) {
        cancelAnimationFrame(animFrameId);
        animFrameId = null;
      }
    }

    function stepAnimation() {
      if (!isCanvasVisible || (typeof document !== "undefined" && document.hidden)) {
        pausedForVisibility = true;
        animFrameId = null;
        return;
      }
      const total = engine.commands.length;
      const lastCmd = engine.commands[Math.min(animIndex, Math.max(0, total - 1))];
      const spd = lastCmd && typeof lastCmd.speed === "number" ? lastCmd.speed : 6;
      const batchSize = spd === 0 ? total : Math.max(1, Math.round((spd * total) / 140) || Math.ceil(spd / 2));

      animIndex = Math.min(total, animIndex + batchSize);
      paintUpTo(animIndex, animIndex >= total);

      if (animIndex < total) {
        animFrameId = requestAnimationFrame(stepAnimation);
      } else {
        animFrameId = null;
      }
    }

    function render(nextEngine, renderOpts = {}) {
      stopAnimation();
      if (nextEngine) engine = nextEngine;
      const total = engine.commands.length;
      const shouldInstant = Boolean(
        renderOpts.instant ||
        instantDraw ||
        total === 0 ||
        total > 600 ||
        (engine.defaultTurtle && engine.defaultTurtle._state.speed === 0)
      );

      if (shouldInstant) {
        animIndex = total;
        paintUpTo(total, true);
      } else {
        animIndex = 0;
        paintUpTo(0, false);
        if (isCanvasVisible && !(typeof document !== "undefined" && document.hidden)) {
          animFrameId = requestAnimationFrame(stepAnimation);
        } else {
          pausedForVisibility = true;
        }
      }
    }

    function clear() {
      stopAnimation();
      engine = createTurtleEngine();
      paintUpTo(0, true);
    }

    function setGrid(enabled) {
      showGrid = Boolean(enabled);
      paintUpTo(engine.commands.length, animFrameId === null);
    }

    function setInstant(enabled) {
      instantDraw = Boolean(enabled);
      if (instantDraw && animFrameId !== null) {
        stopAnimation();
        animIndex = engine.commands.length;
        paintUpTo(animIndex, true);
      }
    }

    function exportPng(filename = "edupy-turtle.png") {
      if (!canvasEl) return false;
      paintUpTo(engine.commands.length, true);
      const url = canvasEl.toDataURL("image/png");
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      return true;
    }

    // Observe container resize & visibility (pause animation off-screen)
    if (typeof window !== "undefined" && canvasEl) {
      if (typeof ResizeObserver === "function") {
        const ro = new ResizeObserver(() => {
          paintUpTo(animFrameId === null ? engine.commands.length : animIndex, animFrameId === null);
        });
        ro.observe(canvasEl.parentElement || canvasEl);
      }
      if (typeof IntersectionObserver === "function") {
        const io = new IntersectionObserver((entries) => {
          const entry = entries[0];
          isCanvasVisible = Boolean(entry && entry.isIntersecting);
          if (isCanvasVisible && pausedForVisibility && animIndex < engine.commands.length) {
            pausedForVisibility = false;
            animFrameId = requestAnimationFrame(stepAnimation);
          }
        }, { threshold: 0.05 });
        io.observe(canvasEl);
      }
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden && pausedForVisibility && isCanvasVisible && animIndex < engine.commands.length) {
          pausedForVisibility = false;
          animFrameId = requestAnimationFrame(stepAnimation);
        }
      });
    }

    paintUpTo(0, true);

    return {
      render,
      clear,
      setGrid,
      setInstant,
      exportPng,
      getEngine: () => engine
    };
  }

  const EduPyTurtle = {
    createTurtleEngine,
    createTurtleModule,
    createTurtleCanvasRenderer,
    createPyodideBridge,
    PYODIDE_TURTLE_SHIM,
    STAGE_WIDTH,
    STAGE_HEIGHT
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = EduPyTurtle;
  }
  if (globalScope) {
    globalScope.EduPyTurtle = EduPyTurtle;
  }
})(typeof window !== "undefined" ? window : globalThis);
